import type { Database } from '@adonisjs/lucid/database'
import { InvalidArgumentsException, RuntimeException } from '@adonisjs/core/exceptions'
import { MembershipService } from './memberships.ts'
import { createAbilities } from './abilities.ts'
import type { AbilityMap, MembershipResolver } from './ability_types.ts'
import { buildClientMembershipSummary } from './client_membership.ts'
import { sqlIdentifierPattern } from './identifiers.ts'
import * as rules from './rules.ts'
import type { RoleMatrix } from './rules.ts'
import type {
  AccessControlConfig,
  ClientMembershipSummary,
  KeyType,
  Membership,
  PermissionKeyOf,
  PermissionMap,
  ResolvedAccessControlConfig,
  RoleInput,
  RoleListOf,
  RoleNameOf,
  RuleResult,
  ScopeKey,
  TransactionRunner,
} from './types.ts'

const rolePattern = /^[a-z][a-z0-9_-]*$/
const namePattern = /^[a-z][a-zA-Z0-9]*$/
const keyTypes: readonly KeyType[] = ['integer', 'string', 'uuid']
const reservedKeys = ['members:list', 'members:manage', 'invitations:manage'] as const

type Attachment<Role extends string> =
  { kind: 'unattached' } | { kind: 'attached'; service: MembershipService<Role> }

/** A config value for an error message; never throws, whatever the value. */
function describeValue(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'bigint') return String(value)
  try {
    return String(JSON.stringify(value))
  } catch {
    return Object.prototype.toString.call(value)
  }
}

function createInvalidConfigError(detail: string): InvalidArgumentsException {
  return new InvalidArgumentsException(`access-control: invalid configuration: ${detail}`)
}

function assertIdentifier(name: string, value: unknown): void {
  if (typeof value !== 'string' || !sqlIdentifierPattern.test(value))
    throw createInvalidConfigError(`${name} ${describeValue(value)} is not a plain SQL identifier`)
}

