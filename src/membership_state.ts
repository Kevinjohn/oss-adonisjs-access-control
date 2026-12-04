import type { Membership, MembershipStatus } from './types.ts'

type MembershipState<Role extends string> =
  | { kind: 'missing' }
  | { kind: 'inactive' }
  | { kind: 'historical' }
  | { kind: 'active'; membership: Membership & { role: Role; status: 'active' } }

/**
 * Every membership status, for the guard, the doctor and messages. Tests tie it to the public
 * `MembershipStatus` type and to the memberships migration's CHECK list.
 */
export const membershipStatuses = [
  'active',
  'suspended',
] as const satisfies readonly MembershipStatus[]

export function isMembershipStatus(value: unknown): value is MembershipStatus {
  return (membershipStatuses as readonly unknown[]).includes(value)
}

/** Classifies a membership for permission checks. Historical rows remain available to raw reads. */
export function classifyMembership<Role extends string>(
  roles: readonly Role[],
  membership: Membership | null | undefined
): MembershipState<Role> {
  if (!membership) return { kind: 'missing' }
  if (membership.status !== 'active') return { kind: 'inactive' }
  const role = roles.find((configured) => membership.role === configured)
  if (role === undefined) return { kind: 'historical' }
  return { kind: 'active', membership: { ...membership, role, status: 'active' } }
}

export function holdsOwnership(ownerRole: string | undefined, membership: Membership): boolean {
  return ownerRole !== undefined && membership.role === ownerRole
}
