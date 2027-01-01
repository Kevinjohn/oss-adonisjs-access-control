# Changelog

## Unreleased

## 0.12.0 - 2027-01-01

### Added

- Add `memberships.listForUsers(userIds, { status?, trx? })` to read the memberships of several
  users at once. It returns a `Map` with an entry for every requested ID. The default `status: 'all'`
  includes suspended memberships; `'active'` leaves them out.

### Changed

- Require Account Kit 0.19.0 exactly and test with Account Admission 0.13.0.

### Fixed

- Send the errors body as JSON when the application set another response type first.

## 0.11.3 - 2026-12-31

- Require Account Kit 0.18.3 exactly and test with Account Admission 0.12.2.

## 0.11.2 - 2026-12-29

- Require Account Kit 0.18.2 exactly. Test with Account Admission 0.12.1.
- Remove an unused database test flag.

## 0.11.1 - 2026-12-27

- Require Account Kit 0.18.1 exactly. Upgrade both packages together.
- Test compatibility with Account Admission 0.12.0.
- Move the guides and generated API reference to Astro Starlight. The documentation build checks
  local links, assets and heading anchors in the downloadable site.

## 0.11.0 - 2026-12-26

### Added

- Add `memberships.listScopesForUser({ userId, status?, role?, permission?, trx? })` to return
  matching scope IDs in ascending `String(key)` order (defaulting to `'active'` memberships).

### Changed

- Require Account Kit 0.18.0 exactly. Upgrade both packages together.
- Test compatibility with Account Admission 0.11.0.

## 0.10.6 - 2026-12-24

- Require Node.js 24.11.1 or later.
- Require Account Kit 0.17.6 exactly. Upgrade both packages together.
- Test compatibility with Account Admission 0.10.6.
- State the exact Node.js floor in the setup and contributor guides.
- Stop shipping `SECURITY.md` in the archive. The security policy is now at `.github/SECURITY.md` in the repository.

## 0.10.5 - 2026-12-17

- Require Account Kit 0.17.5 exactly. Upgrade both packages together.
- Test compatibility with Account Admission 0.10.5 and refresh development tooling.

## 0.10.4 - 2026-12-11

- Require Account Kit 0.17.4 exactly. Upgrade the packages together. Compatibility tests use
  Account Admission 0.10.4.
- Fix the API reference link on the documentation homepage.

## 0.10.3 - 2026-12-09

- Require Account Kit `0.17.3` exactly. Upgrade the packages together.
- `roles` may be a map from role name to tier, such as
  `{ viewer: 0, billing: 1, editor: 1, admin: 2, owner: 3 }`. Roles on one tier are peers: they
  share a rank for managing and assigning members. Tuple configurations behave as before.
- A permission value may be `{ only: [...] }`, such as `manage: { only: ['billing', 'owner'] }`,
  which grants the key to exactly those roles, whatever their rank. A bare array is refused, so
  it cannot be mistaken for a role name. A role name still grants its
  rank and every higher one; on a tier shared by peers, boot refuses it as ambiguous.
- `ownerDemotedTo` sets the role a previous owner takes in `transferOwnership`. It defaults to the
  role on the highest rank below the owner, and is required when several roles share that rank.
- `ownerRole` must be the only role on the highest rank and must hold `members:list`,
  `members:manage` and `invitations:manage`. A tuple whose grants name roles always meets both.
- The instance exposes `roles` (lowest rank first, for a map too), `roleRanks` and the resolved
  `ownerDemotedTo`; `rank(role)` returns the tier. `config` keeps `roles` and `ownerDemotedTo` as
  given, so a configuration rebuilt from a spread of `config` keeps its tiers.
- An instance typed with its own roles is assignable to a bare `AccessControl`, so it can be
  passed to the doctor and other functions that take any configuration.
- The exported `RoleInput`, `RoleNameOf`, `RoleListOf` and `PermissionGrant` types describe the
  new shapes.

## 0.10.2 - 2026-12-07

- Require Account Kit `0.17.2` exactly. Integration tests use Account Admission `0.10.2` with
  the matching Kit peer.
- Set the direct Luxon peer floor to `^3.0.0`. Lucid `22.4.2` independently requires Luxon
  `^3.4.4`.

## 0.10.1 - 2026-12-07

- Development only: test scripts set their environment variables with a plain shell prefix, and the
  `cross-env` dev dependency is removed. The build copies the stub templates with the `tsdown`
  `copy` option, and the `copyfiles` dev dependency is removed. The published package is
  unchanged.

