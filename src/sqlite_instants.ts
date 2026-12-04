// Orders SQLite `created_at` text by instant, whatever spelling its writer chose.
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import type { DateTime } from 'luxon'

/** Whether the client runs on one of Lucid's SQLite drivers. */
export function isSqlite(client: QueryClientContract): boolean {
  const name = client.dialect.name
  return name === 'sqlite3' || name === 'better-sqlite3' || name === 'libsql'
}

/**
 * `created_at` spelled as ISO 8601 UTC with milliseconds. SQLite compares the stored text byte by
 * byte, and writers differ: Lucid writes `yyyy-MM-dd HH:mm:ss`, Account Kit's `sqlTimestamp`
 * writes ISO with `T`. Ordering and comparing this expression follows the instant. It is null
 * for a value SQLite cannot read as a date.
 */
export const sqliteCreatedAtInstant = "strftime('%Y-%m-%dT%H:%M:%fZ', created_at)"

/** A timestamp spelled as `sqliteCreatedAtInstant` spells a stored one, for comparing with it. */
export function toSqliteInstant(at: DateTime): string {
  return at.toUTC().toFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'")
}
