// The users table Account Kit's migrations reference, read from its password reset tokens.
import { RuntimeException } from '@adonisjs/core/exceptions'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'

/** The kit's `create_password_reset_tokens` migration references its users table from here. */
const kitTokensTable = 'password_reset_tokens'
const kitUserColumn = 'tokenable_id'

/**
 * The tables other than `usersTable` that Account Kit's `password_reset_tokens.tokenable_id`
 * references. Empty when the kit's table, or its reference, is not installed.
 *
 * @throws {RuntimeException} When the dialect has no reader.
 */
export async function readOtherKitUsersTables(
  client: QueryClientContract,
  usersTable: string
): Promise<string[]> {
  switch (client.dialect.name) {
    case 'sqlite3':
    case 'better-sqlite3': {
      // SQLite compares identifiers case-insensitively.
      const rows = (await client.rawQuery(
        `select fk."table" as parent from pragma_foreign_key_list(?, 'main') as fk
          where lower(fk."from") = lower(?) and lower(fk."table") <> lower(?)`,
        [kitTokensTable, kitUserColumn, usersTable]
      )) as Array<{ parent: string }>
      return rows.map((row) => row.parent)
    }
    case 'postgres': {
      // Compared as relations, so a same-named table in another schema is another table.
      const { rows } = (await client.rawQuery(
        `select c.confrelid::regclass::text as parent
           from pg_constraint as c
           join pg_attribute as a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
          where c.conrelid = to_regclass(quote_ident(?)) and c.contype = 'f'
            and cardinality(c.conkey) = 1 and a.attname = ?
            and c.confrelid is distinct from to_regclass(quote_ident(?))`,
        [kitTokensTable, kitUserColumn, usersTable]
      )) as { rows: Array<{ parent: string }> }
      return rows.map((row) => row.parent)
    }
    case 'mysql': {
      const [rows] = (await client.rawQuery(
        `select concat(referenced_table_schema, '.', referenced_table_name) as parent
           from information_schema.key_column_usage
          where table_schema = database() and binary table_name = ? and binary column_name = ?
            and referenced_table_name is not null
            and not (referenced_table_schema = database() and binary referenced_table_name = ?)`,
        [kitTokensTable, kitUserColumn, usersTable]
      )) as [Array<{ parent: string }>, unknown]
      return rows.map((row) => row.parent)
    }
    default:
      throw new RuntimeException(
        `access-control: cannot inspect Account Kit's users table on ${client.dialect.name}`
      )
  }
}