## 0.10.0 - 2026-12-06

- Require Account Kit `0.17.0` exactly. Integration tests use Account Admission `0.10.0` with
  the matching Kit peer.

- The package no longer ships `build/examples/adopting/copy_memberships.d.ts`, a declaration
  emitted from a test-only example.

- `TransactionRunner.source` is optional and deprecated. Nothing reads it; leave it out of new
  runners.

- Deprecate `canManage` and `canAssign`. Use `decideManagement` and `decideAssignment`, which
  return the same records; a refusal record is truthy, so the `can` names misled `if` checks.

- Generated abilities compare `uuid` user IDs without case, so an upper-case UUID subject
  matches its stored lower-case membership. `string` keys still compare exactly.
- `NODE_DEBUG=access-control:scope` names why the scope middleware or an invitation callback
  refused a key: a missing scope key, a malformed scope or user key, or a stored role outside
  `roles`. Responses are unchanged, and the lines hold no keys or membership data.
- The provider releases its database on shutdown, so one process can boot the application again.
- On MySQL, membership decisions read the latest committed rows even in a transaction the
  application started with `db.transaction()`. In such a transaction `identityRoles`,
  `assertCanAdministerIdentity` and `prepareAccountDeletion` return `E_ACCESS_CONTROL_CONFLICT`
  when a membership or its scope changed after the snapshot; retry the transaction.
- The `Trx` type and the memberships guide state the locks a caller transaction may hold: on
  PostgreSQL and MySQL, no scope row lock and no user row lock unless the operation names only
  that user.
- `removeAllForScope` also deletes the scope's pending Account Kit invitations, so a reused scope
  key no longer admits the old team's invitees, and an address's other invitations no longer fail
  with the deleted scope. Account Kit sends no `invitation.revoked` notification for them.

- On SQLite, member paging orders `created_at` by instant whatever text format a row stores.

- Account deletion verifies the kit transaction on the `sqlite3` driver too, not only on
  `better-sqlite3`.

- `assertCanAdministerIdentity` locks only the target's scopes, so it no longer waits on the
  actor's other teams.

- Doctor: `invalid_key` counts memberships whose stored `scope_id` or `user_id` is not a valid key
  of the configured key type; every read of such a row fails. The doctor can now exit 1 where it
  exited 0.

- Doctor: on SQLite, `timestamp_format` counts memberships whose `created_at` member paging cannot
  order, such as numeric epoch milliseconds. Convert them as the adopting guide describes; until
  then the doctor exits 1.

- Doctor: `suspended_owner` counts owner rows that are not active. The troubleshooting guide gives
  a repair that keeps one active owner without reactivating the suspended user; the earlier
  advice for `scope_without_owner` would have added a second owner row.

- Doctor: `invitation_unknown_role` counts unexpired scoped Account Kit invitations whose role is
  not a configured non-owner role. The roles and changing roles guides said the doctor checked
  invitation roles; it now does.

- Doctor: `orphan_invitation` counts unexpired scoped Account Kit invitations whose scope has no
  row or is not spelled as the stored scope key, which scope deletion does not remove. Run the
  doctor once after upgrading to find invitations left by scopes deleted with an earlier release.

- Doctor: `users_table_mismatch` reports when Account Kit's tables reference another users table
  than `users.table`.

### Upgrading

- **Breaking for doctor runs:** the six new doctor checks above can make
  `node ace access-control:doctor` exit 1 on data it passed before. Run the doctor once after
  upgrading and repair the reported rows as the troubleshooting guide describes before a CI step
  depends on its exit status.

## 0.9.1 - 2026-12-02

- Require Account Kit `0.16.0` exactly. Integration tests use Account Admission `0.8.0` with
  the matching Kit peer.

## 0.9.0 - 2026-12-02

- Require Account Kit `0.15.0` exactly. Integration tests use Account Admission `0.7.0` with
  the matching Kit peer.

- Bootstrap owner-enabled scopes with `createFirstMember` before granting membership or accepting
  the first invitation. Bootstrap reports a missing user with `E_ACCESS_CONTROL_USER_NOT_FOUND`.
- Owners can migrate, suspend or remove memberships with historical roles. Ownership transfer
  and client membership summaries require a configured role. The `from` value of
  `membership.role_changed` can contain a historical role. Account deletion refuses owners
  even while suspended.
