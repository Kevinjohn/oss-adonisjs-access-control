# Repository conventions

Access Control follows open-source AdonisJS conventions and the shared template of the sibling
packages (`oss-adonisjs-account-kit`, `oss-adonisjs-masquerade`, `oss-adonisjs-lucid-soft-delete`).
The application owns its language, its domain (teams, record-level rules, UI, audit storage) and
its users and scope tables. The package owns memberships, the role matrix and their invariants.
The [build specification](design/spec-access-control.md) is the contract; section 1 there lists
the repository rules this page summarises. Deviating from a rule needs the owner's approval and a
line under [Deviations](#deviations) saying why.

## Distribution

Releases are distributed as GitHub prereleases with a packed tarball. Before dispatching the
main-only `release` workflow, run Code Conventions `release-readiness.yml` on `main` with this
repository's short slug in `candidates`; wait for success and pass its numeric run ID as
`readiness_run`. The package repository's `RELEASE_EVIDENCE_READ` secret must contain a token with
Actions:read access to Code Conventions only. The release gate checks the tag and dated changelog,
reuses the exact candidate archive and verifies the release asset. See [releasing](releasing.md)
for the complete procedure and local dry-run command.

Account Kit is pinned to its supported release. The dev dependency and the example consumer
install that release archive. Update the URL and peer version together. `bin/release_check.sh`
checks that the dev dependency points to the archive matching the peer version.

The archive's optional Assembler peer describes the configure-time source transformer.
Runtime imports and services do not require Assembler. Its floor is `^8.0.0`, the oldest 8.x the
Core floor (7.0.0) and Lucid floor (22.4.2) accept: `tests/configure.spec.ts` passed against
Assembler 8.0.0 with Core 7.0.0 and Lucid 22.4.2 on 2026-11-22. The dev dependency stays on
the newer range to test against. Public aliases resolve to the same
implementation and preserve the original imports; `./scope_middleware` is an alias of `./middleware`.

The direct `luxon` peer floor is `^3.0.0`, matching the oldest release supported by the APIs used
here. Lucid `22.4.2` independently requires Luxon `^3.4.4`, so a compatible host still needs at
least that version. The packed floor consumer installs `luxon 3.4.4` to satisfy Lucid.

## Architecture and boundaries

- Roles and permission keys are declared in code (`config/access_control.ts`); nothing about the
  matrix is stored. Memberships (`scope_id`, `user_id`, `role`, `status`) are the only rows the
  package owns.
- Every membership write runs in an Account Kit transaction and follows the lock order in the
  specification (section 4.2): kit user row, kit invitation row, package user rows ascending,
  scope rows ascending, membership rows. Ascending means code-unit order of `String(key)`.
- The reserved permission keys `members:list`, `members:manage` and `invitations:manage` are
  always present; configuration validation refuses a matrix without them.
- Bouncer abilities resolve the request's membership lazily on every check and deny on a missing,
  inactive or other-subject membership.
- Released migration stubs are immutable; schema changes ship as new additive stubs
  (specification section 17.1).
- Error codes are `E_ACCESS_CONTROL_*` with the response shape in specification section 6.
- Files have one responsibility and names describe it. Tests follow source modules; shared
  fixtures live in `tests/helpers/`. Use the [source map](source-map.md) to locate the owner and
  focused tests for a change.

## Toolchain and checks

Use Node.js 24 (24.11.1 or later) and pnpm. Run repository scripts rather than bare tools. `pnpm check` runs
formatting, lint, types, SQLite tests, build and built exports; `pnpm check --full` adds
PostgreSQL, MySQL, coverage, the docs build and the packed SQLite consumer.
`bin/check_profiles.ts` defines the steps. The pull request gate is `pnpm check`, plus
`pnpm test:pg` and `pnpm test:mysql` for changes to database code, locks or migrations; the
`checks` workflow runs all three databases on every pull request.

`pnpm test:consumer` rebuilds and repacks the package before installing it in a copy of
`examples/consumer`, records floor and latest dependency versions from actual package resolution
and exercises SQLite and PostgreSQL consumers; `--package=<path>` skips the rebuild and installs
that tarball as given. The consumer disables migration rollbacks in production for both its
SQLite and PostgreSQL connections; test-environment migration cleanup remains available.

The `c8` block in `package.json` has `check-coverage: true`. Each floor is the lower of the SQLite
and PostgreSQL results at the membership service milestone, rounded down to a whole number and
then lowered by two points so engine-specific branches do not fail a single-engine run. The
current floors are the `statements`, `lines`, `branches` and `functions` values of that block
(92, 92, 95 and 91), set in commit `fe080e5` at the membership service milestone; the SQLite
and PostgreSQL results they were derived from are not recorded. Lowering a floor afterwards is a reviewed change to the config and this paragraph
together.

## SQLite writes

Account Kit's transaction runner (`@kevinjohn/adonisjs-account-kit/transaction`, re-exported by
`src/kit_transaction.ts`) takes SQLite's write lock as the first statement of every transaction by
touching the kit's `account_transaction_lock` row on a dedicated connection with the busy handler
off, retrying in code until its deadline, so the package's writes and the kit's serialise on the
same row. Keep better-sqlite3's default `busy_timeout` (5 seconds) so a commit can wait for
readers.

