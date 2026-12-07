// The client membership summary (specification section 10).
import type { AccessControl } from './define.ts'
import { classifyMembership } from './membership_state.ts'
import type { ClientMembershipSummary, Membership } from './types.ts'

/** The role and its permissions for an active membership with a configured role. */
export function buildClientMembershipSummary(
  access: Pick<AccessControl<any, any>, 'assignableRoles' | 'permissionsFor' | 'roles'>,
  membership: Membership | null | undefined
): ClientMembershipSummary | null {
  const state = classifyMembership(access.roles as readonly string[], membership)
  if (state.kind !== 'active') return null
  const { scopeId, role } = state.membership
  return {
    scopeId: String(scopeId),
    role,
    permissions: access.permissionsFor(role),
    assignableRoles: access.assignableRoles(role),
  }
}