- Managers can submit their unchanged role or status without a write. Users can administer
  their own identity even when they have no memberships.

- Membership management returns `E_ACCESS_CONTROL_FORBIDDEN` for missing scopes, matching the
  refusal for outsiders in existing scopes.
- Account deletion checks current memberships under scope locks and requires Account Kit's
  writer lock on SQLite even when the account has no memberships.
- `accessControlKitCallbacks` validates `admission` at configuration time. Replace
  `admission: true` with `admission: 'optional'` or omit the option. Invitation acceptance
  chains the application callback for both null and omitted scopes.

- The provider requires a valid config at boot. An Access Control instance accepts one database
  attachment. Scope middleware clears any previous membership before resolving the current scope.
- Membership pagination rejects cursors whose timestamp cannot be read. Configure verifies
  released stub checksums and the order of every new migration. Doctor inspects memberships
  using one database snapshot.

### Migrations

- Newly generated `access_control_create_memberships` migrations restrict `status` to
  `active` and `suspended` on tables created with the updated migration.
- Newly generated membership timestamp columns use millisecond precision for cursor pagination.

## 0.8.1 - 2026-12-01

- Test the optional admission integration with Account Admission `0.6.0`.

## 0.8.0 - 2026-12-01

- Require Account Kit `0.14.0` exactly and test the optional admission integration with
  Account Admission `0.5.0`.
- Update combined starter app and recipe links to Starter Examples v0.19.0.

## 0.7.0 - 2026-11-30

- Require `@kevinjohn/adonisjs-account-kit` `0.13.0`.
- Set `admission: 'required'` on `accessControlKitCallbacks` to deny sending, listing, resending
  and revoking invitations when the Account Admission provider is missing. The default
  `'optional'` mode and `true` check admission when the provider is registered. Use `false`
  to skip the admission check.
- `memberships.listForScope` locks the actor's user row and then the scope row on PostgreSQL and
  MySQL. SQLite uses Account Kit's shared writer lock. Permission and pagination run in the same
  transaction, and a missing scope still returns `E_ACCESS_CONTROL_FORBIDDEN`.

### Upgrading

- **Breaking on SQLite:** A caller-supplied `trx` for `memberships.listForScope` must hold
  Account Kit's shared writer lock. Use `TransactionManager.run` or a transaction provided by
  an Account Kit hook. Omit `trx` to let Access Control open the transaction.

## 0.6.0 - 2026-11-30

- Bump `@kevinjohn/adonisjs-account-kit` compatibility to `0.12.0`.
- Breaking: rename the `configure` flag `--migration-path` to `--migration-directory`.
- Export the base exception class `E_ACCESS_CONTROL` under `errors` so callers can match any
  Access Control exception with `instanceof errors.E_ACCESS_CONTROL`.
- Support chaining an application `onAccountDeletingTransaction` callback in
  `accessControlKitCallbacks({ onAccountDeletingTransaction })`, matching `onInvitationAccepted`.
- Update the provider boot error message to reference `defineConfig()` instead of
  `defineAccessControl()`.

## 0.5.0 - 2026-11-29

- `node ace configure` writes `config/access_control.ts` with `defineConfig`, and the docs use it.
  `defineAccessControl` remains a supported alias, so existing config files need no change.
- Require exactly Account Kit `0.11.0`.
  Start shared write transactions with Account Kit's `TransactionManager.run`. SQLite membership
  writes require the writer lock acquired by the manager or Account Kit hooks.
- Invitation authorization checks Account Admission when its provider is registered. Import
  `withInvitationEvidence` from `@kevinjohn/adonisjs-account-admission`.
- Move the `/account-kit` and `/middleware` subpath entrypoints under `src/` (preserving all public
  export keys), declare `tableName` explicitly in the consumer migration, and retire the resolved
  convention departures.

- The packed consumer disables migration rollbacks in production on its SQLite and PostgreSQL connections.

- Releases reuse the successful `checks.yml` push or manual run for the exact commit on `main` before
  building and validating the release archive.

### Upgrading

- Upgrade to the Account Kit 0.11 release archive before configuring Access Control. When
  applications pass `trx` to membership writes, use `new TransactionManager(db).run(callback)` or
  a transaction supplied by an Account Kit hook.
- If your application gates invitations by admission, register the Account Admission provider
  and import `withInvitationEvidence` from `@kevinjohn/adonisjs-account-admission`.
