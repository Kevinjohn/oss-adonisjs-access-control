// Account Kit's pending invitations, as the pinned kit stores them in `account_invitations`.
import type { ScopeKey, Trx } from './types.ts'

/** The kit's invitations table, created by its `create_account_invitations` migration. */
export const kitInvitationsTable = 'account_invitations'

/**
 * The kit's `scope` column value for invitations to `scopeId`. The kit stores the scope text as
 * the inviter gave it, and `''` for an unscoped invitation.
 */
export function encodeInvitationScope(scopeId: ScopeKey): string {
  return String(scopeId)
}

/**
 * Deletes the pending invitations to one scope through `trx`. Does nothing when the kit's
 * invitations table, or its `scope` column, is not installed: then no scoped invitation exists.
 */
export async function deleteScopeInvitations(trx: Trx, scopeId: ScopeKey): Promise<void> {
  if (!(await trx.schema.hasTable(kitInvitationsTable))) return
  if (!(await trx.schema.hasColumn(kitInvitationsTable, 'scope'))) return
  const scope = encodeInvitationScope(scopeId)
  // Find the ids without locking, then delete by primary key. No index leads with `scope`, so on
  // MySQL a delete by scope would lock the rows of every other scope it scans.
  const rows: Array<{ id: number; scope: string }> = await trx
    .from(kitInvitationsTable)
    .where('scope', scope)
    .select('id', 'scope')
  // The column's collation can match another scope's spelling, such as `Acme` for `acme`; keep
  // only this scope's exact text.
  const ids = rows.filter((row) => row.scope === scope).map((row) => row.id)
  if (ids.length === 0) return
  await trx.from(kitInvitationsTable).whereIn('id', ids).where('scope', scope).delete()
}
