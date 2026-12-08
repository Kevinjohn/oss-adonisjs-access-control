// `node ace access-control:doctor`: read-only consistency checks (specification 17.2).
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RuntimeException } from '@adonisjs/core/exceptions'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { DateTime } from 'luxon'
import { E_ACCESS_CONTROL_INVALID_CONFIG, E_ACCESS_CONTROL_INVALID_INPUT } from './errors.ts'
import { isCanonicalKey, requireValidKey } from './keys.ts'
import { readTimestamp } from './kit_transaction.ts'
import { inspectMembershipConstraints } from './membership_constraints.ts'
import { createPendingScopedInvitationsQuery } from './kit_invitations.ts'
import { readOtherKitUsersTables } from './kit_users_table.ts'
import { readMembershipKeys, readMembershipTimestamp } from './membership_rows.ts'
import type { MembershipRowReader } from './membership_rows.ts'
import { membershipStatuses } from './membership_state.ts'
import { readPackageManifest } from './package_root.ts'
import { isSqlite, sqliteCreatedAtInstant } from './sqlite_instants.ts'
import { resolveStoredParentId } from './stored_keys.ts'

import type { DoctorCheck, DoctorInput, DoctorReport } from './doctor_types.ts'
import type { KeyType } from './types.ts'

const sampleLimit = 20
const rowBatchSize = 1000

/** Whether `read` accepts the stored value, catching only the error class it reports with. */
function isReadable(read: () => unknown, refusal: abstract new (...args: never[]) => Error) {
  try {
    read()
    return true
  } catch (error) {
    if (error instanceof refusal) return false
    throw error
  }
}
const expectedColumns = ['id', 'scope_id', 'user_id', 'role', 'status', 'created_at', 'updated_at']

function buildDoctorCheck(name: string, ids: unknown[], findingCount = ids.length): DoctorCheck {
  return {
    name,
    ok: findingCount === 0,
    count: findingCount,
    sampleIds: ids.slice(0, sampleLimit).map(String),
  }
}

/** Counts rows one at a time and keeps the first ids as samples. */
function createRowTally() {
  const ids: unknown[] = []
  let count = 0
  return {
    add(id: unknown) {
      count++
      if (ids.length < sampleLimit) ids.push(id)
    },
    toCheck: (name: string) => buildDoctorCheck(name, ids, count),
  }
}

async function countMatchingRows(query: ReturnType<QueryClientContract['from']>): Promise<number> {
  const [row] = await query.clone().clearSelect().clearOrder().count('* as total')
  return Number((row as { total: unknown }).total)
}

/** Runs the database checks in one read snapshot. Throws when a check cannot run. */
export async function runDoctor(input: DoctorInput): Promise<DoctorReport> {
  const client = input.db.connection()
  // SQLite's default transaction keeps one read snapshot. PostgreSQL and MySQL need an
  // explicit isolation level so counts, samples and related checks see the same rows.
  switch (client.dialect.name) {
    case 'sqlite3':
    case 'better-sqlite3':
      return client.transaction((trx) => inspectDatabase(input, trx))
    case 'postgres':
    case 'mysql':
      return client.transaction((trx) => inspectDatabase(input, trx), {
        isolationLevel: 'repeatable read',
      })
    default:
      return inspectDatabase(input, client)
  }
}

