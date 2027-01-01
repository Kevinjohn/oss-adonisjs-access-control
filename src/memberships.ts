// The membership service (specification section 5) over the lock process of section 4.2.
import type { Database } from '@adonisjs/lucid/database'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { InvalidArgumentsException } from '@adonisjs/core/exceptions'
import { DateTime } from 'luxon'
import type { AccessControl } from './define.ts'
import {
  E_ACCESS_CONTROL_ALREADY_MEMBER,
  E_ACCESS_CONTROL_CONFLICT,
  E_ACCESS_CONTROL_FORBIDDEN,
  E_ACCESS_CONTROL_INVALID_INPUT,
  E_ACCESS_CONTROL_LAST_OWNER,
  E_ACCESS_CONTROL_NOT_A_MEMBER,
  E_ACCESS_CONTROL_OWNER_DISABLED,
  E_ACCESS_CONTROL_OWNER_PROTECTED,
  E_ACCESS_CONTROL_SCOPE_NOT_EMPTY,
  E_ACCESS_CONTROL_SCOPE_NOT_FOUND,
  E_ACCESS_CONTROL_SELF_MANAGEMENT,
  E_ACCESS_CONTROL_UNKNOWN_ROLE,
  E_ACCESS_CONTROL_USER_NOT_FOUND,
} from './errors.ts'
import * as errors from './errors.ts'
import { requireValidKey } from './keys.ts'
import { deleteScopeInvitations } from './kit_invitations.ts'
import { readStoredParentId, resolveStoredParentId } from './stored_keys.ts'
import {
  currentRead,
  haveSameKeys,
  lockScope,
  lockScopes,
  lockUsers,
  sortUniqueKeys,
} from './locks.ts'
import type { ScopeAccess } from './locks.ts'
import { createInvalidCursorError, decodeCursor, encodeCursor } from './pagination.ts'
import { isSqlite, sqliteCreatedAtInstant, toSqliteInstant } from './sqlite_instants.ts'
import {
  classifyMembership,
  holdsOwnership,
  isMembershipStatus,
  membershipStatuses,
} from './membership_state.ts'
import { readMembershipRow } from './membership_rows.ts'
import type { MembershipRow } from './membership_rows.ts'
import { decideHistoricalRoleManagement } from './rules.ts'
import type {
  Membership,
  MembershipChange,
  MembershipPage,
  MembershipStatus,
  RuleResult,
  ScopeKey,
  TransactionRunner,
  Trx,
  UserKey,
} from './types.ts'

import type {
  AddMembershipInput,
  ChangeRoleInput,
  SetStatusInput,
  RemoveMembershipInput,
  LeaveInput,
  TransferOwnershipInput,
  ListForScopeInput,
  ListForUsersOptions,
  ListScopesForUserInput,
  AuthorizeInput,
  CreateFirstMemberInput,
  AcceptInvitationInput,
  GrantMembershipInput,
  IdentityInput,
  IdentityRoles,
  PrepareAccountDeletionInput,
  RemoveAllForScopeInput,
  ExportForInput,
  MembershipExport,
} from './membership_types.ts'

type Row = MembershipRow

type ScopeMembershipState = { kind: 'empty' } | { kind: 'populated' }

function allow(result: RuleResult): void {
  if (!result.allowed) throw new errors[result.code]()
}

/** Splits keys for `listForUsers` queries, below every engine's limit on bound parameters. */
function splitIntoBatches(keys: UserKey[], size = 1000): UserKey[][] {
  return Array.from({ length: Math.ceil(keys.length / size) }, (_, index) =>
    keys.slice(index * size, (index + 1) * size)
  )
}

const membershipsChangedMessage =
  'access-control: memberships changed while their scopes were locked; retry'

/** Roles by scope in scope-key order, keeping the first row for a scope. */
function indexRolesByScope(memberships: Membership[]): Map<ScopeKey, string> {
  const roles = new Map<ScopeKey, string>()
  // Preserve the first row for a scope, even if an app-owned table lacks the unique pair.
  for (const membership of memberships)
    if (!roles.has(membership.scopeId)) roles.set(membership.scopeId, membership.role)
  return new Map(sortUniqueKeys(roles.keys()).map((scopeId) => [scopeId, roles.get(scopeId)!]))
}

/**
 * Memberships of users in scopes. Ordinary operations take an `actor` and apply the rules of
 * section 3 under the locks of section 4.2; trusted operations take no actor, except
 * `removeAllForScope`, whose `actor` is attribution only, and must not be exposed to request input
 * without the application's own checks. Write methods capture role, status
 * and invitation change data before asynchronous work, so reusing an input object cannot change
 * the validated value or the change reported for that call. Invitation acceptance also captures
 * its recipient key before resolving the scope.
 *
 * @example
 * ```ts
 * import accessControl from '@kevinjohn/adonisjs-access-control/services/main'
 *
 * const memberships = accessControl.memberships
 * const teams = await memberships.listForUser(42)
 * ```
 */
export class MembershipService<Role extends string = string, Permission extends string = string> {
  readonly #access: AccessControl<any, any>
  readonly #db: Database
  readonly #runner: TransactionRunner

  constructor(access: AccessControl<any, any>, db: Database, runner: TransactionRunner) {
    this.#access = access
    this.#db = db
    this.#runner = runner
  }