- Breaking: replace `access.clientPayload(membership)` with
  `access.buildClientMembership(membership)`. Import `ClientMembershipSummary` in place of
  `ClientPayload`. The returned fields and their values are unchanged.
- Breaking: import `MembershipChange<Role>` in place of `MembershipEvent<Role>` from `/types`.
  Keep the `onMembershipChanged(change, trx)` callback and its existing discriminants.
- Breaking: replace direct container lookups by the `AccessControl` class or the
  `access_control` alias with `await app.container.make('access_control.manager')`. This applies
  to test bindings as well. The default import from `/services/main` resolves the named singleton.
- Breaking: `/commands` exports the generated Ace loader. Keep the subpath in `adonisrc.ts`
  and run the doctor with `node ace access-control:doctor` instead of importing its class.
- Configure templates follow their destination folders under `stubsRoot`. Tools that use
  those templates directly should switch to `config/access_control.stub` and `make/migration/`.
  The migration destination directive uses the app's migrations path and honours an explicit
  `--migration-path`. The emitted migration body and stable name stay byte-for-byte identical.
  Existing applications can keep their published migrations.
- `accessControlKitCallbacks()` returns a class instance with enumerable, independently callable
  config properties. Consumers can keep destructuring or spreading those properties into
  Account Kit 0.11 configuration.

## 0.4.1 - 2026-11-25

- Require Account Kit `0.8.0` exactly and use it in the packed consumer fixture.

## 0.4.0 - 2026-11-24

- Require Account Kit 0.7.0 exactly and use its published archive in the consumer fixture.
- Breaking: replace the root and `errors` namespace `AccessControlError` exports with the
  individual constructors under `errors.E_ACCESS_CONTROL_*`. Catch the specific class with
  `instanceof` or inspect its stable `code`. Constructors take an optional detail and
  `{ cause }`, with the code, status and fallback message defined on the class.
- Breaking: replace the root and `errors` namespace `errorTable` exports with the constructors'
  static `status` and `message` properties.
- Invalid developer configuration and missing required transactions raise AdonisJS
  `InvalidArgumentsException` (500, previously 422 for a missing transaction). Access to the
  service before initialization raises
  `RuntimeException`. Invalid stored membership data still raises
  `errors.E_ACCESS_CONTROL_INVALID_CONFIG`.
- Add TypeScript usage examples to configuration, role rules, membership services, scope
  middleware and Account Kit callbacks in the API reference.

## 0.3.4 - 2026-11-24

- Use `decideManagement` and `decideAssignment` in guidance and clarify the decision records and membership page returned by the existing APIs.
- Use the active membership lookup in scope middleware.
- Verify which invitation membership errors become refusals and which propagate, and document the assignment call path.
- Require the exact Account Kit 0.6.1 release and update the consumer fixture to exercise it.

## 0.3.3 - 2026-11-23

- Require Account Kit 0.6.0 exactly.

## 0.3.2 - 2026-11-23

- Require Account Kit 0.5.2.

### Added

- Doctor reports memberships with a null or unreadable `created_at` or `updated_at` as
  `invalid_timestamp`. Upgrade note for 0.3.0 and later: reads refuse such rows, so an app-owned
  memberships table with nullable timestamp columns needs its null values backfilled.

### Changed

- Lower the optional `@adonisjs/assembler` peer, used only by `configure`, from `^8.6.0` to
  `^8.0.0`, matching the Core and Lucid floors.
- Configure's migration-order refusal names the blocking file, says whether a released migration
  is duplicated, sorts before its prerequisite or is followed by an existing file, and points to
  `--migration-path`. A later released migration is published beside the last released migration
  already present, including one in a subdirectory.

### Fixed

- Configure's printed next steps name the application's own config and middleware paths instead
  of `config/` and `app/middleware/`.
- Reads, client summaries and exports refuse a stored membership whose role is null or not a
  string with `E_ACCESS_CONTROL_INVALID_CONFIG` (500), as they do for an invalid status.
  Historical role strings stay readable, and the scope middleware still refuses them with 403.
- Configure reports a `--migration-path` that names a file with exit code 1 before writing
  anything, instead of throwing.

### Omitted from the 0.3.0 entry

These changes first shipped in 0.3.0 and were missing from its entry. They are recorded here
because published entries are not rewritten; they are not new in the next release.