async function inspectDatabase(
  input: DoctorInput,
  client: QueryClientContract
): Promise<DoctorReport> {
  const { access } = input
  const { membershipsTable, users, scope: scopeConfig, ownerRole } = access.config
  const roles: readonly string[] = access.roles
  // A fresh schema builder per call: knex queues statements on a reused builder.
  const createSchemaBuilder = () => client.schema
  const checks: DoctorCheck[] = []

  if (!(await createSchemaBuilder().hasTable(membershipsTable))) {
    checks.push({ name: 'memberships_table', ok: false, count: 1, sampleIds: [] })
    return { checks: [...checks, ...(await checkAccountKitVersion(input))] }
  }
  const missing: string[] = []
  for (const column of expectedColumns)
    if (!(await createSchemaBuilder().hasColumn(membershipsTable, column))) missing.push(column)
  checks.push(buildDoctorCheck('memberships_table', missing))
  if (missing.length > 0) return { checks: [...checks, ...(await checkAccountKitVersion(input))] }

  const constraints = await inspectMembershipConstraints(client, {
    table: membershipsTable,
    scopeTable: scopeConfig.table,
    usersTable: users.table,
  })
  checks.push(
    buildDoctorCheck('memberships_unique_scope_user', [], constraints.hasUniquePair ? 0 : 1),
    buildDoctorCheck('memberships_scope_foreign_key', [], constraints.hasScopeReference ? 0 : 1),
    buildDoctorCheck('memberships_user_foreign_key', [], constraints.hasUserReference ? 0 : 1)
  )

  const scopeId =
    input.scope === undefined
      ? undefined
      : await resolveStoredParentId(
          client,
          scopeConfig.table,
          scopeConfig.keyType,
          requireValidKey(scopeConfig.keyType, input.scope, 'scope')
        )
  const buildMembershipQuery = () => {
    const query = client.from(`${membershipsTable} as m`)
    return scopeId === undefined ? query : query.where('m.scope_id', scopeId)
  }
  const listSampleIds = async (query: ReturnType<QueryClientContract['from']>, alias = 'm') => {
    const found = await query
      .clone()
      .select(`${alias}.id`)
      .orderBy(`${alias}.id`, 'asc')
      .limit(sampleLimit)
    return found.map((row) => row.id)
  }
  // The runtime compares roles and statuses as exact strings; MySQL's default collation does
  // not, so `EDITOR` would pass `NOT IN ('editor', ...)` there and be refused at runtime.
  const formatExactColumn = (column: string) =>
    client.dialect.name === 'mysql' ? `binary ${column}` : column
  const buildExcludedValueQuery = (
    column: string,
    values: string[],
    base: ReturnType<QueryClientContract['from']> = buildMembershipQuery()
  ) =>
    base.where((query) =>
      query
        .whereNull(column)
        .orWhereRaw(
          `${formatExactColumn(column)} not in (${values.map(() => '?').join(', ')})`,
          values
        )
    )

  const unknownRole = buildExcludedValueQuery('m.role', [...roles])
  checks.push(
    buildDoctorCheck(
      'unknown_role',
      await listSampleIds(unknownRole),
      await countMatchingRows(unknownRole)
    )
  )
  const unknownStatus = buildExcludedValueQuery('m.status', [...membershipStatuses])
  checks.push(
    buildDoctorCheck(
      'unknown_status',
      await listSampleIds(unknownStatus),
      await countMatchingRows(unknownStatus)
    )
  )

  // Reads refuse a NULL or unreadable timestamp and a stored key that is not a valid key of its
  // type. Rows are read with the membership service's row reader, in id order and in batches,
  // because engines disagree on what a timestamp column may hold.
  const rowReader: MembershipRowReader = {
    scopeKeyType: scopeConfig.keyType,
    userKeyType: users.keyType,
    readTimestamp,
  }
  const invalidTimestamp = createRowTally()
  const invalidKey = createRowTally()
  // SQLite pages members by `sqliteCreatedAtInstant`, which cannot place a value stored as a
  // number or spelled in a form SQLite's date functions do not read, even when the reader can.
  const sqlite = isSqlite(client)
  const timestampFormat = createRowTally()
  let lastId: unknown
  for (;;) {
    const query = buildMembershipQuery()
      .select('m.id', 'm.scope_id', 'm.user_id', 'm.created_at', 'm.updated_at')
      .orderBy('m.id', 'asc')
      .limit(rowBatchSize)
    if (sqlite) query.select(client.raw(`${sqliteCreatedAtInstant} as created_at_instant`))
    if (lastId !== undefined) query.where('m.id', '>', lastId as string | number)
    const batch = await query
    for (const row of batch) {
      const readsTimestamps = isReadable(() => {
        readMembershipTimestamp(rowReader, row.created_at, 'created_at')
        readMembershipTimestamp(rowReader, row.updated_at, 'updated_at')
      }, E_ACCESS_CONTROL_INVALID_CONFIG)
      if (!readsTimestamps) invalidTimestamp.add(row.id)
      else if (sqlite && (typeof row.created_at !== 'string' || row.created_at_instant === null))
        timestampFormat.add(row.id)
      if (!isReadable(() => readMembershipKeys(rowReader, row), E_ACCESS_CONTROL_INVALID_INPUT))
        invalidKey.add(row.id)
    }
    if (batch.length < rowBatchSize) break
    lastId = batch[batch.length - 1].id
  }
  checks.push(invalidTimestamp.toCheck('invalid_timestamp'), invalidKey.toCheck('invalid_key'))
  if (sqlite) checks.push(timestampFormat.toCheck('timestamp_format'))

  if (ownerRole !== undefined) {
    const queryOwnerCounts = (comparison: '=' | '>') =>
      buildMembershipQuery()
        .select('m.scope_id')
        .select(client.raw('count(*) over() as total'))
        .groupBy('m.scope_id')
        .havingRaw(
          `sum(case when ${formatExactColumn('m.role')} = ? and ${formatExactColumn('m.status')} = 'active' then 1 else 0 end) ${comparison} ?`,
          [ownerRole, comparison === '=' ? 0 : 1]
        )
        .orderBy('m.scope_id', 'asc')
        .limit(sampleLimit)
    const [without, many] = await Promise.all([queryOwnerCounts('='), queryOwnerCounts('>')])
    checks.push(
      buildDoctorCheck(
        'scope_without_owner',
        without.map((row) => row.scope_id),
        Number(without[0]?.total ?? 0)
      )
    )
    checks.push(
      buildDoctorCheck(
        'scope_with_many_owners',
        many.map((row) => row.scope_id),
        Number(many[0]?.total ?? 0)
      )
    )
    // An owner row that is not active leaves its scope without an active owner, and assigning
    // another owner, the repair for `scope_without_owner`, would leave two owner rows.
    const inactiveOwner = buildMembershipQuery()
      .whereRaw(`${formatExactColumn('m.role')} = ?`, [ownerRole])
      .where((query) =>
        query.whereNull('m.status').orWhereRaw(`${formatExactColumn('m.status')} <> 'active'`)
      )
    checks.push(
      buildDoctorCheck(
        'suspended_owner',
        await listSampleIds(inactiveOwner),
        await countMatchingRows(inactiveOwner)
      )
    )
  }

  const orphanScope = buildMembershipQuery()
    .leftJoin(`${scopeConfig.table} as s`, 'm.scope_id', 's.id')
    .whereNull('s.id')
  checks.push(
    buildDoctorCheck(
      'orphan_scope',
      await listSampleIds(orphanScope),
      await countMatchingRows(orphanScope)
    )
  )
  const orphanUser = buildMembershipQuery()
    .leftJoin(`${users.table} as u`, 'm.user_id', 'u.id')
    .whereNull('u.id')
  checks.push(
    buildDoctorCheck(
      'orphan_user',
      await listSampleIds(orphanUser),
      await countMatchingRows(orphanUser)
    )
  )

  // Pending invitations carry the role and scope their acceptance will grant. Unknown roles are
  // checked against the roles an invitation may carry: configured roles other than the owner.
  const buildInvitationQuery = await createPendingScopedInvitationsQuery(
    client,
    DateTime.utc(),
    scopeId
  )
  const invitationRoles = roles.filter((role) => role !== ownerRole)
  const unknownInvitationRole =
    buildInvitationQuery &&
    buildExcludedValueQuery('i.role', invitationRoles, buildInvitationQuery())
  checks.push(
    unknownInvitationRole
      ? buildDoctorCheck(
          'invitation_unknown_role',
          await listSampleIds(unknownInvitationRole, 'i'),
          await countMatchingRows(unknownInvitationRole)
        )
      : buildDoctorCheck('invitation_unknown_role', [])
  )
  checks.push(
    buildInvitationQuery
      ? await checkOrphanInvitations(client, scopeConfig, buildInvitationQuery)
      : buildDoctorCheck('orphan_invitation', [])
  )
  // Account Kit and this package each name a users table. Two tables with the same key type
  // would split accounts from memberships without any error.
  checks.push(
    buildDoctorCheck('users_table_mismatch', await readOtherKitUsersTables(client, users.table))
  )
  checks.push(...(await checkAccountKitVersion(input)))
  return { checks }
}

