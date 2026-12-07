import type { DateTime } from 'luxon'
import type { Database } from '@adonisjs/lucid/database'
import type { TransactionClientContract } from '@adonisjs/lucid/types/database'
import type { AccessControl } from './define.ts'

export type {
  MembershipService,
  AddMembershipInput,
  ChangeRoleInput,
  SetStatusInput,
  RemoveMembershipInput,
  LeaveInput,
  TransferOwnershipInput,
  ListForScopeInput,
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
export type { AbilityMap, AbilitySubject, MembershipResolver } from './ability_types.ts'
export type { ScopeMiddlewareOptions } from './scope_middleware_types.ts'
export type {
  AccessControlKitCallbackOptions,
  AccessControlKitCallbacks,
} from './account_kit_types.ts'
export type { DoctorCheck, DoctorReport, DoctorInput } from './doctor_types.ts'

/**
 * A Lucid transaction client for membership operations. Start it with Account Kit's
 * `TransactionManager.run`: required on SQLite, where it holds the shared writer lock, and
 * recommended on PostgreSQL and MySQL, where it runs MySQL at read committed. In a plain
 * `db.transaction()` on MySQL the package still reads the membership rows its rules decide on
 * with shared locks, which see the latest committed rows, except the empty-scope and duplicate
 * checks: two first members of one scope can both succeed there (see the memberships guide).
 *
 * On PostgreSQL and MySQL, hold no scope row lock in it when you call an operation that locks
 * (every write, `listForScope`, `identityRoles`, `assertCanAdministerIdentity`), and no user row
 * lock unless the operation names only that one user, as in Account Kit's hooks for
 * `acceptInvitation` and `prepareAccountDeletion`. The package locks users, then scopes, in
 * ascending key order (specification 4.2); a lock taken earlier in another order can deadlock
 * with a concurrent change. On SQLite the kit's writer lock serialises writers instead, and the
 * memberships guide describes the `authentication.withCurrent` configuration.
 */
export type Trx = TransactionClientContract

/** Key types for the users and scope tables; the same set as Account Kit's `--user-id-type`. */
export type KeyType = 'integer' | 'string' | 'uuid'

/** A scope (team) primary key after normalisation. */
export type ScopeKey = number | string

/** A user primary key after normalisation. */
export type UserKey = number | string

/** The two membership states. */
export type MembershipStatus = 'active' | 'suspended'

/** One membership row: a user's role in one scope. */
export interface Membership {
  scopeId: ScopeKey
  userId: UserKey
  role: string
  status: MembershipStatus
  createdAt: DateTime
  updatedAt: DateTime
}

/**
 * The acting user of an actor-authorised operation. `removeAllForScope` takes one for attribution
 * only: it sets the events' `actorId` and is not authorised.
 */
export interface Actor {
  id: UserKey
}

/** Change records passed to the awaited `onMembershipChanged` callback after the write. */
export type MembershipChange<Role extends string> =
  | { type: 'membership.added'; scopeId: ScopeKey; userId: UserKey; actorId: UserKey; role: Role }
  | { type: 'membership.first_member'; scopeId: ScopeKey; userId: UserKey; role: Role }
  | {
      type: 'membership.invitation_accepted'
      scopeId: ScopeKey
      userId: UserKey
      role: Role
      invitationId: number
    }
  | {
      type: 'membership.role_changed'
      scopeId: ScopeKey
      userId: UserKey
      actorId: UserKey
      from: string
      to: Role
    }
  | {
      type: 'membership.status_changed'
      scopeId: ScopeKey
      userId: UserKey
      actorId: UserKey
      from: MembershipStatus
      to: MembershipStatus
    }
  | {
      type: 'membership.removed'
      scopeId: ScopeKey
      userId: UserKey
      actorId: UserKey | null
      role: string
      reason: 'removed' | 'scope_deleted' | 'account_deleted'
    }
  | { type: 'membership.left'; scopeId: ScopeKey; userId: UserKey; role: string }
  | { type: 'membership.granted'; scopeId: ScopeKey; userId: UserKey; role: Role }
  | {
      type: 'membership.ownership_transferred'
      scopeId: ScopeKey
      fromUserId: UserKey
      toUserId: UserKey
      demotedTo: Role
    }

/** One page of a scope's members. */
export interface MembershipPage {
  items: Membership[]
  nextCursor: string | null
}

/**
 * The `roles` setting: an ordered tuple, lowest first, where the rank is the index; or a map from
 * role name to a non-negative integer tier, where roles on the same tier are peers.
 */
export type RoleInput = readonly [string, ...string[]] | Readonly<Record<string, number>>

/** The role union of a `roles` setting: the tuple's entries or the map's keys. */
export type RoleNameOf<R extends RoleInput> = R extends readonly string[]
  ? R[number]
  : keyof R & string

/** The resolved role list: the tuple itself, or the map's roles ordered by tier. */
export type RoleListOf<R extends RoleInput> = R extends readonly string[]
  ? Readonly<R>
  : readonly [RoleNameOf<R>, ...RoleNameOf<R>[]]

/**
 * Who holds a permission: a role name grants it to that role and every role ranked above it; a
 * non-empty list grants it to exactly the roles listed.
 */
export type PermissionGrant<Role extends string> = Role | readonly [Role, ...Role[]]

/**
 * The permission matrix: resource, then action, then who holds it. The reserved keys
 * `members:list`, `members:manage` and `invitations:manage` are always present.
 */
export type PermissionMap<Role extends string> = Record<
  string,
  Record<string, PermissionGrant<Role>>
> & {
  members: { list: PermissionGrant<Role>; manage: PermissionGrant<Role> } & Record<
    string,
    PermissionGrant<Role>
  >
  invitations: { manage: PermissionGrant<Role> } & Record<string, PermissionGrant<Role>>
}

/** The configuration accepted by `defineAccessControl`. */
export interface AccessControlConfig<
  R extends RoleInput,
  P extends PermissionMap<string> = PermissionMap<RoleNameOf<R>>,
> {
  /**
   * A tuple, lowest rank first, where the rank is the index; or a map from role name to tier,
   * where roles on the same tier are peers.
   */
  roles: R
  /** Optional. Must be the only role on the highest rank when set. Enables owner rules. */
  ownerRole?: RoleNameOf<R>
  /**
   * The role a previous owner takes in `transferOwnership`. Requires `ownerRole`. Defaults to the
   * only role on the highest rank below the owner; required when several roles share that rank.
   */
  ownerDemotedTo?: RoleNameOf<R>
  /** The app's users table and key type (must match Account Kit's). */
  users: { table: string; keyType: KeyType }
  /** The app's scope (team) table and key type. */
  scope: { table: string; keyType: KeyType }
  /** Memberships table name. Default 'memberships'. Set it when the app already has that table. */
  membershipsTable?: string
  /**
   * resource -> action -> grant. A role name grants that role and every higher rank; a list grants
   * exactly those roles. Must include the reserved keys.
   */
  permissions: P & PermissionMap<RoleNameOf<R>>
  /**
   * Awaited inside every membership write transaction, after the write. Throwing rolls back a
   * package-owned transaction; in a caller-owned transaction it rejects the operation and the
   * caller must roll back.
   * It must not lock or write other users' rows or Account Kit tables, which sit earlier in the
   * lock order; writing app tables is fine.
   */
  onMembershipChanged?: (change: MembershipChange<RoleNameOf<R>>, trx: Trx) => Promise<void>
}

/** The validated, frozen configuration carried by an `AccessControl` instance. */
export type ResolvedAccessControlConfig<
  R extends RoleInput = RoleInput,
  P extends PermissionMap<string> = PermissionMap<RoleNameOf<R>>,
> = Readonly<
  Omit<
    AccessControlConfig<R, P>,
    'roles' | 'ownerDemotedTo' | 'users' | 'scope' | 'permissions' | 'onMembershipChanged'
  > & {
    /**
     * Roles, lowest rank first; a tiered map is listed by tier, in declaration order within one.
     * A configuration rebuilt from a spread of `config` keeps the tiers from `roleRanks`.
     */
    readonly roles: RoleListOf<R>
    /** Each role's rank: the tuple index, or the tier from the map. */
    readonly roleRanks: Readonly<Record<RoleNameOf<R>, number>>
    /** The role a previous owner takes on transfer; `undefined` without an owner role. */
    readonly ownerDemotedTo: RoleNameOf<R> | undefined
    readonly users: Readonly<AccessControlConfig<R, P>['users']>
    readonly scope: Readonly<AccessControlConfig<R, P>['scope']>
    readonly permissions: {
      readonly [Resource in keyof P]: {
        readonly [Operation in keyof P[Resource]]: Readonly<P[Resource][Operation]>
      }
    }
    readonly membershipsTable: string
    /**
     * Declared as a method so an instance typed with its own roles stays assignable to a bare
     * `AccessControl`, which receives any role string.
     */
    onMembershipChanged?(change: MembershipChange<RoleNameOf<R>>, trx: Trx): Promise<void>
  }
>

/** `'resource:action'` keys of a permission map. */
export type PermissionKeysOfMap<P> = {
  [Res in keyof P & string]: `${Res}:${keyof P[Res] & string}`
}[keyof P & string]

/**
 * `'project:read' | 'project:write' | ...` derived from a permission map or from the
 * `AccessControl` instance a config file exports.
 */
export type PermissionKeyOf<T> =
  T extends AccessControl<any, infer P> ? PermissionKeysOfMap<P> : PermissionKeysOfMap<T>

/** The role union of an `AccessControl` instance. */
export type RoleOf<T> = T extends AccessControl<infer R, any> ? RoleNameOf<R> : never

/** The decision of a pure rule: allowed, or denied with the error code to raise. */
export type RuleResult = { allowed: true } | { allowed: false; code: AccessControlErrorCode }

/** Every public error code. */
export type AccessControlErrorCode =
  | 'E_ACCESS_CONTROL_FORBIDDEN'
  | 'E_ACCESS_CONTROL_NOT_A_MEMBER'
  | 'E_ACCESS_CONTROL_USER_NOT_FOUND'
  | 'E_ACCESS_CONTROL_ALREADY_MEMBER'
  | 'E_ACCESS_CONTROL_UNKNOWN_ROLE'
  | 'E_ACCESS_CONTROL_RANK_TOO_LOW'
  | 'E_ACCESS_CONTROL_OWNER_PROTECTED'
  | 'E_ACCESS_CONTROL_SELF_MANAGEMENT'
  | 'E_ACCESS_CONTROL_OWNER_DISABLED'
  | 'E_ACCESS_CONTROL_LAST_OWNER'
  | 'E_ACCESS_CONTROL_SCOPE_NOT_EMPTY'
  | 'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
  | 'E_ACCESS_CONTROL_INVALID_INPUT'
  | 'E_ACCESS_CONTROL_INVALID_CONFIG'
  | 'E_ACCESS_CONTROL_CONFLICT'

/** Anything that can say which SQL dialect it talks to: a query client, transaction or database. */
export type DialectSource = DialectClient | DialectDatabase

/** A query client or transaction: it knows its dialect. */
export interface DialectClient {
  dialect: { name: string }
}

/** A Lucid `Database`: its default connection knows the dialect. */
export interface DialectDatabase {
  /** The default connection's query client. */
  connection(): DialectClient
}

/**
 * The transaction adapter of specification 0.2, backed by Account Kit's `TransactionManager`
 * and timestamp helpers.
 */
export interface TransactionRunner {
  /**
   * @deprecated Nothing reads it, and it cannot prove where a runner comes from. Leave it out of
   * new runners.
   */
  source?: 'account-kit'
  /** Runs a database-only callback in its own transaction; SQLite writers serialise on the kit's lock row. */
  transaction<T>(db: Database, callback: (trx: Trx) => Promise<T>): Promise<T>
  /** Locks one row by `id`. On SQLite, verifies the runner already holds the writer lock. */
  lockRow(trx: Trx, table: string, id: number | string): Promise<void>
  /** The value to write or compare for a timestamp column, in UTC. */
  sqlTimestamp(client: DialectSource, at?: DateTime): string
  /** Reads a timestamp column whatever the driver returns. */
  readTimestamp(value: unknown): DateTime | null
}

/** The client's summary of an active membership with a configured role. */
export interface ClientMembershipSummary<
  Role extends string = string,
  Key extends string = string,
> {
  scopeId: string
  role: string
  permissions: Key[]
  assignableRoles: Role[]
}