function assertKeyType(name: string, value: unknown): void {
  if (!keyTypes.includes(value as KeyType))
    throw createInvalidConfigError(
      `${name} ${describeValue(value)} must be integer, string or uuid`
    )
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Role names to ranks, lowest rank first; declaration order holds within a rank. */
function requireRoleRanks(roles: unknown): Map<string, number> {
  const entries: [unknown, unknown][] = Array.isArray(roles)
    ? Array.from(roles, (role, index) => [role, index])
    : isPlainObject(roles)
      ? Object.entries(roles)
      : []
  if (entries.length === 0) throw createInvalidConfigError('roles must list at least one role')
  const ranks = new Map<string, number>()
  for (const [role, roleRank] of entries) {
    if (typeof role !== 'string' || !rolePattern.test(role) || role.length > 32)
      throw createInvalidConfigError(
        `roles: role name ${describeValue(role)} must match ^[a-z][a-z0-9_-]*$ and be at most 32 characters`
      )
    if (ranks.has(role)) throw createInvalidConfigError(`roles: duplicate role "${role}"`)
    if (typeof roleRank !== 'number' || !Number.isSafeInteger(roleRank) || roleRank < 0)
      throw createInvalidConfigError(
        `roles.${role} has rank ${describeValue(roleRank)}; a rank must be a non-negative integer`
      )
    ranks.set(role, roleRank)
  }
  return new Map([...ranks].sort(([, left], [, right]) => left - right))
}

function listRolesOnRank(ranks: ReadonlyMap<string, number>, roleRank: number): string[] {
  return [...ranks].filter(([, candidate]) => candidate === roleRank).map(([role]) => role)
}

/** The roles holding one permission: a role and every higher rank, or exactly the roles listed. */
function requireGrant(
  key: string,
  grant: unknown,
  ranks: ReadonlyMap<string, number>
): ReadonlySet<string> {
  const notARole = (role: unknown) =>
    createInvalidConfigError(`permission ${key} names ${describeValue(role)}, not a role`)
  if (typeof grant === 'string') {
    const minimum = ranks.get(grant)
    if (minimum === undefined) throw notARole(grant)
    const peers = listRolesOnRank(ranks, minimum)
    if (peers.length > 1)
      throw createInvalidConfigError(
        `permission ${key} names "${grant}", which shares its rank with ${peers
          .filter((peer) => peer !== grant)
          .map((peer) => `"${peer}"`)
          .join(', ')}; list the roles that hold it instead`
      )
    return new Set([...ranks].filter(([, roleRank]) => roleRank >= minimum).map(([role]) => role))
  }
  if (!Array.isArray(grant) || grant.length === 0)
    throw createInvalidConfigError(`permission ${key} must name a role or list at least one role`)
  const holders = new Set<string>()
  for (const role of grant) {
    if (typeof role !== 'string' || !ranks.has(role)) throw notARole(role)
    if (holders.has(role)) throw createInvalidConfigError(`permission ${key} lists "${role}" twice`)
    holders.add(role)
  }
  return holders
}

/**
 * Checks the owner role and returns its demotion role: the configured one, or the only role on
 * the rank below the owner.
 */
function requireOwnerDemotedTo(
  config: AccessControlConfig<any, any>,
  roles: readonly string[],
  ranks: ReadonlyMap<string, number>,
  rolesByPermission: ReadonlyMap<string, ReadonlySet<string>>
): string | undefined {
  const ownerRole: unknown = config.ownerRole
  const ownerDemotedTo: unknown = config.ownerDemotedTo
  if (ownerRole === undefined) {
    if (ownerDemotedTo !== undefined)
      throw createInvalidConfigError('ownerDemotedTo needs ownerRole')
    return undefined
  }
  if (roles.length < 2) throw createInvalidConfigError('ownerRole needs at least two roles')
  const highest = roles[roles.length - 1]
  if (ownerRole !== highest || listRolesOnRank(ranks, ranks.get(highest)!).length > 1)
    throw createInvalidConfigError(
      `ownerRole ${describeValue(ownerRole)} must be the last role and the only role on the highest rank`
    )
  // A list grant inherits nothing, so the owner must be listed to stay in charge of the scope.
  for (const key of reservedKeys)
    if (!rolesByPermission.get(key)!.has(highest))
      throw createInvalidConfigError(`ownerRole "${highest}" must hold the reserved key ${key}`)
  if (ownerDemotedTo !== undefined) {
    if (
      typeof ownerDemotedTo !== 'string' ||
      !ranks.has(ownerDemotedTo) ||
      ownerDemotedTo === ownerRole
    )
      throw createInvalidConfigError(
        `ownerDemotedTo ${describeValue(ownerDemotedTo)} must be a role other than ownerRole`
      )
    return ownerDemotedTo
  }
  const below = listRolesOnRank(ranks, ranks.get(roles[roles.length - 2])!)
  if (below.length > 1)
    throw createInvalidConfigError(
      `ownerDemotedTo is required: ${below.map((role) => `"${role}"`).join(', ')} share the highest rank below ownerRole`
    )
  return below[0]
}

/**
 * The ranks of the configured roles. A spread of a resolved `config` carries its `roleRanks`
 * beside the ordered list; when both describe the same roles in the same order, the ranks keep
 * peers on one tier. Any other `roles` value replaces them, and a `roleRanks` key that no
 * instance produced is ignored.
 */
function requireRoles(
  config: AccessControlConfig<any, any>,
  resolvedRoleRanks: WeakSet<object>
): Map<string, number> {
  const roles: unknown = config.roles
  const roleRanks: unknown = (config as { roleRanks?: unknown }).roleRanks
  if (Array.isArray(roles) && isPlainObject(roleRanks) && resolvedRoleRanks.has(roleRanks)) {
    const ranks = requireRoleRanks(roleRanks)
    const names = [...ranks.keys()]
    if (names.length === roles.length && names.every((name, index) => name === roles[index]))
      return ranks
  }
  return requireRoleRanks(roles)
}

/** Validation per specification 2.3; returns the matrix the rules read and the demotion role. */
function requireRoleMatrix(
  config: AccessControlConfig<any, any>,
  resolvedRoleRanks: WeakSet<object>
): {
  matrix: RoleMatrix
  ownerDemotedTo: string | undefined
} {
  const ranks = requireRoles(config, resolvedRoleRanks)
  const roles = Object.freeze([...ranks.keys()])
  const permissions: unknown = config.permissions
  if (typeof permissions !== 'object' || permissions === null)
    throw createInvalidConfigError('permissions must be an object of resources')
  const rolesByPermission = new Map<string, ReadonlySet<string>>()
  for (const [resource, operations] of Object.entries(permissions as Record<string, unknown>)) {
    if (!namePattern.test(resource))
      throw createInvalidConfigError(
        `resource name ${JSON.stringify(resource)} must match ^[a-z][a-zA-Z0-9]*$`
      )
    if (typeof operations !== 'object' || operations === null)
      throw createInvalidConfigError(`resource "${resource}" must map operations to roles`)
    for (const [operation, grant] of Object.entries(operations as Record<string, unknown>)) {
      if (!namePattern.test(operation))
        throw createInvalidConfigError(
          `operation name ${JSON.stringify(operation)} must match ^[a-z][a-zA-Z0-9]*$`
        )
      const key = `${resource}:${operation}`
      rolesByPermission.set(key, requireGrant(key, grant, ranks))
    }
  }
  for (const key of reservedKeys)
    if (!rolesByPermission.has(key))
      throw createInvalidConfigError(`reserved key ${key} is missing`)
  const ownerDemotedTo = requireOwnerDemotedTo(config, roles, ranks, rolesByPermission)
  assertIdentifier('users.table', config.users?.table)
  assertKeyType('users.keyType', config.users?.keyType)
  assertIdentifier('scope.table', config.scope?.table)
  assertKeyType('scope.keyType', config.scope?.keyType)
  if (config.membershipsTable !== undefined)
    assertIdentifier('membershipsTable', config.membershipsTable)
  return {
    matrix: {
      roles,
      roleRanks: ranks,
      ownerRole: config.ownerRole as string | undefined,
      rolesByPermission,
    },
    ownerDemotedTo,
  }
}

/** Assigned in the class body, where the private attachment is in reach. */
let releaseAttachedService: (
  access: AccessControl<any, any>,
  service: MembershipService<any>
) => void

/**
 * Detaches the database when `service` is still the attached one, so the same config object can
 * be attached again. The provider calls it on shutdown; it is not part of the public API.
 *
 * @internal
 */
export function releaseAttachment(
  access: AccessControl<any, any>,
  service: MembershipService<any>
): void {
  releaseAttachedService(access, service)
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const nested of Object.values(value)) deepFreeze(nested)
  return value
}