- `configure` accepts `--migration-path=<directory>`, relative to the application root, to publish
  the migrations somewhere other than the application's migrations directory.
- `configure` without `--scope-table` asks `Which table holds the scope rows?` when stdin and
  stdout are terminals. Unattended runs still stop with `--scope-table=<table> is required`.
- `@adonisjs/assembler` became an optional peer (`^8.6.0` in 0.3.0 and 0.3.1), used only by
  `configure`.
- `./types` exports `ScopeMiddlewareOptions`, `AccessControlKitCallbackOptions`,
  `AccessControlKitCallbacks`, `DoctorCheck`, `DoctorReport` and `DoctorInput`.
- **Breaking:** a stored membership whose status is not `active` or `suspended` now fails every
  read with `E_ACCESS_CONTROL_INVALID_CONFIG` (500,
  `access-control: stored membership has an unsupported status`). Before 0.3.0 the row was
  returned as stored and the scope middleware answered `E_ACCESS_CONTROL_FORBIDDEN` (403). Upgrade
  note: run `node ace access-control:doctor` before upgrading from 0.2.x and repair any
  `unknown_status` rows with a data migration.

## 0.3.1 - 2026-11-22

- Require Account Kit 0.5.1.
- Preserve existing Access Control migrations in Lucid-discoverable subdirectories on reruns.

## 0.3.0 - 2026-11-21

- Require Account Kit 0.5.0.
- Document and verify the package user stories and implementation flows.

- Clarify membership callback transaction ownership and client membership summary route responses.
- Add compatible `defineConfig`, `buildClientMembership`, `getMembership`, `decideManagement`,
  `decideAssignment` and scope middleware aliases.
- Diagnose malformed membership timestamps and statuses during reads and account export.
- Reject service imports before application creation instead of retaining an undefined singleton.
- Honour host configure paths and publish migrations after existing numeric prefixes without
  renaming applied history.
- Bound owner diagnostics to twenty sampled scopes per check and index identity role maps while
  preserving their ordering.

## 0.2.3 - 2026-11-21

### Changed

- Require Account Kit 0.4.2.

## 0.2.2 - 2026-11-20

- Document and test an optional SQLite constraint for one active owner per scope.
- Add a typed active-membership lookup that rejects unconfigured stored roles.
- Have Doctor verify the membership unique pair and restrictive parent references.

## 0.2.1 - 2026-11-19

- Scoped doctor checks resolve equivalent string scope IDs to the stored spelling.
- The Bouncer guide explains why custom authenticators must expose the stored user ID spelling.

### Changed

- Require Account Kit 0.4.1. Its SQLite checkout fix restores compatibility with Lucid 22.5.

## 0.2.0 - 2026-11-16

### Changed

- Requires Account Kit 0.4.0 (exact).
- Adoption guidance identifies when its data-deleting rollback is safe after cutover.

### Fixed

- Release checks refuse failed or malformed archive checksums before writing release notes or
  successful outputs.
- Configure rejects memberships table names longer than 45 characters before writing files, keeping generated index names within PostgreSQL and MySQL limits.
- The doctor reports null roles and statuses in drifted memberships tables.
- Clarified that doctor schema findings take precedence over a malformed scope argument.
- Resume interrupted Account Kit bumps from a checked rewrite plan and preserve scan failures.

- Snapshot consumer archives before inspection and installation, and serialize default builds.

- List the membership, rank and admission checks that single-scope invitation adapters must
  preserve, alongside acceptance transaction requirements.

- Explain replica-backed permission-read consistency and the host choices for primary-backed
  middleware or transactional authorization.

- Document configure source-transform prerequisites and manual provider, command and middleware
  registration when the framework skips those edits.

- State that configure processes must run sequentially for each application.

- Clarify that changing table names or key types in an existing installation needs explicit
  application-owned configuration and schema migration, rather than a configure rerun.

- Explain that the doctor requires a bootable application and resolvable installed peers.

- State the existing-user precondition and database failure behavior of trusted first-member
  bootstrap.

- Document owner bootstrap before trusted grants and explicit recovery choices for an already
  populated ownerless scope.

- Membership documentation separates unauthorised raw reads, manager operations and authenticated
  self-service, including the session-derived identity required when leaving.

- Adoption copy guidance writes Account Kit timestamps so imported members remain visible across cursor pages.
- Membership writes capture mutable role, status and invitation event input before asynchronous work, keeping persisted rows and events aligned.

