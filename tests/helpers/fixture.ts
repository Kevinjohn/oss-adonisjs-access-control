// The membership service over a fresh schema on the client under test.
import { randomUUID } from 'node:crypto'
import { defineAccessControl } from '../../index.ts'
import { createKitRunner } from '../../src/kit_transaction.ts'
import type { KitRunner } from '../../src/kit_transaction.ts'
import type {
  KeyType,
  MembershipChange,
  PermissionMap,
  RoleInput,
  ScopeKey,
  Trx,
  UserKey,
} from '../../src/types.ts'
import { testDatabase, type TestDatabase } from './database.ts'
import { createSchema, dropSchema, type SchemaNames } from './schema.ts'

export const roles = ['viewer', 'editor', 'admin', 'owner'] as const
export type Role = (typeof roles)[number]

export const permissions = {
  project: { read: 'viewer', write: 'editor', archive: 'admin' },
  members: { list: 'admin', manage: 'admin' },
  invitations: { manage: 'admin' },
} as const

export interface FixtureOptions {
  keyType?: KeyType
  scopeKeyType?: KeyType
  /** Default true. */
  owner?: boolean
  membershipsTable?: string
  sqliteBusyTimeout?: number
  /** String keys compared case-insensitively: SQLite `NOCASE`; MySQL's default collation already is. */
  caseInsensitiveKeys?: boolean
  onMembershipChanged?: (change: MembershipChange<Role>, trx: Trx) => Promise<void>
  /** Replaces the default role tuple, for example with a tiered map. */
  roles?: RoleInput
  /** Replaces the default permissions; required with roles the defaults do not name. */
  permissions?: PermissionMap<string>
  ownerDemotedTo?: string
}

let counter = 0

export async function membershipFixture(options: FixtureOptions = {}) {
  const database: TestDatabase = await testDatabase({
    sqliteBusyTimeout: options.sqliteBusyTimeout,
  })
  const userKeyType = options.keyType ?? 'integer'
  const scopeKeyType = options.scopeKeyType ?? userKeyType
  const names: SchemaNames = {
    users: `users_${database.suffix}`,
    scope: `teams_${database.suffix}`,
    memberships: options.membershipsTable ?? `memberships_${database.suffix}`,
  }
  try {
    await createSchema(
      database.db,
      names,
      { users: userKeyType, scope: scopeKeyType },
      { caseInsensitiveKeys: options.caseInsensitiveKeys }
    )
  } catch (error) {
    await database.cleanup()
    throw error
  }
  const changes: MembershipChange<Role>[] = []
  const define = () =>
    defineAccessControl({
      roles: (options.roles ?? [...roles]) as typeof roles,
      ...(options.owner === false ? {} : { ownerRole: 'owner' }),
      ...(options.ownerDemotedTo === undefined
        ? {}
        : { ownerDemotedTo: options.ownerDemotedTo as Role }),
      users: { table: names.users, keyType: userKeyType },
      scope: { table: names.scope, keyType: scopeKeyType },
      membershipsTable: names.memberships,
      permissions: (options.permissions ?? permissions) as typeof permissions,
      async onMembershipChanged(change, trx) {
        changes.push(change)
        await options.onMembershipChanged?.(change, trx)
      },
    })
  let config: ReturnType<typeof define>
  try {
    config = define()
  } catch (error) {
    // An invalid override must not leave the schema and connection behind.
    await dropSchema(database.db, names)
    await database.cleanup()
    throw error
  }
  const runner: KitRunner = createKitRunner(database.db)
  config.attach(database.db, runner)

  async function createRow(
    table: string,
    keyType: KeyType,
    name = `row ${counter + 1}`
  ): Promise<number | string> {
    counter += 1
    if (keyType === 'integer') {
      // PostgreSQL returns `[{ id }]` for `returning`; SQLite and MySQL return `[id]`.
      const [inserted] = await database.db.table(table).returning('id').insert({ name })
      return Number(typeof inserted === 'object' ? inserted.id : inserted)
    }
    const id = keyType === 'uuid' ? randomUUID() : `key_${counter}`
    await database.db.table(table).insert({ id, name })
    return id
  }

  return {
    db: database.db,
    engine: database.engine,
    /** Whether the parent tables compare string keys case-insensitively on this engine. */
    caseInsensitiveKeys: options.caseInsensitiveKeys === true && database.engine !== 'pg',
    names,
    config,
    memberships: config.memberships,
    changes,
    runner,
    membershipsWithRunner: (override: KitRunner) =>
      defineAccessControl(config.config).attach(database.db, override).memberships,
    createUser: (name?: string): Promise<UserKey> => createRow(names.users, userKeyType, name),
    createScope: (): Promise<ScopeKey> => createRow(names.scope, scopeKeyType),
    /** Every membership row of a scope, raw, by id. */
    rows: (scopeId: ScopeKey) =>
      database.db.from(names.memberships).where('scope_id', scopeId).orderBy('id', 'asc'),
    async cleanup() {
      try {
        await dropSchema(database.db, names)
      } finally {
        await database.cleanup()
      }
    },
  }
}

export type MembershipFixture = Awaited<ReturnType<typeof membershipFixture>>

/** The `E_ACCESS_CONTROL_*` code of a rejected promise, or 'resolved'. */
export async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}