/**
 * Pending scoped invitations whose scope has no row, or names it in another spelling than the
 * stored key. Deleting a scope removes only invitations spelled as its stored key, and accepting
 * one needs the canonical key, so either kind can outlive its scope.
 */
async function checkOrphanInvitations(
  client: QueryClientContract,
  scopeConfig: { table: string; keyType: KeyType },
  buildInvitationQuery: () => ReturnType<QueryClientContract['from']>
): Promise<DoctorCheck> {
  const orphans = createRowTally()
  let lastId: unknown
  for (;;) {
    const query = buildInvitationQuery()
      .select('i.id', 'i.scope')
      .orderBy('i.id', 'asc')
      .limit(rowBatchSize)
    if (lastId !== undefined) query.where('i.id', '>', lastId as number)
    const batch: Array<{ id: unknown; scope: string }> = await query
    const canonical = batch
      .map((row) => row.scope)
      .filter((scope) => isCanonicalKey(scopeConfig.keyType, scope))
    // A collation can match another spelling of a key, so compare the stored keys exactly. UUID
    // keys are one key in any letter case and are compared in lower case, as `requireValidKey`
    // normalises them.
    const found: Array<{ id: unknown }> =
      canonical.length === 0
        ? []
        : await client.from(scopeConfig.table).whereIn('id', canonical).select('id')
    const stored = new Set(
      found.map(({ id }) =>
        scopeConfig.keyType === 'uuid' ? String(id).toLowerCase() : String(id)
      )
    )
    for (const row of batch) if (!stored.has(row.scope)) orphans.add(row.id)
    if (batch.length < rowBatchSize) break
    lastId = batch[batch.length - 1].id
  }
  return orphans.toCheck('orphan_invitation')
}

