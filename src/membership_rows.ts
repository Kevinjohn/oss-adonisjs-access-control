// Reads stored membership rows the way every package read does, for the service and the doctor.
import type { DateTime } from 'luxon'
import { E_ACCESS_CONTROL_INVALID_CONFIG } from './errors.ts'
import { requireValidKey } from './keys.ts'
import { isMembershipStatus } from './membership_state.ts'
import type { KeyType, Membership, ScopeKey, UserKey } from './types.ts'

/** A memberships table row as the database returns it. */
export interface MembershipRow {
  id: number
  scope_id: unknown
  user_id: unknown
  role: unknown
  status: unknown
  created_at: unknown
  updated_at: unknown
}

/** What reading a row depends on: the configured key types and the runner's timestamp reader. */
export interface MembershipRowReader {
  scopeKeyType: KeyType
  userKeyType: KeyType
  readTimestamp(value: unknown): DateTime | null
}

/**
 * The row's scope and user keys, normalised per the configured key types.
 *
 * @throws {E_ACCESS_CONTROL_INVALID_INPUT} When a stored key is not a valid key of its type.
 */
export function readMembershipKeys(
  reader: MembershipRowReader,
  row: Pick<MembershipRow, 'scope_id' | 'user_id'>
): { scopeId: ScopeKey; userId: UserKey } {
  return {
    scopeId: requireValidKey(reader.scopeKeyType, row.scope_id, 'scopeId'),
    userId: requireValidKey(reader.userKeyType, row.user_id, 'userId'),
  }
}

/**
 * A stored `created_at` or `updated_at` value as a valid `DateTime`.
 *
 * @throws {E_ACCESS_CONTROL_INVALID_CONFIG} When the value is null or cannot be read as a date.
 */
export function readMembershipTimestamp(
  reader: MembershipRowReader,
  value: unknown,
  column: 'created_at' | 'updated_at'
): DateTime {
  try {
    const timestamp = reader.readTimestamp(value)
    if (timestamp?.isValid) return timestamp
  } catch (cause) {
    throw new E_ACCESS_CONTROL_INVALID_CONFIG(
      `access-control: stored membership has an invalid ${column} timestamp`,
      { cause }
    )
  }
  throw new E_ACCESS_CONTROL_INVALID_CONFIG(
    `access-control: stored membership has an invalid ${column} timestamp`
  )
}

/**
 * A stored row as a `Membership`. Any stored role string stays readable, so a renamed role can
 * still be found and migrated.
 *
 * @throws {E_ACCESS_CONTROL_INVALID_CONFIG} When the role, status or a timestamp is unreadable.
 * @throws {E_ACCESS_CONTROL_INVALID_INPUT} When a stored key is not a valid key of its type.
 */
export function readMembershipRow(reader: MembershipRowReader, row: MembershipRow): Membership {
  if (typeof row.role !== 'string')
    throw new E_ACCESS_CONTROL_INVALID_CONFIG(
      'access-control: stored membership has an invalid role'
    )
  if (!isMembershipStatus(row.status))
    throw new E_ACCESS_CONTROL_INVALID_CONFIG(
      'access-control: stored membership has an unsupported status'
    )
  return {
    ...readMembershipKeys(reader, row),
    role: row.role,
    status: row.status,
    createdAt: readMembershipTimestamp(reader, row.created_at, 'created_at'),
    updatedAt: readMembershipTimestamp(reader, row.updated_at, 'updated_at'),
  }
}
