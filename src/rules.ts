// Pure rules (specification section 3). No AdonisJS imports; exposed on the AccessControl instance.
import type { RuleResult, ScopeKey } from './types.ts'

/** The roles, their ranks, the owner role and the roles per permission key, as validated by `define.ts`. */
export interface RoleMatrix {
  /** Lowest rank first. */
  roles: readonly string[]
  /** Each role's rank: the tuple index or the configured tier. Peers share a rank. */
  roleRanks: ReadonlyMap<string, number>
  ownerRole: string | undefined
  /** Permission key (`resource:action`) to the exact set of roles allowed, in declaration order. */
  rolesByPermission: ReadonlyMap<string, ReadonlySet<string>>
}

const deny = (
  code: 'UNKNOWN_ROLE' | 'SELF_MANAGEMENT' | 'FORBIDDEN' | 'OWNER_PROTECTED' | 'RANK_TOO_LOW'
): RuleResult => ({
  allowed: false,
  code: `E_ACCESS_CONTROL_${code}`,
})

/** The rank of the role (tuple index or tier), -1 when unknown. */
export function rank(matrix: RoleMatrix, role: string): number {
  return matrix.roleRanks.get(role) ?? -1
}

/** Whether the key is known and the role is one of the roles it grants. */
export function can(matrix: RoleMatrix, role: string, key: string): boolean {
  return matrix.rolesByPermission.get(key)?.has(role) ?? false
}

/** Every key the role satisfies, in declaration order. */
export function listPermissionsForRole(matrix: RoleMatrix, role: string): string[] {
  return [...matrix.rolesByPermission.keys()].filter((key) => can(matrix, role, key))
}

/** Roles the actor may assign: none without `members:manage`; else up to its rank, never the owner. */
export function listAssignableRoles(matrix: RoleMatrix, actorRole: string): string[] {
  if (!can(matrix, actorRole, 'members:manage')) return []
  const actorRank = rank(matrix, actorRole)
  return matrix.roles.filter((role) => rank(matrix, role) <= actorRank && role !== matrix.ownerRole)
}

/** Management truth table (3.1): first matching row wins. */
export function decideManagement(
  matrix: RoleMatrix,
  input: { actorRole: string; targetRole: string; isSelf: boolean }
): RuleResult {
  const actorRank = rank(matrix, input.actorRole)
  const targetRank = rank(matrix, input.targetRole)
  if (actorRank < 0 || targetRank < 0) return deny('UNKNOWN_ROLE')
  if (input.isSelf) return deny('SELF_MANAGEMENT')
  if (!can(matrix, input.actorRole, 'members:manage')) return deny('FORBIDDEN')
  if (matrix.ownerRole !== undefined && input.targetRole === matrix.ownerRole)
    return deny('OWNER_PROTECTED')
  if (targetRank > actorRank) return deny('RANK_TOO_LOW')
  return { allowed: true }
}

/** An active owner with manage permission can migrate, suspend or remove a historical role. */
export function decideHistoricalRoleManagement(
  ownerRole: string | undefined,
  actorRole: string
): RuleResult {
  return ownerRole === actorRole ? { allowed: true } : deny('UNKNOWN_ROLE')
}

/** Assignment (3.2): `decideManagement` first, then the next role's own rows. */
export function decideAssignment(
  matrix: RoleMatrix,
  input: { actorRole: string; targetRole: string; nextRole: string; isSelf: boolean }
): RuleResult {
  const manage = decideManagement(matrix, input)
  if (!manage.allowed) return manage
  const nextRank = rank(matrix, input.nextRole)
  if (nextRank < 0) return deny('UNKNOWN_ROLE')
  if (matrix.ownerRole !== undefined && input.nextRole === matrix.ownerRole)
    return deny('OWNER_PROTECTED')
  if (nextRank > rank(matrix, input.actorRole)) return deny('RANK_TOO_LOW')
  return { allowed: true }
}

/**
 * Identity predicate (3.4): the actor must be able to manage the target in every scope the target
 * belongs to. `actorRoles` holds the actor's active memberships; `targetRoles` all of the target's.
 */
export function canAdministerIdentity(
  matrix: RoleMatrix,
  actorRoles: ReadonlyMap<ScopeKey, string>,
  targetRoles: ReadonlyMap<ScopeKey, string>,
  isSelf: boolean
): boolean {
  if (isSelf) return true
  if (targetRoles.size === 0) return false
  for (const [scope, targetRole] of targetRoles) {
    const actorRole = actorRoles.get(scope)
    if (actorRole === undefined) return false
    if (!decideManagement(matrix, { actorRole, targetRole, isSelf: false }).allowed) return false
  }
  return true
}