async function checkAccountKitVersion(input: DoctorInput): Promise<DoctorCheck[]> {
  if (input.accountKit === undefined) return []
  const { installed, expected } = input.accountKit
  return [
    {
      name: 'account_kit_version',
      ok: installed === expected,
      count: installed === expected ? 0 : 1,
      sampleIds: [],
    },
  ]
}

/**
 * The installed Account Kit version next to this package, and the exact version it expects.
 * `installed` is `null` when Account Kit is not installed, which the doctor reports as a mismatch.
 * A manifest that is installed but cannot be read, or has no version, throws: the check could not
 * run.
 */
export function readAccountKitVersions(
  resolve: (specifier: string) => string = (specifier) => import.meta.resolve(specifier)
): { installed: string | null; expected: string } {
  const here = dirname(fileURLToPath(import.meta.url))
  const own = readPackageManifest(here, '@kevinjohn/adonisjs-access-control')
  const expected = String(
    (own.peerDependencies as Record<string, string>)['@kevinjohn/adonisjs-account-kit']
  )
  let entry: string
  try {
    entry = fileURLToPath(resolve('@kevinjohn/adonisjs-account-kit'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND') {
      return { installed: null, expected }
    }
    throw error
  }
  const { version } = readPackageManifest(dirname(entry), '@kevinjohn/adonisjs-account-kit')
  if (typeof version !== 'string') {
    throw new RuntimeException('@kevinjohn/adonisjs-account-kit: installed manifest has no version')
  }
  return { installed: version, expected }
}
