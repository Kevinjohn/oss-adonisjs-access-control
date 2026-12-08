# Changing roles and checking the database

Roles are stored by name, so renaming or removing a role, or changing the owner role, is a
deployment with a data migration. The doctor command checks the memberships table before and after.

## The doctor

```sh
node ace access-control:doctor [--scope=<id>] [--json]
```

A read-only check of the memberships table against `config/access_control.ts`. Each check
reports a count and up to 20 sample ids, never names or emails. `--scope` limits the row checks to
one scope. When the database accepts an equivalent spelling of a string scope ID, the doctor
uses the stored spelling, just as a membership lookup does. `--json` prints `{ "checks": [{ "name", "ok", "count", "sampleIds" }] }`.

| Check                     | Finds                                                                                                                                                                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `memberships_table`       | A missing table, or missing columns (listed in `sampleIds`).                                                                                                                                                   |
| `unknown_role`            | Memberships whose role is null or not in `roles`.                                                                                                                                                              |
| `unknown_status`          | Memberships whose status is null, or neither `active` nor `suspended`.                                                                                                                                         |
| `invalid_timestamp`       | Memberships whose `created_at` or `updated_at` is null or unreadable.                                                                                                                                          |
| `invalid_key`             | Memberships whose `scope_id` or `user_id` is not a valid key of the configured key type, such as `0` or an empty string. Each row counts once.                                                                 |
| `timestamp_format`        | On SQLite: memberships whose `created_at` is readable but stored as a number, or in a spelling SQLite's date functions do not read, so member paging cannot place them.                                        |
| `scope_without_owner`     | With `ownerRole` set: scopes that have members but no active owner.                                                                                                                                            |
| `scope_with_many_owners`  | With `ownerRole` set: scopes with more than one active owner.                                                                                                                                                  |
| `suspended_owner`         | With `ownerRole` set: owner rows whose status is not `active`.                                                                                                                                                 |
| `orphan_scope`            | Memberships whose scope row is gone (possible only without the foreign keys).                                                                                                                                  |
| `orphan_user`             | Memberships whose user row is gone.                                                                                                                                                                            |
| `invitation_unknown_role` | Unexpired scoped Account Kit invitations whose role is null, not in `roles`, or the owner role. 0 when the kit's invitations table is not installed.                                                           |
| `orphan_invitation`       | Unexpired scoped Account Kit invitations whose scope has no row, or is not spelled as the stored scope key (a non-canonical key, or another letter case). 0 when the kit's invitations table is not installed. |
| `users_table_mismatch`    | Account Kit's `password_reset_tokens.tokenable_id` references another table than `users.table` (the table names are in `sampleIds`). 0 when the kit's table is not installed.                                  |
| `account_kit_version`     | The installed Account Kit version does not satisfy the peer range this package expects.                                                                                                                        |

Exit code 0 when every check is clean, 1 when a check finds rows, 2 when a check could not run
(for example a malformed `--scope`). The command writes nothing and takes no explicit row locks.
Schema checks run first: a missing memberships table or required column is reported with exit 1
even when `--scope` is malformed. With a complete schema, a malformed scope exits 2.

Owner checks count all matching scopes and return at most twenty ordered samples per check.
On SQLite, PostgreSQL and MySQL the membership checks use a single transaction snapshot.
Counts and sample IDs reflect the same membership data even when another connection commits
a change during the report.

### Run it in CI

Run the doctor wherever the application starts against a real schema: after `migration:run` in
CI, or in a smoke test of the packaged application. It starts the application, so it needs the
same environment and database connection.

```sh
node ace migration:run
node ace access-control:doctor --json
```

Fail the job on any non-zero exit code. 1 means a check found rows, including
`account_kit_version` when the installed Account Kit does not satisfy the peer range this release
expects; 2 means a check could not run, for example an unreachable database. `--json` prints the
report on one line for a log or an artefact; when the doctor cannot run it prints an error line
instead. Rows are reported as ids only, never names or emails.

## Rename a role

1. Change the name in `roles` (and in `ownerRole` when it is the owner).
2. In one application migration, rewrite the stored names in the memberships table and in
   pending Account Kit invitations:

   ```sql
   UPDATE memberships SET role = 'maintainer' WHERE role = 'editor';
   UPDATE account_invitations SET role = 'maintainer' WHERE role = 'editor';
   ```

3. Deploy the configuration and the migration together.
4. Run the doctor: `unknown_role` and `invitation_unknown_role` must be 0.

## Remove a role

Move its members to another role first with the same migration shape, then remove the name from
`roles`. Until the migration runs, the removed role grants no permissions. An active owner
can also migrate, suspend or remove a member holding the retired role through the membership
service.

## Turn the owner role on later

1. Run the doctor with the new configuration in a dry run: `scope_without_owner` reports the
   total count and samples up to 20 scope ids that need an owner.
2. Assign one owner per scope with an application migration, choosing by your own rule (for
   example the earliest active member with the highest role).
3. Set `ownerRole` and deploy.
4. Run the doctor again before relying on the owner rules: `scope_without_owner`,
   `scope_with_many_owners` and `suspended_owner` must all be 0.

## Turn the owner role off

Remove `ownerRole`, and `ownerDemotedTo` when it is set. The stored owner rows keep their role
name, which must stay in `roles` or be renamed as above. Owner protection and ownership transfer
stop applying.

## Change a rank or a grant

Ranks, tiers and permission values are not stored, so moving a role to another tier, turning a
tuple into a tiered map with the same names, or changing who holds a key is a code change. It
changes who may manage whom and what each member may do from the next request.

## Rename a permission key

Keys are not stored, so this is a code change. Every client reading the
[membership summary](client.md) must change in the same deployment.

## Upgrading the package

Patch releases never break. While the package is on `0.x`, a minor release may break only with a
`### Changed` entry marked **Breaking** and an `### Upgrading` section in the changelog. Released
migration stubs never change; a schema change ships as a new stub that `configure` publishes on a
re-run. Account Kit is an exact peer, so adopting a new kit release is a package release.