Do not add Docker support or use npm, npx, yarn or yarn dlx. `better-sqlite3` requires the pinned
Node 24 runtime.

## External PostgreSQL and MySQL

`pnpm test:pg` starts a disposable PostgreSQL 16 cluster through `bin/pg.sh` when the local
binaries are installed. Otherwise provide a disposable server explicitly; the tests create and
remove their own tables, so never point them at a production or shared application database.

```sh
DB_CLIENT=pg DB_HOST=127.0.0.1 DB_PORT=5432 DB_USER=postgres \
  DB_PASSWORD=local_test_password DB_DATABASE=package_test pnpm quick:test
```

`pnpm test:mysql` sets `DB_CLIENT=mysql2` and reads the same `DB_*` variables (defaults:
`127.0.0.1:3306`, user `root`, password `root`, database `package_test`, matching the `checks`
workflow service). Replace the example credentials with those of your disposable test server.

## Verification and release evidence

- A test counts as evidence only when it names and asserts the required behaviour. Cite the exact
  test file and case.
- Every new test and every fix is mutation-checked: break the code, see the test go red, restore.
- `tests/docs_links.spec.ts` checks relative paths and anchors. It does not prove the user guide
  content is complete.
- Keep the [requirement ledger](requirement-ledger.md) current. Separate implemented, verified and
  shipped status. A test name is not a pass result; record the command and database outcome
  separately.
- A database that is unavailable locally is reported as CI-only, never as passed.
- Do not publish, tag or rename as part of a task unless separately authorised by the owner. A
  pull request, including a release pull request, merges once its review is complete and every
  check on its head has passed.

## Public contribution privacy

Use neutral task-focused public content. Do not include private planning metadata, assistant or
provider attribution, tool traces, credentials, or the forbidden standalone word in any
GitHub-visible text. Review complete outgoing content before publication.

## Deviations

- Issue #214 refreshes the initial membership migration before public launch to add a status
  constraint and millisecond timestamp precision. The new checksum covers the template used for
  fresh migrations.

- Issues #140–143 extend the original section 1 contract with a pre-creation service diagnostic,
  optional Assembler peer, additive public entry points, and configure paths resolved through
  the host application. The existing import paths, exact Account Kit peer, event type keys and
  migration history remain supported.

- `leave` answers `NOT_A_MEMBER`, not `SCOPE_NOT_FOUND`, when the scope row is missing
  (specification section 6 lists `SCOPE_NOT_FOUND` for a missing row during a lock). `leave` is
  routed without the scope middleware, so any signed-in user may call it; one code for a missing
  scope and a missing membership keeps team existence private. Owner-approved on 2026-11-06.
- String keys are locked, stored and compared by the spelling the users or scope row holds, read
  before locking, so a database that compares keys case-insensitively (MySQL's default collation)
  cannot store an alias or reverse the lock order of specification 4.2. Integer and UUID keys
  are canonical after normalisation (5.1) and are not read first. Owner-approved on 2026-11-06.
- Ordinary membership reads resolve matching string parent spellings without row locks; missing
  parents retain the supplied spelling. Serialized string invitation scopes must exactly match
  the stored scope spelling before acceptance locks the scope, so the kit's JavaScript code-unit
  order remains the package's scope lock order (specification 5.1).
- Section 1.10 no longer requires a separate owner authorisation to merge: a pull request merges
  once its review is complete and every check on its head has passed. Owner-approved on
  2026-11-22.