/**
 * The validated configuration with the pure rules. A config file exports the instance returned
 * by `defineAccessControl`; the provider resolves the same instance from the container.
 *
 * @example
 * ```ts
 * import { AccessControl } from '@kevinjohn/adonisjs-access-control'
 *
 * const access = new AccessControl({
 *   roles: ['viewer', 'admin'],
 *   users: { table: 'users', keyType: 'integer' },
 *   scope: { table: 'teams', keyType: 'integer' },
 *   permissions: {
 *     members: { list: 'viewer', manage: 'admin' },
 *     invitations: { manage: 'admin' },
 *   },
 * })
 * ```
 */
export class AccessControl<
  const R extends RoleInput = RoleInput,
  const P extends PermissionMap<string> = PermissionMap<RoleNameOf<R>>,
> {
  /** The `roleRanks` objects of resolved configurations, so a spread of `config` is recognised. */
  static readonly #resolvedRoleRanks = new WeakSet<object>()
  /** The validated, frozen configuration. */
  readonly config: ResolvedAccessControlConfig<R, P>
  /** Roles, lowest rank first; a tiered map is listed by tier, in declaration order within one. */
  readonly roles: RoleListOf<R>
  /** Each role's rank: the tuple index, or the tier from the map. */
  readonly roleRanks: Readonly<Record<RoleNameOf<R>, number>>
  /** The owner role, when owner rules are enabled. */
  readonly ownerRole: RoleNameOf<R> | undefined
  /** The role a previous owner takes in `transferOwnership`, when owner rules are enabled. */
  readonly ownerDemotedTo: RoleNameOf<R> | undefined
  /** Every permission key, in declaration order. */
  readonly permissionKeys: readonly PermissionKeyOf<P>[]
  readonly #matrix: RoleMatrix
  #attachment: Attachment<RoleNameOf<R>> = { kind: 'unattached' }

  static {
    releaseAttachedService = (access, service) => {
      if (access.#attachment.kind === 'attached' && access.#attachment.service === service)
        access.#attachment = { kind: 'unattached' }
    }
  }

  constructor(config: AccessControlConfig<R, P>) {
    const { matrix, ownerDemotedTo } = requireRoleMatrix(config, AccessControl.#resolvedRoleRanks)
    this.#matrix = matrix
    // Without a prototype, so a stored role such as `constructor` reads as no rank.
    const roleRanks = Object.assign(Object.create(null), Object.fromEntries(matrix.roleRanks))
    AccessControl.#resolvedRoleRanks.add(roleRanks)
    // Freeze copies, so the caller's own objects stay writable.
    this.config = deepFreeze({
      ...config,
      roles: matrix.roles,
      roleRanks,
      ownerDemotedTo,
      users: { ...config.users },
      scope: { ...config.scope },
      permissions: Object.fromEntries(
        Object.entries(config.permissions).map(([resource, operations]) => [
          resource,
          Object.fromEntries(
            Object.entries(operations).map(([operation, grant]) => [
              operation,
              Array.isArray(grant) ? [...grant] : grant,
            ])
          ),
        ])
      ),
      membershipsTable: config.membershipsTable ?? 'memberships',
    }) as unknown as ResolvedAccessControlConfig<R, P>
    this.roles = this.config.roles
    this.roleRanks = this.config.roleRanks
    this.ownerRole = this.config.ownerRole
    this.ownerDemotedTo = this.config.ownerDemotedTo
    this.permissionKeys = Object.freeze([
      ...this.#matrix.rolesByPermission.keys(),
    ] as PermissionKeyOf<P>[])
    Object.freeze(this)
  }

  /**
   * Binds the database and transaction runner once. The provider calls this at boot and releases
   * the database when the application shuts down.
   *
   * @throws {RuntimeException} When the database is already attached.
   *
   * @example
   * ```ts
   * import {
   *   readTimestamp,
   *   sqlTimestamp,
   *   TransactionManager,
   * } from '@kevinjohn/adonisjs-account-kit/transaction'
   * import { DateTime } from 'luxon'
   *
   * const transactions = new TransactionManager(db)
   * access.attach(db, {
   *   transaction: (_db, callback) => transactions.run(callback),
   *   lockRow: transactions.lockRow.bind(transactions),
   *   sqlTimestamp: (client, at = DateTime.utc()) => sqlTimestamp(client, at),
   *   readTimestamp,
   * })
   * ```
   */
  attach(db: Database, runner: TransactionRunner): this {
    if (this.#attachment.kind === 'attached')
      throw new RuntimeException('access-control: a database is already attached')
    this.#attachment = { kind: 'attached', service: new MembershipService(this, db, runner) }
    return this
  }

  /**
   * The membership service (specification section 5); available once a database is attached.
   *
   * @example
   * ```ts
   * const memberships = access.memberships
   * ```
   */
  get memberships(): MembershipService<RoleNameOf<R>> {
    if (this.#attachment.kind === 'unattached')
      throw new RuntimeException(
        'access-control: no database is attached; register the provider or call attach(db, runner) first'
      )
    return this.#attachment.service
  }

  /**
   * Builds a Bouncer ability map with one entry per permission key (section 8). `resolve` is read on every check, so
   * pass a closure over the request, for example `() => ctx.membership`. `ctx.membership` is the
   * scope middleware's snapshot from the start of the request. After a write that can change the
   * signed-in user's own membership, read it again with `memberships.findActive` and assign that
   * to `ctx.membership` before checking abilities; a write's return value may be another member's.
   *
   * @example
   * ```ts
   * const abilities = access.abilities(() => ctx.membership)
   * ```
   */
  abilities(resolve: MembershipResolver): AbilityMap<P> {
    return createAbilities<P>(this, resolve)
  }

  /**
   * The client membership summary for an active membership with a configured role.
   *
   * @example
   * ```ts
   * const summary = access.buildClientMembership(ctx.membership)
   * ```
   */
  buildClientMembership(
    membership: Membership | null | undefined
  ): ClientMembershipSummary<RoleNameOf<R>, PermissionKeyOf<P>> | null {
    return buildClientMembershipSummary(this, membership) as ClientMembershipSummary<
      RoleNameOf<R>,
      PermissionKeyOf<P>
    > | null
  }

  /**
   * The rank of the role: its index in a roles tuple or its tier in a roles map; -1 when unknown.
   *
   * @example
   * ```ts
   * const adminRank = access.rank('admin')
   * ```
   */
  rank(role: string): number {
    return rules.rank(this.#matrix, role)
  }

  /**
   * Whether the role satisfies the permission key.
   *
   * @example
   * ```ts
   * const canInvite = access.can('admin', 'invitations:manage')
   * ```
   */
  can(role: string, key: string): boolean {
    return rules.can(this.#matrix, role, key)
  }

  /**
   * Lists the permission keys the role satisfies, in declaration order.
   *
   * @example
   * ```ts
   * const permissions = access.permissionsFor('viewer')
   * ```
   */
  permissionsFor(role: string): PermissionKeyOf<P>[] {
    return rules.listPermissionsForRole(this.#matrix, role) as PermissionKeyOf<P>[]
  }

  /**
   * Lists the roles the actor may assign (specification section 3).
   *
   * @example
   * ```ts
   * const roles = access.assignableRoles('admin')
   * ```
   */
  assignableRoles(actorRole: string): RoleNameOf<R>[] {
    return rules.listAssignableRoles(this.#matrix, actorRole) as RoleNameOf<R>[]
  }

  /**
   * Management decision (3.1).
   *
   * @example
   * ```ts
   * const decision = access.decideManagement({
   *   actorRole: 'admin',
   *   targetRole: 'viewer',
   *   isSelf: false,
   * })
   * ```
   */
  decideManagement(input: { actorRole: string; targetRole: string; isSelf: boolean }): RuleResult {
    return rules.decideManagement(this.#matrix, input)
  }

  /**
   * Alias of `decideManagement`, returning the full decision record. Inspect `allowed`.
   *
   * @deprecated Use `decideManagement`, which returns the same record. The `can` name reads as a
   * boolean, but a denial is a truthy record.
   *
   * @example
   * ```ts
   * const { allowed } = access.canManage({
   *   actorRole: 'admin',
   *   targetRole: 'viewer',
   *   isSelf: false,
   * })
   * ```
   */
  canManage(input: { actorRole: string; targetRole: string; isSelf: boolean }): RuleResult {
    return this.decideManagement(input)
  }

  /**
   * Assignment decision (3.2).
   *
   * @example
   * ```ts
   * const decision = access.decideAssignment({
   *   actorRole: 'admin',
   *   targetRole: 'viewer',
   *   nextRole: 'admin',
   *   isSelf: false,
   * })
   * ```
   */
  decideAssignment(input: {
    actorRole: string
    targetRole: string
    nextRole: string
    isSelf: boolean
  }): RuleResult {
    return rules.decideAssignment(this.#matrix, input)
  }

  /**
   * Alias of `decideAssignment`, returning the full decision record. Inspect `allowed`.
   *
   * @deprecated Use `decideAssignment`, which returns the same record. The `can` name reads as a
   * boolean, but a denial is a truthy record.
   *
   * @example
   * ```ts
   * const { allowed } = access.canAssign({
   *   actorRole: 'admin',
   *   targetRole: 'viewer',
   *   nextRole: 'admin',
   *   isSelf: false,
   * })
   * ```
   */
  canAssign(input: {
    actorRole: string
    targetRole: string
    nextRole: string
    isSelf: boolean
  }): RuleResult {
    return this.decideAssignment(input)
  }

  /**
   * Identity predicate (3.4).
   *
   * @example
   * ```ts
   * const allowed = access.canAdministerIdentity(
   *   new Map([[12, 'admin']]),
   *   new Map([[12, 'viewer']]),
   *   false
   * )
   * ```
   */
  canAdministerIdentity(
    actorRoles: ReadonlyMap<ScopeKey, string>,
    targetRoles: ReadonlyMap<ScopeKey, string>,
    isSelf: boolean
  ): boolean {
    return rules.canAdministerIdentity(this.#matrix, actorRoles, targetRoles, isSelf)
  }
}

/**
 * Validates the configuration (2.3) and returns the frozen `AccessControl` instance. The `const`
 * type parameters keep the role and permission literals for `RoleOf` and `PermissionKeyOf`.
 *
 * @example
 * ```ts
 * import { defineAccessControl } from '@kevinjohn/adonisjs-access-control'
 *
 * export default defineAccessControl({
 *   roles: ['viewer', 'admin'],
 *   users: { table: 'users', keyType: 'integer' },
 *   scope: { table: 'teams', keyType: 'integer' },
 *   permissions: {
 *     members: { list: 'viewer', manage: 'admin' },
 *     invitations: { manage: 'admin' },
 *   },
 * })
 * ```
 */
export function defineAccessControl<
  const R extends RoleInput,
  const P extends PermissionMap<RoleNameOf<R>>,
>(config: AccessControlConfig<R, P>): AccessControl<R, P> {
  return new AccessControl(config)
}

/**
 * Alias of `defineAccessControl` for an application config file.
 *
 * @example
 * ```ts
 * import { defineConfig } from '@kevinjohn/adonisjs-access-control'
 *
 * export default defineConfig({
 *   roles: ['viewer', 'admin'],
 *   users: { table: 'users', keyType: 'integer' },
 *   scope: { table: 'teams', keyType: 'integer' },
 *   permissions: {
 *     members: { list: 'viewer', manage: 'admin' },
 *     invitations: { manage: 'admin' },
 *   },
 * })
 * ```
 */
export const defineConfig = defineAccessControl