  get #roles(): readonly Role[] {
    return this.#access.roles as readonly Role[]
  }

  get #table(): string {
    return this.#access.config.membershipsTable
  }

  get #usersTable(): string {
    return this.#access.config.users.table
  }

  get #scopeTable(): string {
    return this.#access.config.scope.table
  }

  #requireScopeKey(value: unknown): ScopeKey {
    return requireValidKey(this.#access.config.scope.keyType, value, 'scopeId')
  }

  #requireUserKey(value: unknown, what = 'userId'): UserKey {
    return requireValidKey(this.#access.config.users.keyType, value, what)
  }

  /**
   * Runs `callback` in the caller's `trx`, or in a new transaction from the kit runner.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a transaction from the kit runner.
   */
  #run<T>(trx: Trx | undefined, callback: (trx: Trx) => Promise<T>): Promise<T> {
    return trx ? callback(trx) : this.#runner.transaction(this.#db, callback)
  }

  #requireTrx(trx: Trx | undefined, method: string): Trx {
    if (!trx)
      throw new InvalidArgumentsException(`access-control: ${method} requires a transaction`)
    return trx
  }

  #resolveQueryClient(trx: Trx | undefined): QueryClientContract {
    return trx ?? this.#db.connection()
  }

  #toMembership(row: Row): Membership {
    return readMembershipRow(
      {
        scopeKeyType: this.#access.config.scope.keyType,
        userKeyType: this.#access.config.users.keyType,
        readTimestamp: (value) => this.#runner.readTimestamp(value),
      },
      row
    )
  }

  #membershipQuery(client: QueryClientContract, scopeId: ScopeKey, userId: UserKey) {
    return client.from(this.#table).where({ scope_id: scopeId, user_id: userId })
  }

  /** `created_at` to order and compare by: by instant on SQLite (see `sqliteCreatedAtInstant`). */
  #createdAtColumn(client: QueryClientContract) {
    return isSqlite(client) ? client.raw(sqliteCreatedAtInstant) : 'created_at'
  }

  /** A cursor timestamp spelled for comparing with `#createdAtColumn`. */
  #createdAtValue(client: QueryClientContract, at: DateTime): string {
    return isSqlite(client) ? toSqliteInstant(at) : this.#runner.sqlTimestamp(client, at)
  }

  /** Memberships in the order the user lists return them. */
  #orderedMembershipsQuery(client: QueryClientContract) {
    return client.from(this.#table).orderBy([
      { column: this.#createdAtColumn(client), order: 'asc' },
      { column: 'id', order: 'asc' },
    ])
  }

  #userMembershipsQuery(client: QueryClientContract, userId: UserKey) {
    return this.#orderedMembershipsQuery(client).where('user_id', userId)
  }

  #scopeMembershipsQuery(client: QueryClientContract, scopeId: ScopeKey) {
    return client.from(this.#table).where('scope_id', scopeId).orderBy('id', 'asc')
  }

  #toOptionalMembership(row: Row | null | undefined): Membership | null {
    return row ? this.#toMembership(row) : null
  }

  /**
   * One membership without locks, as the caller's transaction sees it. Duplicate checks before an
   * insert use it too: the unique scope and user index refuses a duplicate anyway, and on MySQL a
   * locking read of a missing row locks the index gap, so neighbouring inserts in repeatable-read
   * transactions would deadlock.
   */
  async #readUnlocked(
    client: QueryClientContract,
    scopeId: ScopeKey,
    userId: UserKey
  ): Promise<Membership | null> {
    return this.#toOptionalMembership(await this.#membershipQuery(client, scopeId, userId).first())
  }

  /** One membership under the package's locks, read current (see `currentRead`). */
  async #read(trx: Trx, scopeId: ScopeKey, userId: UserKey): Promise<Membership | null> {
    return this.#toOptionalMembership(
      await currentRead(trx, this.#membershipQuery(trx, scopeId, userId)).first()
    )
  }

  async #readAll(client: QueryClientContract, userId: UserKey): Promise<Membership[]> {
    const rows = (await this.#userMembershipsQuery(client, userId)) as Row[]
    return rows.map((row) => this.#toMembership(row))
  }

  /** The user's memberships under the package's locks, read current (see `currentRead`). */
  async #readAllCurrent(trx: Trx, userId: UserKey): Promise<Membership[]> {
    const rows = (await currentRead(trx, this.#userMembershipsQuery(trx, userId))) as Row[]
    return rows.map((row) => this.#toMembership(row))
  }

  async #listScopeMemberships(
    client: QueryClientContract,
    scopeId: ScopeKey
  ): Promise<Membership[]> {
    const rows = (await this.#scopeMembershipsQuery(client, scopeId)) as Row[]
    return rows.map((row) => this.#toMembership(row))
  }

  /** The scope's memberships under the package's locks, read current (see `currentRead`). */
  async #listScopeMembershipsCurrent(trx: Trx, scopeId: ScopeKey): Promise<Membership[]> {
    const rows = (await currentRead(trx, this.#scopeMembershipsQuery(trx, scopeId))) as Row[]
    return rows.map((row) => this.#toMembership(row))
  }

  async #notifyMembershipChanged(change: MembershipChange<Role>, trx: Trx): Promise<void> {
    await this.#access.config.onMembershipChanged?.(change, trx)
  }

  async #insert(
    trx: Trx,
    { scopeId, userId, role }: { scopeId: ScopeKey; userId: UserKey; role: string }
  ): Promise<Membership> {
    const now = this.#runner.sqlTimestamp(trx, DateTime.utc())
    await trx.table(this.#table).insert({
      scope_id: scopeId,
      user_id: userId,
      role,
      status: 'active',
      created_at: now,
      updated_at: now,
    })
    return (await this.#read(trx, scopeId, userId))!
  }

  async #update(
    trx: Trx,
    {
      scopeId,
      userId,
      patch,
    }: {
      scopeId: ScopeKey
      userId: UserKey
      patch: { role: string } | { status: MembershipStatus }
    }
  ) {
    await trx
      .from(this.#table)
      .where({ scope_id: scopeId, user_id: userId })
      .update({ ...patch, updated_at: this.#runner.sqlTimestamp(trx, DateTime.utc()) })
    return (await this.#read(trx, scopeId, userId))!
  }

  async #delete(trx: Trx, scopeId: ScopeKey, userId: UserKey): Promise<void> {
    await trx.from(this.#table).where({ scope_id: scopeId, user_id: userId }).delete()
  }

  /** Locks the actor and target user rows in ascending order, then the scope row. */
  async #lock(trx: Trx, scopeId: ScopeKey, userIds: UserKey[], access: ScopeAccess): Promise<void> {
    await lockUsers(this.#runner, trx, { usersTable: this.#usersTable, userIds })
    await lockScope(this.#runner, trx, { scopeTable: this.#scopeTable, scopeId, access })
  }

  /** Serialized invitations must use exactly the spelling stored in a string scope parent. */
  async #requireStoredInvitationScopeId(
    client: QueryClientContract,
    scopeId: ScopeKey
  ): Promise<ScopeKey> {
    if (this.#access.config.scope.keyType !== 'string') return scopeId
    const stored = await readStoredParentId(client, this.#scopeTable, String(scopeId))
    if (stored === undefined) throw new E_ACCESS_CONTROL_SCOPE_NOT_FOUND()
    if (stored !== scopeId)
      throw new E_ACCESS_CONTROL_INVALID_INPUT(
        'access-control: invitation scope must use the stored spelling'
      )
    return stored
  }

  #resolveStoredUserId(client: QueryClientContract, userId: UserKey): Promise<UserKey> {
    return resolveStoredParentId(
      client,
      this.#usersTable,
      this.#access.config.users.keyType,
      userId
    )
  }

  /**
   * Maps each user key, and each stored spelling found, to the stored spelling. Only the database
   * knows its collation, so a string key without a user of exactly that spelling is resolved on
   * its own.
   */
  async #resolveStoredUserIds(
    client: QueryClientContract,
    userIds: UserKey[]
  ): Promise<Map<UserKey, UserKey>> {
    if (this.#access.config.users.keyType !== 'string')
      return new Map(userIds.map((userId) => [userId, userId]))
    const resolved = new Map<UserKey, UserKey>()
    for (const batch of splitIntoBatches(userIds))
      for (const user of await client.from(this.#usersTable).select('id').whereIn('id', batch))
        resolved.set(String(user.id), String(user.id))
    for (const userId of userIds)
      if (!resolved.has(userId))
        resolved.set(userId, await this.#resolveStoredUserId(client, userId))
    return resolved
  }

  #resolveStoredScopeId(client: QueryClientContract, scopeId: ScopeKey): Promise<ScopeKey> {
    return resolveStoredParentId(
      client,
      this.#scopeTable,
      this.#access.config.scope.keyType,
      scopeId
    )
  }

  /** The stored spellings of a scope and some users, read before any lock is taken. */
  async #resolveStoredKeys(
    trx: Trx,
    scopeId: ScopeKey,
    userIds: UserKey[]
  ): Promise<{ scopeId: ScopeKey; userIds: UserKey[] }> {
    const users: UserKey[] = []
    for (const id of userIds) users.push(await this.#resolveStoredUserId(trx, id))
    return { scopeId: await this.#resolveStoredScopeId(trx, scopeId), userIds: users }
  }

  /**
   * Read the first-member boundary while holding the scope lock. A plain read: on MySQL a locking
   * read of an empty scope locks the index gap, so concurrent first members of new scopes in
   * repeatable-read transactions would deadlock.
   */
  async #readScopeMembershipState(trx: Trx, scopeId: ScopeKey): Promise<ScopeMembershipState> {
    const existing = await trx.from(this.#table).select('id').where('scope_id', scopeId).first()
    if (existing) return { kind: 'populated' }
    return { kind: 'empty' }
  }

  async #requireScopeReadyForAdmission(trx: Trx, scopeId: ScopeKey): Promise<void> {
    if (this.#access.ownerRole === undefined) return
    const state = await this.#readScopeMembershipState(trx, scopeId)
    if (state.kind === 'empty')
      throw new E_ACCESS_CONTROL_INVALID_INPUT(
        'access-control: create the first member as owner before admitting another member'
      )
  }

  /**
   * Locks the scopes of memberships read before the locks. A scope deleted since that read is
   * `CONFLICT`, not `SCOPE_NOT_FOUND`: a caller's older MySQL snapshot can still list it.
   */
  async #lockReadScopes(trx: Trx, scopeIds: ScopeKey[]): Promise<void> {
    try {
      await lockScopes(this.#runner, trx, { scopeTable: this.#scopeTable, scopeIds })
    } catch (error) {
      if (error instanceof E_ACCESS_CONTROL_SCOPE_NOT_FOUND)
        throw new E_ACCESS_CONTROL_CONFLICT(membershipsChangedMessage)
      throw error
    }
  }

  async #requireExistingUser(trx: Trx, userId: UserKey): Promise<void> {
    const user = await currentRead(
      trx,
      trx.from(this.#usersTable).select('id').where('id', userId)
    ).first()
    if (!user) throw new E_ACCESS_CONTROL_USER_NOT_FOUND()
  }

  /**
   * The actor's active membership, then the rows that depend only on the actor: an unknown actor
   * role and `members:manage`. The target is looked at only after these pass.
   */
  async #requireManager(trx: Trx, scopeId: ScopeKey, actorId: UserKey): Promise<Membership> {
    const state = classifyMembership(this.#roles, await this.#read(trx, scopeId, actorId))
    if (state.kind === 'historical') throw new E_ACCESS_CONTROL_UNKNOWN_ROLE()
    if (state.kind !== 'active' || !this.#access.can(state.membership.role, 'members:manage'))
      throw new E_ACCESS_CONTROL_FORBIDDEN()
    return state.membership
  }

  async #requireTarget(trx: Trx, scopeId: ScopeKey, userId: UserKey): Promise<Membership> {
    const target = await this.#read(trx, scopeId, userId)
    if (!target) throw new E_ACCESS_CONTROL_NOT_A_MEMBER()
    return target
  }

  /**
   * The membership, or null. A plain read without locks.
   *
   * @example
   * ```ts
   * const member = await memberships.getMembership(12, 42)
   * ```
   */
  async getMembership(scopeId: ScopeKey, userId: UserKey, trx?: Trx): Promise<Membership | null> {
    const normalizedScope = this.#requireScopeKey(scopeId)
    const normalizedUser = this.#requireUserKey(userId)
    const client = this.#resolveQueryClient(trx)
    return this.#readUnlocked(
      client,
      await this.#resolveStoredScopeId(client, normalizedScope),
      await this.#resolveStoredUserId(client, normalizedUser)
    )
  }

  /**
   * Alias of `getMembership`.
   *
   * @example
   * ```ts
   * const member = await memberships.find(12, 42)
   * ```
   */
  async find(scopeId: ScopeKey, userId: UserKey, trx?: Trx): Promise<Membership | null> {
    return this.getMembership(scopeId, userId, trx)
  }

  /**
   * Reads an active membership with a configured role. Missing and suspended memberships return
   * null. An active row with an unconfigured role throws E_ACCESS_CONTROL_UNKNOWN_ROLE.
   * Like find, this reads without locking or authorizing the caller.
   *
   * @example
   * ```ts
   * const activeMember = await memberships.findActive(12, 42)
   * ```
   */
  async findActive(
    scopeId: ScopeKey,
    userId: UserKey,
    trx?: Trx
  ): Promise<(Membership & { role: Role; status: 'active' }) | null> {
    const state = classifyMembership(this.#roles, await this.find(scopeId, userId, trx))
    if (state.kind === 'historical') throw new E_ACCESS_CONTROL_UNKNOWN_ROLE()
    return state.kind === 'active' ? state.membership : null
  }

  /**
   * Reads an actor's membership for a serialized invitation, returning null when it is absent.
   * For a string-key scope the parent must exist and its stored spelling must match exactly.
   *
   * @example
   * ```ts
   * const member = await memberships.getMembershipInRequiredInvitationScope('12', 42, trx)
   * ```
   * @internal
   */
  async getMembershipInRequiredInvitationScope(
    scopeId: ScopeKey,
    userId: UserKey,
    trx?: Trx
  ): Promise<Membership | null> {
    const normalizedScope = this.#requireScopeKey(scopeId)
    const normalizedUser = this.#requireUserKey(userId)
    const client = this.#resolveQueryClient(trx)
    const exactScope = await this.#requireStoredInvitationScopeId(client, normalizedScope)
    return this.#readUnlocked(
      client,
      exactScope,
      await this.#resolveStoredUserId(client, normalizedUser)
    )
  }

  /**
   * Every membership of the user, ordered by `created_at, id`. A plain read without locks.
   *
   * @example
   * ```ts
   * const teams = await memberships.listForUser(42)
   * ```
   */
  async listForUser(userId: UserKey, trx?: Trx): Promise<Membership[]> {
    const normalizedUser = this.#requireUserKey(userId)
    const client = this.#resolveQueryClient(trx)
    return this.#readAll(client, await this.#resolveStoredUserId(client, normalizedUser))
  }

  /**
   * The memberships of several users, by the IDs as passed. Every requested ID is in the map, with
   * an empty array for a user without matching memberships; each list is ordered by
   * `created_at, id`. A plain read without locks: one query per 1000 users and none for an empty
   * list. String keys are resolved to their stored spelling first, as in `listForUser`.
   *
   * `status` defaults to `'all'`, which includes suspended memberships, as `listForUser` does.
   * `'active'` leaves them out, so a user whose only memberships are suspended has an empty array,
   * like a user without any. To check whether someone belongs only to another scope, use `'all'`.
   *
   * @throws {E_ACCESS_CONTROL_INVALID_INPUT} When an ID is not a valid user key, or `status` is neither `'active'` nor `'all'`.
   *
   * @example
   * ```ts
   * const membershipsByUser = await memberships.listForUsers([42, 43])
   * const unassigned = membershipsByUser.get(43)?.length === 0
   * ```
   */
  async listForUsers(
    userIds: readonly UserKey[],
    options: ListForUsersOptions = {}
  ): Promise<Map<UserKey, Membership[]>> {
    const status = options.status === undefined ? 'all' : options.status
    if (status !== 'active' && status !== 'all')
      throw new E_ACCESS_CONTROL_INVALID_INPUT('access-control: status must be active or all')
    const requested = new Map(userIds.map((userId) => [userId, this.#requireUserKey(userId)]))
    const client = this.#resolveQueryClient(options.trx)
    const stored = await this.#resolveStoredUserIds(client, [...new Set(requested.values())])
    const lists = new Map<UserKey, Membership[]>()
    for (const batch of splitIntoBatches([...new Set(stored.values())])) {
      // Lists of this batch only, so a row that two batches match is not added twice.
      const found = new Map<UserKey, Membership[]>(batch.map((userId) => [userId, []]))
      const rows = (await this.#orderedMembershipsQuery(client).whereIn('user_id', batch)) as Row[]
      for (const row of rows) {
        const membership = this.#toMembership(row)
        const { userId } = membership
        // A historical row may spell its user differently from the user row it belongs to.
        if (!stored.has(userId)) stored.set(userId, await this.#resolveStoredUserId(client, userId))
        found.get(stored.get(userId)!)?.push(membership)
      }
      for (const [userId, list] of found) lists.set(userId, list)
    }
    const result = new Map<UserKey, Membership[]>()
    for (const [userId, normalizedUser] of requested)
      result.set(
        userId,
        lists
          .get(stored.get(normalizedUser)!)!
          .filter((membership) => status === 'all' || membership.status === status)
      )
    return result
  }

  /**
   * Scope IDs where `userId` holds a matching membership, sorted in ascending `String(key)`
   * code-unit order. Defaults to `'active'` memberships; pass `status: 'suspended'` or `'all'` to
   * inspect other states. Optional `role` and `permission` narrow to matching configured roles
   * (historical unconfigured roles never satisfy a `permission` filter). A plain read without locks.
   *
   * @example
   * ```ts
   * const scopeIds = await memberships.listScopesForUser({
   *   userId: 42,
   *   permission: 'invitations:manage',
   * })
   * ```
   */
  async listScopesForUser(input: ListScopesForUserInput<Role, Permission>): Promise<ScopeKey[]> {
    const normalizedUser = this.#requireUserKey(input.userId)
    const status = input.status === undefined ? 'active' : input.status
    if (status !== 'all' && !isMembershipStatus(status))
      throw new E_ACCESS_CONTROL_INVALID_INPUT(
        'access-control: status must be active, suspended or all'
      )
    const role = input.role
    if (role !== undefined) {
      if (typeof role !== 'string')
        throw new E_ACCESS_CONTROL_INVALID_INPUT('access-control: role must be a string')
      if (!this.#roles.includes(role)) throw new E_ACCESS_CONTROL_UNKNOWN_ROLE()
    }
    const permission = input.permission
    if (
      permission !== undefined &&
      (typeof permission !== 'string' ||
        !(this.#access.permissionKeys as readonly string[]).includes(permission))
    )
      throw new E_ACCESS_CONTROL_INVALID_INPUT('access-control: unknown permission')

    const client = this.#resolveQueryClient(input.trx)
    const memberships = await this.#readAll(
      client,
      await this.#resolveStoredUserId(client, normalizedUser)
    )
    const matched: ScopeKey[] = []
    for (const membership of memberships) {
      if (status !== 'all' && membership.status !== status) continue
      if (role !== undefined && membership.role !== role) continue
      if (permission !== undefined && !this.#access.can(membership.role, permission)) continue
      matched.push(membership.scopeId)
    }
    return sortUniqueKeys(matched)
  }

  /**
   * The user's active membership when its role holds `permission`, read through the caller's
   * transaction. Throws `E_ACCESS_CONTROL_FORBIDDEN` for a missing or suspended membership, a
   * stored role outside the configured roles, and a role without the permission. Does not lock.
   *
   * @example
   * ```ts
   * await memberships.authorize({
   *   scopeId: 12,
   *   userId: 42,
   *   permission: 'members:list',
   *   trx,
   * })
   * ```
   */
  async authorize(input: AuthorizeInput): Promise<Membership> {
    const trx = this.#requireTrx(input.trx, 'authorize')
    const state = classifyMembership(this.#roles, await this.find(input.scopeId, input.userId, trx))
    if (state.kind !== 'active' || !this.#access.can(state.membership.role, input.permission))
      throw new E_ACCESS_CONTROL_FORBIDDEN()
    return state.membership
  }

  /**
   * Pages a scope's memberships in `created_at, id` order for an actor with `members:list`.
   * Locks the actor and scope before checking permission and fetching the page in one transaction.
   * Returns `{ items, nextCursor }` for every page, including an empty page.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * const { items, nextCursor } = await memberships.listForScope({
   *   actor: { id: 42 },
   *   scopeId: 12,
   *   limit: 25,
   * })
   * ```
   */
  async listForScope(input: ListForScopeInput): Promise<MembershipPage> {
    const normalizedScope = this.#requireScopeKey(input.scopeId)
    const normalizedActor = this.#requireUserKey(input.actor.id, 'actor.id')
    const limit = input.limit ?? 25
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new E_ACCESS_CONTROL_INVALID_INPUT(
        'access-control: limit must be an integer from 1 to 100'
      )
    const cursor = input.cursor === undefined ? null : decodeCursor(input.cursor)
    return this.#run(input.trx, async (trx) => {
      const {
        scopeId,
        userIds: [actorId],
      } = await this.#resolveStoredKeys(trx, normalizedScope, [normalizedActor])
      await this.#lock(trx, scopeId, [actorId], 'actor')
      const actor = await this.#read(trx, scopeId, actorId)
      if (!actor || actor.status !== 'active' || !this.#access.can(actor.role, 'members:list'))
        throw new E_ACCESS_CONTROL_FORBIDDEN()
      const query = trx.from(this.#table).where('scope_id', scopeId)
      const createdAt = this.#createdAtColumn(trx)
      // On SQLite the cursor carries the text the comparison reads: `strftime` rounds digits past
      // the millisecond, so a cursor read back from the row could sort before the row itself.
      if (isSqlite(trx))
        query.select('*', trx.raw(`${sqliteCreatedAtInstant} as created_at_instant`))
      if (cursor) {
        const timestamp = this.#runner.readTimestamp(cursor.createdAt)
        if (!timestamp?.isValid) throw createInvalidCursorError()
        const after = this.#createdAtValue(trx, timestamp)
        query.where((sub) => {
          sub
            .where(createdAt, '>', after)
            .orWhere((same) => same.where(createdAt, after).where('id', '>', cursor.id))
        })
      }
      const rows = (await query
        .orderBy([
          { column: createdAt, order: 'asc' },
          { column: 'id', order: 'asc' },
        ])
        .limit(limit + 1)) as Array<Row & { created_at_instant?: string | null }>
      const items = rows.slice(0, limit).map((row) => this.#toMembership(row))
      const last = rows.length > limit ? rows[limit - 1] : null
      if (!last) return { items, nextCursor: null }
      const lastCreatedAt =
        last.created_at_instant ?? this.#runner.readTimestamp(last.created_at)!.toUTC().toISO()!
      return { items, nextCursor: encodeCursor(lastCreatedAt, last.id) }
    })
  }

  /**
   * Adds a user to a scope with a role the actor may assign.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * const member = await memberships.add({
   *   actor: { id: 42 },
   *   scopeId: 12,
   *   userId: 43,
   *   role: 'viewer',
   * })
   * ```
   */
  async add(input: AddMembershipInput): Promise<Membership> {
    const normalizedScope = this.#requireScopeKey(input.scopeId)
    const normalizedUser = this.#requireUserKey(input.userId)
    const normalizedActor = this.#requireUserKey(input.actor.id, 'actor.id')
    const role = input.role
    return this.#run(input.trx, async (trx) => {
      const {
        scopeId,
        userIds: [actorId, userId],
      } = await this.#resolveStoredKeys(trx, normalizedScope, [normalizedActor, normalizedUser])
      await this.#lock(trx, scopeId, [actorId, userId], 'actor')
      const actor = await this.#requireManager(trx, scopeId, actorId)
      if (actorId === userId) throw new E_ACCESS_CONTROL_ALREADY_MEMBER()
      // The role rows depend on the actor and the input alone, so they come before the user lookup.
      allow(
        this.#access.decideAssignment({
          actorRole: actor.role,
          targetRole: role,
          nextRole: role,
          isSelf: false,
        })
      )
      await this.#requireExistingUser(trx, userId)
      if (await this.#readUnlocked(trx, scopeId, userId))
        throw new E_ACCESS_CONTROL_ALREADY_MEMBER()
      const membership = await this.#insert(trx, { scopeId, userId, role })
      await this.#notifyMembershipChanged(
        { type: 'membership.added', scopeId, userId, actorId, role: role as Role },
        trx
      )
      return membership
    })
  }

  /**
   * Changes a member's role. An unchanged role writes nothing and emits nothing. The owner
   * can migrate a historical role to a configured non-owner role.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * const member = await memberships.changeRole({
   *   actor: { id: 42 },
   *   scopeId: 12,
   *   userId: 43,
   *   role: 'editor',
   * })
   * ```
   */
  async changeRole(input: ChangeRoleInput): Promise<Membership> {
    const normalizedScope = this.#requireScopeKey(input.scopeId)
    const normalizedUser = this.#requireUserKey(input.userId)
    const normalizedActor = this.#requireUserKey(input.actor.id, 'actor.id')
    const role = input.role
    return this.#run(input.trx, async (trx) => {
      const {
        scopeId,
        userIds: [actorId, userId],
      } = await this.#resolveStoredKeys(trx, normalizedScope, [normalizedActor, normalizedUser])
      await this.#lock(trx, scopeId, [actorId, userId], 'actor')
      const actor = await this.#requireManager(trx, scopeId, actorId)
      if (actorId === userId) {
        if (actor.role === role) return actor
        throw new E_ACCESS_CONTROL_SELF_MANAGEMENT()
      }
      const target = await this.#requireTarget(trx, scopeId, userId)
      const historical = this.#access.rank(target.role) < 0
      if (historical) allow(decideHistoricalRoleManagement(this.#access.ownerRole, actor.role))
      allow(
        this.#access.decideAssignment({
          actorRole: actor.role,
          targetRole: historical ? role : target.role,
          nextRole: role,
          isSelf: false,
        })
      )
      if (target.role === role) return target
      const membership = await this.#update(trx, { scopeId, userId, patch: { role } })
      await this.#notifyMembershipChanged(
        {
          type: 'membership.role_changed',
          scopeId,
          userId,
          actorId,
          from: target.role,
          to: role as Role,
        },
        trx
      )
      return membership
    })
  }

  /**
   * Suspends or reactivates a member. An unchanged status writes nothing and emits nothing.
   * The owner can suspend members with historical roles. Reactivation requires a configured role.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * const member = await memberships.setStatus({
   *   actor: { id: 42 },
   *   scopeId: 12,
   *   userId: 43,
   *   status: 'suspended',
   * })
   * ```
   */
  async setStatus(input: SetStatusInput): Promise<Membership> {
    const normalizedScope = this.#requireScopeKey(input.scopeId)
    const normalizedUser = this.#requireUserKey(input.userId)
    const normalizedActor = this.#requireUserKey(input.actor.id, 'actor.id')
    const status = input.status
    if (!isMembershipStatus(status))
      throw new E_ACCESS_CONTROL_INVALID_INPUT(
        `access-control: status must be ${membershipStatuses.join(' or ')}`
      )
    return this.#run(input.trx, async (trx) => {
      const {
        scopeId,
        userIds: [actorId, userId],
      } = await this.#resolveStoredKeys(trx, normalizedScope, [normalizedActor, normalizedUser])
      await this.#lock(trx, scopeId, [actorId, userId], 'actor')
      const actor = await this.#requireManager(trx, scopeId, actorId)
      if (actorId === userId) {
        if (actor.status === status) return actor
        throw new E_ACCESS_CONTROL_SELF_MANAGEMENT()
      }
      const target = await this.#requireTarget(trx, scopeId, userId)
      if (this.#access.rank(target.role) < 0) {
        if (status === 'active') throw new E_ACCESS_CONTROL_UNKNOWN_ROLE()
        allow(decideHistoricalRoleManagement(this.#access.ownerRole, actor.role))
      } else {
        allow(
          this.#access.decideManagement({
            actorRole: actor.role,
            targetRole: target.role,
            isSelf: false,
          })
        )
      }
      if (target.status === status) return target
      const membership = await this.#update(trx, { scopeId, userId, patch: { status } })
      await this.#notifyMembershipChanged(
        {
          type: 'membership.status_changed',
          scopeId,
          userId,
          actorId,
          from: target.status,
          to: status,
        },
        trx
      )
      return membership
    })
  }

  /**
   * Removes a member the actor may manage. The owner can remove members with historical roles.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * await memberships.remove({ actor: { id: 42 }, scopeId: 12, userId: 43 })
   * ```
   */
  async remove(input: RemoveMembershipInput): Promise<void> {
    const normalizedScope = this.#requireScopeKey(input.scopeId)
    const normalizedUser = this.#requireUserKey(input.userId)
    const normalizedActor = this.#requireUserKey(input.actor.id, 'actor.id')
    await this.#run(input.trx, async (trx) => {
      const {
        scopeId,
        userIds: [actorId, userId],
      } = await this.#resolveStoredKeys(trx, normalizedScope, [normalizedActor, normalizedUser])
      await this.#lock(trx, scopeId, [actorId, userId], 'actor')
      const actor = await this.#requireManager(trx, scopeId, actorId)
      const target = await this.#requireTarget(trx, scopeId, userId)
      allow(
        this.#access.rank(target.role) < 0
          ? decideHistoricalRoleManagement(this.#access.ownerRole, actor.role)
          : this.#access.decideManagement({
              actorRole: actor.role,
              targetRole: target.role,
              isSelf: actorId === userId,
            })
      )
      await this.#delete(trx, scopeId, userId)
      await this.#notifyMembershipChanged(
        {
          type: 'membership.removed',
          scopeId,
          userId,
          actorId,
          role: target.role as Role,
          reason: 'removed',
        },
        trx
      )
    })
  }

  /**
   * A member leaves on their own, suspended or not; the owner cannot.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * await memberships.leave({ scopeId: 12, userId: 43 })
   * ```
   */
  async leave(input: LeaveInput): Promise<void> {
    const normalizedScope = this.#requireScopeKey(input.scopeId)
    const normalizedUser = this.#requireUserKey(input.userId)
    await this.#run(input.trx, async (trx) => {
      const {
        scopeId,
        userIds: [userId],
      } = await this.#resolveStoredKeys(trx, normalizedScope, [normalizedUser])
      await this.#lock(trx, scopeId, [userId], 'leave')
      const membership = await this.#requireTarget(trx, scopeId, userId)
      if (holdsOwnership(this.#access.ownerRole, membership))
        throw new E_ACCESS_CONTROL_OWNER_PROTECTED()
      await this.#delete(trx, scopeId, userId)
      await this.#notifyMembershipChanged(
        { type: 'membership.left', scopeId, userId, role: membership.role as Role },
        trx
      )
    })
  }

  /**
   * The active owner transfers ownership to an active member with a configured role and
   * takes `ownerDemotedTo`.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * await memberships.transferOwnership({ actor: { id: 42 }, scopeId: 12, toUserId: 43 })
   * ```
   */
  async transferOwnership(input: TransferOwnershipInput): Promise<void> {
    const ownerRole = this.#access.ownerRole
    if (ownerRole === undefined) throw new E_ACCESS_CONTROL_OWNER_DISABLED()
    const normalizedScope = this.#requireScopeKey(input.scopeId)
    const normalizedToUser = this.#requireUserKey(input.toUserId, 'toUserId')
    const normalizedActor = this.#requireUserKey(input.actor.id, 'actor.id')
    const demotedTo: string = this.#access.ownerDemotedTo
    await this.#run(input.trx, async (trx) => {
      const {
        scopeId,
        userIds: [actorId, toUserId],
      } = await this.#resolveStoredKeys(trx, normalizedScope, [normalizedActor, normalizedToUser])
      await this.#lock(trx, scopeId, [actorId, toUserId], 'actor')
      const actor = await this.#read(trx, scopeId, actorId)
      if (!actor || actor.status !== 'active' || actor.role !== ownerRole)
        throw new E_ACCESS_CONTROL_FORBIDDEN()
      if (toUserId === actorId) throw new E_ACCESS_CONTROL_SELF_MANAGEMENT()
      const target = await this.#requireTarget(trx, scopeId, toUserId)
      if (target.status !== 'active')
        throw new E_ACCESS_CONTROL_INVALID_INPUT(
          'access-control: ownership can only go to an active member'
        )
      if (this.#access.rank(target.role) < 0) throw new E_ACCESS_CONTROL_UNKNOWN_ROLE()
      await this.#update(trx, { scopeId, userId: actorId, patch: { role: demotedTo } })
      await this.#update(trx, { scopeId, userId: toUserId, patch: { role: ownerRole } })
      await this.#notifyMembershipChanged(
        {
          type: 'membership.ownership_transferred',
          scopeId,
          fromUserId: actorId,
          toUserId,
          demotedTo: demotedTo as Role,
        },
        trx
      )
    })
  }

  /**
   * Trusted: the first member of an empty scope, as owner when owner rules are on.
   * Requires an existing user.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * const owner = await memberships.createFirstMember({ scopeId: 12, userId: 42 })
   * ```
   */
  async createFirstMember(input: CreateFirstMemberInput): Promise<Membership> {
    const normalizedScope = this.#requireScopeKey(input.scopeId)
    const normalizedUser = this.#requireUserKey(input.userId)
    const ownerRole = this.#access.ownerRole
    let role: string
    if (ownerRole !== undefined) {
      if (input.role !== undefined && input.role !== ownerRole)
        throw new E_ACCESS_CONTROL_INVALID_INPUT(
          'access-control: the first member takes the owner role'
        )
      role = ownerRole
    } else {
      if (input.role === undefined || !this.#access.can(input.role, 'members:manage'))
        throw new E_ACCESS_CONTROL_INVALID_INPUT(
          'access-control: the first member needs a role with members:manage'
        )
      role = input.role
    }
    return this.#run(input.trx, async (trx) => {
      const {
        scopeId,
        userIds: [userId],
      } = await this.#resolveStoredKeys(trx, normalizedScope, [normalizedUser])
      await this.#lock(trx, scopeId, [userId], 'trusted')
      const state = await this.#readScopeMembershipState(trx, scopeId)
      if (state.kind !== 'empty') throw new E_ACCESS_CONTROL_SCOPE_NOT_EMPTY()
      await this.#requireExistingUser(trx, userId)
      const membership = await this.#insert(trx, { scopeId, userId, role })
      await this.#notifyMembershipChanged(
        { type: 'membership.first_member', scopeId, userId, role: role as Role },
        trx
      )
      return membership
    })
  }

  /**
   * Trusted: the membership an accepted invitation grants, inside the kit's transaction.
   * With owner rules enabled, create the first member before accepting invitations.
   *
   * @example
   * ```ts
   * await memberships.acceptInvitation({
   *   scopeId: 12,
   *   userId: 43,
   *   role: 'viewer',
   *   invitationId: 7,
   *   trx,
   * })
   * ```
   */
  async acceptInvitation(input: AcceptInvitationInput): Promise<Membership> {
    const trx = this.#requireTrx(input.trx, 'acceptInvitation')
    const role = input.role
    const invitationId = input.invitationId
    if (this.#access.rank(role) < 0 || role === this.#access.ownerRole)
      throw new E_ACCESS_CONTROL_INVALID_INPUT(
        'access-control: an invitation role must be a known non-owner role'
      )
    const normalizedScopeId = this.#requireScopeKey(input.scopeId)
    const normalizedUserId = this.#requireUserKey(input.userId)
    const scopeId = await this.#requireStoredInvitationScopeId(trx, normalizedScopeId)
    const userId = await this.#resolveStoredUserId(trx, normalizedUserId)
    await this.#lock(trx, scopeId, [userId], 'trusted')
    if (await this.#readUnlocked(trx, scopeId, userId)) throw new E_ACCESS_CONTROL_ALREADY_MEMBER()
    await this.#requireScopeReadyForAdmission(trx, scopeId)
    const membership = await this.#insert(trx, { scopeId, userId, role })
    await this.#notifyMembershipChanged(
      {
        type: 'membership.invitation_accepted',
        scopeId,
        userId,
        role: role as Role,
        invitationId,
      },
      trx
    )
    return membership
  }

  /**
   * Trusted: a membership the application grants after its own admission checks, in its transaction.
   * With owner rules enabled, create the first member before granting other memberships.
   *
   * @example
   * ```ts
   * await memberships.grant({ scopeId: 12, userId: 43, role: 'viewer', trx })
   * ```
   */
  async grant(input: GrantMembershipInput): Promise<Membership> {
    const trx = this.#requireTrx(input.trx, 'grant')
    const role = input.role
    if (this.#access.rank(role) < 0 || role === this.#access.ownerRole)
      throw new E_ACCESS_CONTROL_INVALID_INPUT(
        'access-control: a granted role must be a known non-owner role'
      )
    const { scopeId, userIds } = await this.#resolveStoredKeys(
      trx,
      this.#requireScopeKey(input.scopeId),
      [this.#requireUserKey(input.userId)]
    )
    const [userId] = userIds
    await this.#lock(trx, scopeId, [userId], 'trusted')
    await this.#requireExistingUser(trx, userId)
    if (await this.#readUnlocked(trx, scopeId, userId)) throw new E_ACCESS_CONTROL_ALREADY_MEMBER()
    await this.#requireScopeReadyForAdmission(trx, scopeId)
    const membership = await this.#insert(trx, { scopeId, userId, role })
    await this.#notifyMembershipChanged(
      { type: 'membership.granted', scopeId, userId, role: role as Role },
      trx
    )
    return membership
  }

  /**
   * Trusted read for the identity predicate, under the transaction locks of 4.2.
   * Includes active actor memberships and all target memberships in scope-key order.
   * Throws `E_ACCESS_CONTROL_CONFLICT` when the memberships read before the scope locks differ
   * from those read after, as in a MySQL `trx` whose snapshot predates a membership change.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * const { actorRoles, targetRoles } = await memberships.identityRoles({
   *   actorId: 42,
   *   targetId: 43,
   * })
   * ```
   */
  async identityRoles(input: IdentityInput): Promise<IdentityRoles> {
    return this.#run(input.trx, async (trx) => {
      const actorId = await this.#resolveStoredUserId(
        trx,
        this.#requireUserKey(input.actorId, 'actorId')
      )
      const targetId = await this.#resolveStoredUserId(
        trx,
        this.#requireUserKey(input.targetId, 'targetId')
      )
      await lockUsers(this.#runner, trx, {
        usersTable: this.#usersTable,
        userIds: [actorId, targetId],
      })
      const scopeIdsOf = (...lists: Membership[][]) => lists.flat().map((m) => m.scopeId)
      const actorBefore = await this.#readAll(trx, actorId)
      const targetBefore = actorId === targetId ? actorBefore : await this.#readAll(trx, targetId)
      const lockedScopeIds = scopeIdsOf(actorBefore, targetBefore)
      await this.#lockReadScopes(trx, lockedScopeIds)
      const actorMemberships = await this.#readAllCurrent(trx, actorId)
      const targetMemberships =
        actorId === targetId ? actorMemberships : await this.#readAllCurrent(trx, targetId)
      // The user locks freeze both sets, but a caller's older MySQL snapshot can predate them.
      if (!haveSameKeys(lockedScopeIds, scopeIdsOf(actorMemberships, targetMemberships)))
        throw new E_ACCESS_CONTROL_CONFLICT(membershipsChangedMessage)
      return {
        actorRoles: indexRolesByScope(
          actorMemberships.filter((membership) => membership.status === 'active')
        ),
        targetRoles: indexRolesByScope(targetMemberships),
      }
    })
  }

  /**
   * The roles the identity predicate reads, under the locks of 4.2: every membership of the target
   * and the actor's active memberships in the target's scopes. Locks both users, then only the
   * target's scopes. Throws `E_ACCESS_CONTROL_CONFLICT` when the target's memberships read before
   * the scope locks differ from those read after.
   */
  async #readTargetScopeRoles(
    trx: Trx,
    actorId: UserKey,
    targetId: UserKey
  ): Promise<IdentityRoles> {
    await lockUsers(this.#runner, trx, {
      usersTable: this.#usersTable,
      userIds: [actorId, targetId],
    })
    const targetBefore = await this.#readAll(trx, targetId)
    const scopeIds = targetBefore.map((membership) => membership.scopeId)
    await this.#lockReadScopes(trx, scopeIds)
    const targetMemberships = await this.#readAllCurrent(trx, targetId)
    const currentScopeIds = targetMemberships.map((membership) => membership.scopeId)
    // The user lock freezes the target's set, but a caller's older MySQL snapshot can predate it.
    if (!haveSameKeys(scopeIds, currentScopeIds))
      throw new E_ACCESS_CONTROL_CONFLICT(membershipsChangedMessage)
    const actorRows =
      scopeIds.length === 0
        ? []
        : ((await currentRead(
            trx,
            this.#userMembershipsQuery(trx, actorId).whereIn('scope_id', sortUniqueKeys(scopeIds))
          )) as Row[])
    return {
      actorRoles: indexRolesByScope(
        actorRows
          .map((row) => this.#toMembership(row))
          .filter((membership) => membership.status === 'active')
      ),
      targetRoles: indexRolesByScope(targetMemberships),
    }
  }

  /**
   * Trusted: the identity predicate over the target's scopes; false is `FORBIDDEN`. Locks both
   * users and only the target's scopes, which are all the predicate reads; see `identityRoles` for
   * the maps.
   *
   * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a package-owned transaction.
   *
   * @example
   * ```ts
   * await memberships.assertCanAdministerIdentity({ actorId: 42, targetId: 43, trx })
   * ```
   */
  async assertCanAdministerIdentity(input: IdentityInput): Promise<void> {
    await this.#run(input.trx, async (trx) => {
      const actorId = await this.#resolveStoredUserId(
        trx,
        this.#requireUserKey(input.actorId, 'actorId')
      )
      const targetId = await this.#resolveStoredUserId(
        trx,
        this.#requireUserKey(input.targetId, 'targetId')
      )
      const { actorRoles, targetRoles } = await this.#readTargetScopeRoles(trx, actorId, targetId)
      if (!this.#access.canAdministerIdentity(actorRoles, targetRoles, actorId === targetId))
        throw new E_ACCESS_CONTROL_FORBIDDEN()
    })
  }

  /**
   * Called by the kit's deleting hook: refuses an owner, else removes every membership.
   *
   * @example
   * ```ts
   * await memberships.prepareAccountDeletion({ userId: 43, trx })
   * ```
   */
  async prepareAccountDeletion(input: PrepareAccountDeletionInput): Promise<void> {
    const trx = this.#requireTrx(input.trx, 'prepareAccountDeletion')
    const userId = await this.#resolveStoredUserId(trx, this.#requireUserKey(input.userId))
    const before = await this.#readAll(trx, userId)
    // An empty scope set locks no scope, so lock the user row instead, whatever the driver: on
    // SQLite lockRow verifies Account Kit's writer lock where the kit checks one (`better-sqlite3`
    // and `sqlite3`), and on PostgreSQL and MySQL the kit already holds this row.
    if (before.length === 0) await this.#runner.lockRow(trx, this.#usersTable, userId)
    await this.#lockReadScopes(
      trx,
      before.map((membership) => membership.scopeId)
    )
    const memberships = await this.#readAllCurrent(trx, userId)
    const ownerRole = this.#access.ownerRole
    if (memberships.some((membership) => holdsOwnership(ownerRole, membership)))
      throw new E_ACCESS_CONTROL_LAST_OWNER()
    await trx.from(this.#table).where('user_id', userId).delete()
    for (const membership of memberships)
      await this.#notifyMembershipChanged(
        {
          type: 'membership.removed',
          scopeId: membership.scopeId,
          userId,
          actorId: null,
          role: membership.role as Role,
          reason: 'account_deleted',
        },
        trx
      )
  }

  /**
   * Trusted: the app authorises the scope deletion itself; this method checks no permission.
   * Called by the app before deleting a scope row: removes every membership of the scope and
   * deletes the scope's pending Account Kit invitations, so a scope key used again later admits
   * none of the old scope's invitees. The deleted invitations emit no kit notification. The
   * optional `actor` only sets `actorId` on the `membership.removed` events.
   *
   * @example
   * ```ts
   * await memberships.removeAllForScope({ scopeId: 12, actor: { id: 42 }, trx })
   * await trx.from('teams').where('id', 12).delete()
   * ```
   */
  async removeAllForScope(input: RemoveAllForScopeInput): Promise<void> {
    const trx = this.#requireTrx(input.trx, 'removeAllForScope')
    const scopeId = await this.#resolveStoredScopeId(trx, this.#requireScopeKey(input.scopeId))
    const actorId =
      input.actor === undefined
        ? null
        : await this.#resolveStoredUserId(trx, this.#requireUserKey(input.actor.id, 'actor.id'))
    const before = await this.#listScopeMemberships(trx, scopeId)
    await lockUsers(this.#runner, trx, {
      usersTable: this.#usersTable,
      userIds: before.map((membership) => membership.userId),
    })
    // After the member users and before the scope: an acceptance holds its invitation rows while
    // it waits for the scope row (specification 4.2).
    await deleteScopeInvitations(trx, scopeId)
    await lockScope(this.#runner, trx, { scopeTable: this.#scopeTable, scopeId, access: 'trusted' })
    const members = await this.#listScopeMembershipsCurrent(trx, scopeId)
    if (
      !haveSameKeys(
        before.map((m) => m.userId),
        members.map((m) => m.userId)
      )
    )
      throw new E_ACCESS_CONTROL_CONFLICT()
    await trx.from(this.#table).where('scope_id', scopeId).delete()
    for (const membership of members)
      await this.#notifyMembershipChanged(
        {
          type: 'membership.removed',
          scopeId,
          userId: membership.userId,
          actorId,
          role: membership.role as Role,
          reason: 'scope_deleted',
        },
        trx
      )
  }

  /**
   * The user's memberships with ISO timestamps, for a data export.
   *
   * @example
   * ```ts
   * const { memberships: exportedTeams } = await memberships.exportFor({ userId: 42 })
   * ```
   */
  async exportFor(input: ExportForInput): Promise<MembershipExport> {
    const memberships = await this.listForUser(input.userId, input.trx)
    return {
      memberships: memberships.map((m) => ({
        scopeId: m.scopeId,
        role: m.role,
        status: m.status,
        createdAt: m.createdAt.toUTC().toISO()!,
        updatedAt: m.updatedAt.toUTC().toISO()!,
      })),
    }
  }
}
