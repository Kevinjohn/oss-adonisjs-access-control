# Adopting the package over an existing memberships table

An application that already stores team memberships keeps its table and moves the rows into the
package's table once; the package never reads the old table. The steps run in one deployment.

## 1. Configure a separate table

Run `configure` with a table name the application does not use, and the key types of your users
and scope tables:

```sh
node ace configure @kevinjohn/adonisjs-access-control --scope-table=teams --memberships-table=team_memberships
```

Map your role names onto `roles` in `config/access_control.ts`, lowest first. A role the old
table uses that is missing from `roles` makes its members unknown after the switch; add it or
map it in the copy below.

## 2. Copy the rows

Write an application migration that runs after the published
`*_access_control_create_memberships.ts` one. It reads the old table and inserts one row per
member, mapping the old team column to `scope_id`, the old user column to `user_id`, the old role
name to a name in `roles`, and the old state to `active` or `suspended`:

<!-- source: ../../examples/adopting/copy_memberships.ts#copy_memberships -->

```ts
import { BaseSchema } from '@adonisjs/lucid/schema'
import type { Database } from '@adonisjs/lucid/database'
import type { QueryClientContract } from '@adonisjs/lucid/types/database'
import { sqlTimestamp } from '@kevinjohn/adonisjs-account-kit/transaction'
import { DateTime } from 'luxon'

export async function copyMemberships(
  db: Database | QueryClientContract,
  source: string,
  destination: string
) {
  const now = sqlTimestamp(db, DateTime.utc())
  const old = await db.from(source).select('team_id', 'user_id', 'role', 'disabled')
  for (const row of old) {
    await db.table(destination).insert({
      scope_id: row.team_id,
      user_id: row.user_id,
      role: row.role === 'manager' ? 'admin' : row.role,
      status: row.disabled ? 'suspended' : 'active',
      created_at: now,
      updated_at: now,
    })
  }
}

export default class extends BaseSchema {
  async up() {
    this.defer((db) => copyMemberships(db, 'memberships', 'team_memberships'))
  }

  async down() {
    this.defer(async (db) => {
      await db.from('team_memberships').delete()
    })
  }
}
```

The example's `down()` deletes every row in the destination table. Roll it back only before the
application starts writing new memberships there, or after backing up and reconciling those
changes into a retained store. Rolling back the preceding table-creation migration drops the
destination table as well. Once traffic has switched, plan a separate application-owned recovery
procedure for membership changes made after the copy.

The `sqlTimestamp` call uses the same database-specific representation as membership writes and
cursor comparisons. If earlier imports already stored numeric SQLite millisecond timestamps, plan
an application-owned migration before switching: back up the rows, identify their stored
representation, convert those rows to the package representation, and verify paging across the
converted and newly copied rows. A blind conversion can corrupt rows that already use the correct
representation. The doctor reports such rows under `timestamp_format` and exits 1 until they are
converted, so a CI step that passed before this check can fail after the upgrade.

Keep one row per `(scope_id, user_id)`; the unique key refuses duplicates. With `ownerRole` set,
give every scope exactly one active owner in the same migration; the rules refuse a second one
later and the doctor reports scopes without one.

## 3. Verify and switch

```sh
node ace migration:run
node ace access-control:doctor
```

Doctor checks that the membership table has an unconditional unique key on the
`scope_id` / `user_id` pair and separate foreign keys to the configured parent tables'
`id` columns. These findings apply to the whole table, including when using `--scope`:

| Finding                         | What to verify in the application migration                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `memberships_unique_scope_user` | Both columns belong to the same unique key. A wider or partial key does not enforce the pair.              |
| `memberships_scope_foreign_key` | `scope_id` references the configured scope table's `id` with `RESTRICT` or `NO ACTION` on parent deletion. |
| `memberships_user_foreign_key`  | `user_id` references the configured user table's `id` with the same deletion behaviour.                    |

A clean doctor run means every copied row has a known role and status, readable `created_at` and
`updated_at` timestamps, valid scope and user keys, a scope and a user, and one active owner per
scope; on SQLite, every `created_at` can be ordered by member paging. Pending Account Kit
invitations carry a known role and name an existing scope. A release that adds doctor checks can
turn a run that exited 0 into exit 1 on rows an earlier release accepted, so read the changelog's
doctor entries before upgrading a CI job that runs it. Since 0.3.0 every read
refuses a row with a null timestamp, so an app-owned table whose timestamp columns are nullable
(the AdonisJS default for `table.timestamp`) needs them backfilled; the `invalid_timestamp` check
lists those rows. Then route the scoped requests through the `scope` middleware and the
generated abilities as the [Bouncer guide](bouncer.md) shows, and stop writing to the old table:
every change goes through the membership service from now on, so `onMembershipChanged` sees it.
Drop the old table in a later release once nothing reads it.

## Replacing a home-grown access layer

An application that enforced roles in its own code before adopting the package gains most by
deleting that code, not by wrapping it.

Delete:

- Local action vocabularies and the tables that translate them to roles. Permission keys replace
  them.
- Policies that re-check a role the generated abilities already check.
- Local self, owner and rank checks that duplicate the [package rules](rules.md). Keep any
  stricter application policies, such as rejecting an unchanged self role or status submission.
- Extra permission payloads for the client. Use the [client membership summary](client.md) or
  [one shared declaration](../recipes/index.md#share-one-permission-declaration-with-the-browser).

Keep in the application:

- Audit rows, revision counters and idempotency receipts, written through the same `trx`.
- Product rules stricter than the package, each a line beside the package call
  ([recipe](../recipes/index.md#a-product-rule-stricter-than-the-package)).
- The mapping from package errors to the application's API
  ([recipe](../recipes/index.md#map-package-errors-to-your-api)).

An application with no released database can skip the copy above and start from a fresh
baseline. Create the package's table in the baseline migration with exactly the shape of the
published `*_access_control_create_memberships.ts`: the same columns, types, foreign keys, unique
key and indexes, then delete the published file. Run `node ace access-control:doctor` against the
fresh database; it checks the table and its columns, not types or indexes, so copy the published
body rather than retyping it. A later `configure` run publishes any released migration whose file
name is missing, so delete that file again after re-running it.

[Capacity Lens](https://github.com/Kevinjohn/capacitylens) moved from its own access layer to the
package this way. Its first attempt spread over four pull requests that added 3,409 lines and
removed 2,162; they were closed. A second plan that said what not to carry over produced one change of +1,092/−3,671
([#1787](https://github.com/Kevinjohn/capacitylens/pull/1787)).
