# Troubleshooting

Symptoms, their causes and the fix, grouped by where they show up. Package errors carry a stable
`E_ACCESS_CONTROL_*` code; the [error reference](../reference/errors.md) lists each one with its
status and message. For setup, see [getting started](getting-started.md) and the
[setup guide](setup.md).

## Setup and boot

| Symptom                                                                                                        | Cause                                                                                                                                                                                                                                                     | Fix                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `configure` stops with `--scope-table=<table> is required`.                                                    | An unattended run (stdin or stdout is not a terminal) has no flag. An interactive run asks `Which table holds the scope rows?` instead of stopping.                                                                                                       | Pass the table your scope rows live in, for example `--scope-table=teams`.                                                                                                                                          |
| `configure` stops with `migration history cannot be ordered safely: <cause>`.                                  | The migrations already in the destination cannot run in the order the released migrations need: one is published twice, one exists without the migration it depends on, or an existing file sorts after a file `configure` would add. Nothing is written. | Do not rename applied migrations. Repair the order by hand, or pass `--migration-directory=<directory>` to publish into a directory where the new migrations sort after every existing one, then rerun `configure`. |
| `configure` stops with `the migration path <path> is not a directory`.                                         | `--migration-directory`, or the application's migrations path when the flag is absent, names a file.                                                                                                                                                      | Pass `--migration-directory=<directory>` relative to the application root.                                                                                                                                          |
| `configure` stops with `move <path> out of the migration destination and rerun configure`.                     | Something that Lucid does not read as a migration, such as a directory, already sits at the path the new migration would be written to.                                                                                                                   | Move that entry out of the destination and rerun `configure`.                                                                                                                                                       |
| `configure` stops with `config/account_kit.ts is missing`.                                                     | Account Kit is not configured yet.                                                                                                                                                                                                                        | Configure Account Kit first, then run `configure` again.                                                                                                                                                            |
| `configure` leaves a file unchanged.                                                                           | The file already exists; `configure` skips it with a message and never rewrites it.                                                                                                                                                                       | Compare the file with the [setup guide](setup.md#what-configure-does) and merge by hand.                                                                                                                            |
| Boot fails with `config/access_control.ts must export the result of defineConfig()`.                           | The config file exports a plain object.                                                                                                                                                                                                                   | Export `defineConfig({ ... })`.                                                                                                                                                                                     |
| `no database is attached; register the provider or call attach(db, runner) first`.                             | `memberships` was used on an instance the provider never attached, often in a script or a unit test.                                                                                                                                                      | Register `@kevinjohn/adonisjs-access-control/access_control_provider` and boot the application before using the service.                                                                                            |
| Importing `services/main` fails with `services/main requires an AdonisJS application` (`E_RUNTIME_EXCEPTION`). | The module was imported where AdonisJS has not created an application, such as a plain Node.js script or a unit test that does not boot one.                                                                                                              | Import `services/main` only inside the application, or build and `attach` an `AccessControl` yourself in the script.                                                                                                |

`defineConfig` (an alias of `defineAccessControl`) validates the declaration when `config/access_control.ts` loads, without
reading the database. An invalid declaration raises AdonisJS's `InvalidArgumentsException` and
names the problem after `access-control: invalid configuration:`. Invalid stored membership rows
raise `E_ACCESS_CONTROL_INVALID_CONFIG` at read time.

| Message names                                                   | Fix                                                                                |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `roles must list at least one role`                             | Give `roles` at least one name.                                                    |
| `roles: role name ... must match` or `roles: duplicate ...`     | Use unique lower-case names of up to 32 characters.                                |
| `resource name ...` or `action name ...`                        | Use names matching `^[a-z][a-zA-Z0-9]*$`.                                          |
| `permission resource:action names ..., not a role`              | Name roles from `roles` in the key's value.                                        |
| `roles.<role> has rank ...`                                     | Give each role in a `roles` map a non-negative integer tier.                       |
| `... which shares its rank with ...`                            | Write `{ only: [...] }` with the roles that hold the key.                          |
| `permission ... is a bare list`                                 | Wrap the list as `{ only: [...] }`, or name the lowest role that holds the key.    |
| `permission ... must be a role name or { only: [...] }`         | Give the key a role name or `{ only: [...] }` with at least one role.              |
| `permission ... lists ... twice`                                | Name each role once in the key's `only` list.                                      |
| `reserved key ... is missing`                                   | Declare `members:list`, `members:manage` and `invitations:manage`.                 |
| `ownerRole needs at least two roles` or `must be the last role` | Put the owner role last and alone on the highest rank, after another role.         |
| `ownerRole ... must hold the reserved key ...`                  | Add the owner role to that key's `{ only: [...] }` list.                           |
| `ownerDemotedTo is required` or `ownerDemotedTo ...`            | Set `ownerDemotedTo` to a non-owner role; it needs `ownerRole`.                    |
| `... is not a plain SQL identifier`                             | Use a plain table name for `users.table`, `scope.table` and `membershipsTable`.    |
| `... must be integer, string or uuid`                           | Set `users.keyType` and `scope.keyType` to match the primary keys of those tables. |

## Stored membership rows

Every read of a membership row checks it, so a row the package cannot read fails each request that
reads it with `E_ACCESS_CONTROL_INVALID_CONFIG` (500), the scope middleware included, rather than
a 403. Account Kit's membership data export fails the same way. The message names the problem
after `access-control:`.

| Message                                                                   | Cause                                                              | Fix                                                                                              |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `stored membership has an invalid role`                                   | The row's `role` is null or not a string.                          | Run the doctor (`unknown_role`) and repair the rows with a data migration.                       |
| `stored membership has an unsupported status`                             | The row's `status` is not `active` or `suspended`.                 | Run the doctor (`unknown_status`) and repair the rows; the package writes only those two values. |
| `stored membership has an invalid created_at timestamp` (or `updated_at`) | The column is null or holds a value that cannot be read as a date. | Run the doctor (`invalid_timestamp`), backfill the values and make both columns non-nullable.    |

## The doctor reports a problem

`node ace access-control:doctor` exits 0 when every check is clean, 1 when a check finds rows and
2 when a check could not run. Exit 2 prints `access-control: the doctor could not run:` and the
reason: an unreachable database, or a `--scope` value that is not a valid key.

| Check                     | Cause                                                                                                                                                                                                                                       | Fix                                                                                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memberships_table`       | The table is missing, or the columns in `sampleIds` are.                                                                                                                                                                                    | Run the published migration, or check `membershipsTable` names the table the migration created.                                                                                  |
| `unknown_role`            | Rows store a role that is not in `roles`, usually after a rename.                                                                                                                                                                           | Rewrite the stored names with a data migration ([changing roles](changing-roles.md#rename-a-role)).                                                                              |
| `unknown_status`          | Rows hold a status other than `active` or `suspended`.                                                                                                                                                                                      | Fix the rows; the package writes only those two values.                                                                                                                          |
| `invalid_timestamp`       | Rows hold a null or unreadable `created_at` or `updated_at`.                                                                                                                                                                                | Backfill the values and make both columns non-nullable; every read of such a row fails.                                                                                          |
| `invalid_key`             | Rows store a `scope_id` or `user_id` that is not a valid key of the configured key type, such as `0` or an empty string. Every read of such a row fails with `E_ACCESS_CONTROL_INVALID_INPUT`.                                              | Delete or rewrite the rows; the package never writes such a key.                                                                                                                 |
| `timestamp_format`        | On SQLite, rows store `created_at` as a number, such as epoch milliseconds from an earlier import, or in a spelling SQLite's date functions do not read. Reads accept them, but member paging cannot order them and can skip those members. | Back up the rows, convert each value to the package representation (`sqlTimestamp`), and check paging across converted and new rows ([adopting an existing table](adopting.md)). |
| `scope_without_owner`     | With `ownerRole` set, a scope with members has no active owner.                                                                                                                                                                             | Repair any `suspended_owner` row in the scope first. Then assign one owner per scope ([turn the owner role on](changing-roles.md#turn-the-owner-role-on-later)).                 |
| `scope_with_many_owners`  | With `ownerRole` set, a scope has more than one active owner.                                                                                                                                                                               | Demote all but one with a data migration; the package never creates a second owner itself.                                                                                       |
| `suspended_owner`         | With `ownerRole` set, an owner row is suspended, or holds another status, after an out-of-band write. Its scope has no active owner, and the API cannot change an owner row.                                                                | Demote the row without reactivating it, then choose the active owner ([repair](#repair-a-suspended-owner-row)).                                                                  |
| `orphan_scope`            | Memberships point at a scope row that is gone.                                                                                                                                                                                              | Delete the rows, and delete scopes through [`removeAllForScope`](../recipes/index.md#delete-a-team) from now on.                                                                 |
| `orphan_user`             | Memberships point at a user row that is gone.                                                                                                                                                                                               | Delete the rows, and wire the [account deletion callback](account-kit.md#account-deletion-and-export).                                                                           |
| `invitation_unknown_role` | Unexpired scoped invitations store a role that is not in `roles`, or the owner role, usually after a rename. Accepting one fails.                                                                                                           | Rewrite `account_invitations.role` with the same data migration as the memberships ([changing roles](changing-roles.md#rename-a-role)).                                          |
| `orphan_invitation`       | Pending invitations name a scope that has no row, or spell it differently from the stored scope key, so deleting the scope does not remove them. Scopes deleted before `removeAllForScope` removed their invitations leave such rows.       | Delete the reported rows by id (`DELETE FROM account_invitations WHERE id IN (...)`) and invite again where the invitation is still wanted, spelled as the stored scope key.     |
| `users_table_mismatch`    | Account Kit was installed for another users table than `users.table` in `config/access_control.ts`. Memberships then point at users the kit does not sign in.                                                                               | Before the memberships migration runs, set `users.table` to the table Account Kit uses. After it, follow [not supported after install](setup.md#not-supported-after-install).    |
| `account_kit_version`     | The installed Account Kit version does not satisfy the peer range this release expects.                                                                                                                                                     | Install a compatible Account Kit release as named in the [setup guide](setup.md), or the Access Control release that matches.                                                    |

On MySQL the role and status checks compare exact bytes, as the package does at runtime, so
`EDITOR` is reported even though MySQL's default collation treats it as `editor`.

### Repair a suspended owner row

Assigning a second owner beside a suspended owner row leaves two owner rows. In one application
migration, for each reported row:

1. Give the row your `ownerDemotedTo` role (`accessControl.ownerDemotedTo`) and keep its status, so
   the user is not reactivated:

   ```sql
   UPDATE memberships SET role = 'admin' WHERE id = 42 AND role = 'owner' AND status <> 'active';
   ```

2. If the scope now has no active owner, promote the one active member you intend to own it:

   ```sql
   UPDATE memberships SET role = 'owner'
    WHERE scope_id = 7 AND user_id = 43 AND status = 'active';
   ```

   When the scope has no active member, no owner can be chosen without a reactivation. Either
   reactivate the original owner row as a deliberate decision instead of step 1
   (`UPDATE memberships SET status = 'active' WHERE id = 42`), or delete the team with
   [`removeAllForScope`](../recipes/index.md#delete-a-team).

3. Run the doctor: `suspended_owner`, `scope_without_owner` and `scope_with_many_owners` must be 0.

## Every scoped request answers 403

The scope middleware answers `E_ACCESS_CONTROL_FORBIDDEN` for each of these and never says which:

- No `ctx.auth.user`: the scope middleware runs before Account Kit's middleware, or the route has
  no authentication. Put `kitAccount` first, as the [Bouncer guide](bouncer.md#the-scope-middleware)
  shows.
- No scope key: the route parameter is not called `scopeId`. Rename it, or pass `resolveScope`.
- The user is not a member, the membership is suspended, or the stored role is no longer in
  `roles`. Check the row with `memberships.find(scopeId, userId)` and run the doctor. A row with
  an unreadable role, status or timestamp answers 500 instead; see
  [stored membership rows](#stored-membership-rows).
- The key is malformed for its key type, for example `abc` for an `integer` scope.

To see which key refusal it is, start the application with `NODE_DEBUG=access-control:scope`. The
middleware then writes one line to stderr for a missing scope key, a malformed scope or user key,
or a stored role outside `roles`. The line names the cause, never the key or the membership.

## A member is refused by a Bouncer ability

A generated ability returns false, and `bouncer.authorize` throws `E_AUTHORIZATION_FAILURE`, when:

- `ctx.membership` is not set: the route skips `middleware.scope()`, or you built the Bouncer
  outside a scoped route. Pass a resolver that returns the membership you read yourself.
- The membership belongs to another user than the Bouncer's subject. Build the Bouncer for the
  user the membership belongs to; under view-as, that is the effective user.
- The membership is suspended or its role is unknown.
- The role ranks below the role the key names, or the key lists roles and this role is not one
  of them, even when it ranks higher. That is the intended answer.

A key that is not declared compiles only when the Bouncer is built from the `services/main`
singleton, which is typed as a bare `AccessControl`; build it from `#config/access_control`.

## `E_ACCESS_CONTROL_INVALID_INPUT` shows up as a 500

With AdonisJS's default exception handler the error renders itself as a 422. An application whose
handler maps package errors to its own response shape, and treats unmapped codes as server faults,
answers 500 instead: that is deliberate when every request input is validated before the package,
because then `INVALID_INPUT` means a programming fault. When it does reach users, find the input
the application passed through unchecked:

- A route parameter longer than the key limit. String keys are 1 to 254 characters; bound the
  parameter with `router.where(...)` so a longer value matches no route
  ([recipe](../recipes/index.md#map-package-errors-to-your-api)).
- An unvalidated role, status or `limit` (1 to 100).
- A paging `cursor` the client altered. It is opaque and cannot be validated in advance; catch
  `INVALID_INPUT` around `listForScope` and answer 400
  ([recipe](../recipes/index.md#map-package-errors-to-your-api)).
- `transferOwnership` to a member who is not active. Check the target first and answer with your
  own refusal.
- A trusted operation called without `trx`: `acceptInvitation`, `grant`, `prepareAccountDeletion`
  and `removeAllForScope` answer `<method> requires a transaction`.
- An invitation whose scope is not spelled the way the package normalises keys (a lower-case UUID,
  a plain integer); acceptance fails.

## Account Kit transaction errors

| Message                                                                              | Cause                                                                                                                                                                               | Fix                                                                                                                           |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `Account kit transactions cannot be nested; use the trx you were given`              | A membership method ran without `trx` inside an Account Kit transaction: `TransactionManager.run(...)`, `authentication.withCurrent` or a kit callback. Without `trx` it opens one. | Pass the callback's `trx` to the method ([transactions and locks](memberships.md#transactions-and-locks)).                    |
| A nested call waits instead of failing                                               | Two copies of Account Kit are installed, so the nesting guard is not shared.                                                                                                        | Resolve one Account Kit version across the application and Access Control.                                                    |
| On SQLite, `Account kit SQLite transaction lock is missing` or `lock row is missing` | The kit's `account_transaction_lock` table or its row with `id` 1 is absent, often in a test database.                                                                              | Run the kit's migrations, or create the row in test setup ([setup guide](setup.md#testing-your-application)).                 |
| A deadlock on PostgreSQL or MySQL inside `withCurrent`                               | A membership change for another user ran while the current account's row was locked.                                                                                                | Run cross-user membership changes in their own transaction ([transactions and locks](memberships.md#transactions-and-locks)). |

## Other refusals

| Code                               | Cause                                                                                                                                         | Fix                                                                                                                                                                                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `E_ACCESS_CONTROL_UNKNOWN_ROLE`    | A role was renamed or removed without a data migration, or an unvalidated role reached the service.                                           | Run the doctor and migrate stored names; validate roles against `roles`.                                                                                                                                                                             |
| `E_ACCESS_CONTROL_LAST_OWNER`      | An active owner tried to delete their account.                                                                                                | Transfer ownership first.                                                                                                                                                                                                                            |
| `E_ACCESS_CONTROL_CONFLICT`        | A member set changed while `removeAllForScope`, `identityRoles` or `prepareAccountDeletion` was locking rows.                                 | Run the transaction again.                                                                                                                                                                                                                           |
| `E_ACCESS_CONTROL_SCOPE_NOT_EMPTY` | `createFirstMember` ran on a scope that already has members.                                                                                  | Call it only in the transaction that creates the scope.                                                                                                                                                                                              |
| An Account Kit invite is refused   | The invitation has no scope, the actor lacks `invitations:manage` or is not admitted, or the role ranks above the actor or is the owner role. | Send team invitations with a scope; see the [Account Kit guide](account-kit.md#invitations). `NODE_DEBUG=access-control:scope` names the cause (an actor ID that does not fit `users.keyType`, or a scope not in its stored spelling), never the ID. |

## Node.js and database drivers

- The package requires Node.js 24.11.1 or later. `better-sqlite3` is a native module built for the
  Node.js version that installed it; after switching versions, a `NODE_MODULE_VERSION` error means
  it needs reinstalling under the new version.
- On SQLite, keep better-sqlite3's default `busy_timeout` so a commit can wait for readers; the
  kit's runner retries a busy writer itself.