- String invitation scopes require the stored parent spelling before authorization or acceptance, preserving batch lock order and rollback on an alias.

- PostgreSQL helper locks publish complete owners and preserve replacement owners during stale recovery.
- Process test fixtures wait for complete positive PIDs and capture child output through close.
- Changed-file step timeouts settle after bounded process cleanup, including signaling failures.
- Changed-file docs checks detect content rewritten in an already modified worktree.
- Changed-file reminders include dependency manifests for consumer checks and schema diagnostics for database checks.
- First-member and string-key input guidance now reflects the supported rules.
- Membership reads resolve string key aliases through their parent rows, matching write behavior.
- Cleanup event role types admit historical stored strings; newly assigned role events keep their
  configured role type.
- Resolved configuration types mark copied roles, table settings and permission entries readonly,
  matching the frozen runtime values while caller input stays writable.
- Pure rule successes return independent results, so one caller cannot change another caller's
  later decision.
- Client payload types expose stored historical roles as strings, matching the payload returned
  while a role migration is pending.
- `memberships.add` with the actor as the user answers `E_ACCESS_CONTROL_ALREADY_MEMBER`, as the
  specification says, instead of `E_ACCESS_CONTROL_SELF_MANAGEMENT`.
- `access-control:doctor` exits `2` (the check could not run) when the installed Account Kit
  manifest cannot be read or has no version, instead of reporting a version mismatch. Account Kit
  not being installed is still a mismatch (exit `1`).

## 0.1.8 - 2026-11-14

### Added

- `memberships.authorize({ scopeId, userId, permission, trx })` returns the user's active
  membership when its role holds the permission and throws `E_ACCESS_CONTROL_FORBIDDEN`
  otherwise, inside the caller's transaction.

## 0.1.7 - 2026-11-09

### Changed

- Examples: the API app follows Account Kit's defaults-only example, with integer user IDs and a
  `users` table instead of environment switches for the table and ID type.
- Requires Account Kit 0.3.4 (exact).

## 0.1.6 - 2026-11-08

### Added

- Docs: a getting started guide, a troubleshooting guide, recipes from adopting the package in a
  single-company application (single-scope setup, a shared permission declaration, a per-row
  manage flag, error mapping, stricter product rules, Bouncer inside the request transaction),
  a section on replacing a home-grown access layer, the doctor in CI, and which error codes a user
  can reach. The documentation index follows the shape of the sibling packages.

### Changed

- Requires Account Kit 0.3.3 (exact), the release with `admission.record`.

### Fixed

- Docs: the errors reference no longer lists a missing Account Kit lock row under
  `E_ACCESS_CONTROL_INVALID_CONFIG`; Account Kit raises its own error for it. The team creation
  and deletion recipes start their transaction with Account Kit's runner, as the memberships guide
  requires.

## 0.1.5 - 2026-11-08

### Added

- An Inertia Vue example built on Account Kit's Inertia Vue example, in
  `examples/with_account_kit/inertia_vue`, for the starter examples sandbox.

### Changed

- Docs: the Bouncer guide's middleware is now the consumer example's file, and a test keeps them in
  step.

## 0.1.4 - 2026-11-08

### Changed

- Requires Account Kit 0.3.2 (exact).

### Fixed

- Examples: the API and Inertia React `.gitignore` describe `vendor` as a packed package build, matching Account Kit, so the starter examples sandbox merges them without a conflict. Closes #25.

## 0.1.3 - 2026-11-07

### Added

