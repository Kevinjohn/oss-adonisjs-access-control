// The lock process (specification 4.2): user rows ascending, then scope rows ascending.
import {
  E_ACCESS_CONTROL_FORBIDDEN,
  E_ACCESS_CONTROL_NOT_A_MEMBER,
  E_ACCESS_CONTROL_SCOPE_NOT_FOUND,
} from './errors.ts'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { ScopeKey, TransactionRunner, Trx, UserKey } from './types.ts'

/**
 * A read made while the package holds its locks. On MySQL it becomes a shared locking read, which
 * InnoDB answers from the latest committed rows even in a repeatable-read transaction the
 * application started. Other dialects read as given.
 */
export function currentRead<Query extends { forShare(): Query }>(
  client: QueryClientContract,
  query: Query
): Query {
  return client.dialect.name === 'mysql' ? query.forShare() : query
}

/** Unique keys in code-unit order of `String(key)`, so integer keys sort as strings. */
export function sortUniqueKeys<K extends ScopeKey | UserKey>(keys: Iterable<K>): K[] {
  const keysByText = new Map<string, K>()
  for (const key of keys) keysByText.set(String(key), key)
  return [...keysByText.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, key]) => key)
}

/** Whether two key lists hold the same set of keys, compared element by element. */
export function haveSameKeys<K extends ScopeKey | UserKey>(
  a: Iterable<K>,
  b: Iterable<K>
): boolean {
  const left = sortUniqueKeys(a).map(String)
  const right = sortUniqueKeys(b).map(String)
  return left.length === right.length && left.every((key, index) => key === right[index])
}

/** Locks the given user rows, ascending. A missing user row locks nothing. */
export async function lockUsers(
  runner: TransactionRunner,
  trx: Trx,
  { usersTable, userIds }: { usersTable: string; userIds: Iterable<UserKey> }
): Promise<void> {
  for (const userId of sortUniqueKeys(userIds)) await runner.lockRow(trx, usersTable, userId)
}

const missingScopeErrors = {
  trusted: E_ACCESS_CONTROL_SCOPE_NOT_FOUND,
  actor: E_ACCESS_CONTROL_FORBIDDEN,
  leave: E_ACCESS_CONTROL_NOT_A_MEMBER,
}

export type ScopeAccess = keyof typeof missingScopeErrors

/** Locks one scope row and proves it exists, applying the caller's disclosure rule. */
export async function lockScope(
  runner: TransactionRunner,
  trx: Trx,
  { scopeTable, scopeId, access }: { scopeTable: string; scopeId: ScopeKey; access: ScopeAccess }
): Promise<void> {
  await runner.lockRow(trx, scopeTable, scopeId)
  const row = await currentRead(trx, trx.from(scopeTable).select('id').where('id', scopeId)).first()
  if (row === undefined || row === null) throw new missingScopeErrors[access]()
}

/** Locks several scope rows, ascending. */
export async function lockScopes(
  runner: TransactionRunner,
  trx: Trx,
  { scopeTable, scopeIds }: { scopeTable: string; scopeIds: Iterable<ScopeKey> }
): Promise<void> {
  for (const scopeId of sortUniqueKeys(scopeIds))
    await lockScope(runner, trx, { scopeTable, scopeId, access: 'trusted' })
}