- Examples: Account Kit's API, Hypermedia and Inertia React starter examples with Access Control
  added, in `examples/with_account_kit/`. Accounts create teams, invite members with a role through
  Account Kit's scoped invitations, and scoped routes check permission keys with Bouncer. They feed
  the [starter examples sandbox](https://github.com/Kevinjohn/oss-adonisjs-starter-examples).

## 0.1.2 - 2026-11-07

### Added

- Verified and documented running membership operations inside Account Kit's
  `authentication.withCurrent` on SQLite with the supplied `trx` (one process, one database file,
  one-connection pool). Row-locking databases keep the cross-user warning.
- `memberships.grant`: a trusted operation that creates a membership inside the application's
  transaction after the application's own checks, emitting `membership.granted`.

## 0.1.1 - 2026-11-07

### Changed

- Account Kit peer is `0.3.1` (exact); the dev dependency and the example consumer install its
  release tarball.

## 0.1.0 - 2026-11-06

### Migrations

- `access_control_create_memberships`: the memberships table with `RESTRICT` foreign keys to the users and scope
  tables, a unique `(scope_id, user_id)` key and the paging index. Recorded in
  `stubs/migrations/released.json`.

### Changed

- Account Kit peer is `0.3.0` (exact), the first release with the `./transaction` export, scoped
  invitations and `ctx.auth.user` after the kit middleware; the dev dependency and the example
  consumer install its release tarball.

### Added

- `node ace configure @kevinjohn/adonisjs-access-control --scope-table=<table>` writes
  `config/access_control.ts`, publishes the released migrations, registers the provider, the
  commands and the named `scope` middleware, and prints the Bouncer and Account Kit changes.
  Flags: `--scope-id-type`, `--users-table`, `--user-id-type`, `--memberships-table`. Existing
  files are never rewritten.
- `node ace access-control:doctor [--scope=<id>] [--json]`: read-only checks of the memberships
  table against the configuration (table and columns, unknown roles and statuses, scopes without
  or with several active owners, orphan rows, the installed Account Kit version). Exit code 0, 1
  when rows are found, 2 when a check could not run.
- User guides under `docs/guide/` (including adopting an existing memberships table) and recipes.
- Account Kit callbacks (`@kevinjohn/adonisjs-access-control/account-kit`):
  `accessControlKitCallbacks(options)` returns `authorize` (`invite`, `manageInvitation`,
  `listInvitations`: plain reads through `context.trx`, scoped by `context.scope` or
  `invitation.scope`, admission-checked when the kit's admission provider is bound),
  `onInvitationAccepted` (creates the membership, then runs the app's callback),
  `onAccountDeletingTransaction` and `exportAccountData`. `AccessControl` is resolved from the
  container on every call, so the callbacks can be created in `config/account_kit.ts`.
- Scope middleware (`@kevinjohn/adonisjs-access-control/middleware`): named `scope` middleware and
  `scopeMiddleware(options)` resolve the request's membership from `ctx.auth.user` and the route's
  `scopeId`, refuse with `E_ACCESS_CONTROL_FORBIDDEN` otherwise, and set `ctx.membership`.
- `AccessControl.abilities(resolve)`: one Bouncer ability per permission key, resolving the
  membership on every check and denying a missing, suspended or other-subject membership.
- `AccessControl.clientPayload(membership)`: the role, permission keys and assignable roles with a
  string `scopeId`; `null` for no or a suspended membership.
- The provider binds the configured `AccessControl` (alias `access_control`) with the database
  attached and fails at boot when `config/access_control.ts` does not export
  `defineAccessControl(...)`; `services/main` exposes the booted instance.
- `stubsRoot` is computed from the package root, so it is correct from the built package and
  from source regardless of bundler chunking.
- Membership service (`AccessControl.memberships` once a database is attached): `find`,
  `listForUser`, `listForScope` with cursor paging, `add`, `changeRole`, `setStatus`, `remove`,
  `leave`, `transferOwnership`, and the trusted `createFirstMember`, `acceptInvitation`,
  `identityRoles`, `assertCanAdministerIdentity`, `prepareAccountDeletion`, `removeAllForScope`
  and `exportFor`. Every write runs under the lock process (user rows ascending by `String(key)`,
  then the scope row) and reports through `onMembershipChanged` inside the transaction.
- Transaction runner: Account Kit's `transaction` export, which serialises SQLite writers on the
  kit's `account_transaction_lock` row and runs MySQL at READ COMMITTED with a UTC connection.
- `AccessControlError.handle`: the table status, `Cache-Control: no-store` and
  `{ errors: [{ code, message }] }`, translated through `ctx.i18n` when present.
- `docs/reference/errors.md` listing every code.
- `defineAccessControl` with boot validation of roles, permission keys, reserved keys, owner role,
  table names and key types; the frozen `AccessControl` instance exposes the pure rules (`rank`,
  `can`, `permissionsFor`, `assignableRoles`, `canManage`, `canAssign`, `canAdministerIdentity`),
  the public types, `AccessControlError` and the `E_ACCESS_CONTROL_*` code table.
- Scaffold the repository from the sibling package template: toolchain, checks, CI workflows on
  SQLite, PostgreSQL and MySQL, documentation site, maintainer records and the public export
  map with the `configure` hook and `stubsRoot`.
