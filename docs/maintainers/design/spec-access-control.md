# @kevinjohn/adonisjs-access-control: build specification

Date: 2026-11-05 (revised after an independent review the same day, section 16; repository rules from the sibling packages in section 1; change over time in section 17). Companion to [`design-access-control.md`](design-access-control.md), which records the
reasoning, prior art and review history. This file is the contract to build from: where the two
disagree, this file wins. It contains no alternatives; every choice here is decided.

Labels: **[repo]** fact read from a repository at the stated revision; **[decided]** a choice made for
this spec; **[prereq]** something that must exist before the milestone that needs it.

---

## 0. Prerequisites

1. **Account Kit #768 merged [prereq for M4].** This spec assumes the shape proposed in the issue
   (https://github.com/Kevinjohn/oss-adonisjs-account-kit/issues/768):
   - `Invitation.scope: string | null`.
   - `authorize.invite(actor, role, context?)` and `authorize.listInvitations(actor, context?)` receive
     `context.scope: string | null` alongside `context.trx`.
   - `authorize.manageInvitation(actor, invitation, context?)` reads `invitation.scope`.
   - `onInvitationAccepted(user, invitation, trx)` runs once per pending invitation for the address,
     in JavaScript code-unit order of stored `scope` strings (then id). Canonical invitation scopes
     therefore make multi-scope acceptance follow the package's scope lock order (4.2).
   - The managed list query filters by the requested scope.

   - The initial context-free `authorize.invite` call on send also receives `{ scope }` (no `trx`).
   - Acceptance fails as a whole if any `onInvitationAccepted` call throws.

   If #768 merges with a different shape, adjust section 9 only.

2. **Account Kit exports its transaction helpers (#769) [prereq for M2] [decided].** Today `transaction()`
   (`src/transaction.ts:271`), `lockRow()` (`src/user_lock.ts:25`) and `sqlTimestamp()`/`readTimestamp()`
   (`src/timestamps.ts`) are internal (not exported from `index.ts`). **[repo]** `oss-adonisjs-account-kit`
   at `01c5138`. Account Kit is a required peer (design D5), so the package reuses them instead of copying
   ~250 lines of SQLite busy-retry, MySQL READ COMMITTED, UTC timestamp and commit-fault handling. Kit
   change: export `transaction(db, callback)`, `lockRow(trx, table, id)`, `sqlTimestamp(trx, dateTime)`
   and `readTimestamp(value)` from `@kevinjohn/adonisjs-account-kit/transaction`, documented as stable. Both runners then share the
   kit's SQLite lock row (`account_transaction_lock`, id 1), so package writes and kit hook writes
   serialise on SQLite.
   Account Kit 0.11 exposes row locking and write transactions through `TransactionManager` in
   the same subpath.
3. **Account Kit middleware leaves `ctx.auth.user` set (#770) [prereq for M3] [decided].** The kit's
   `admissionMiddleware` and `managedAccountMiddleware` authenticate through
   `ctx.auth.use(name).authenticate()` (`src/http/managed_session_guard.ts:55`), which does not record the
   attempted guard on the Authenticator, so `ctx.auth.user` stays `undefined` (`@adonisjs/auth` 10.1.0
   `Authenticator.get user()`). **[repo]** Kit change: after a successful check, both middlewares make
   `ctx.auth.user` return the authenticated user (e.g. through `ctx.auth.authenticateUsing([name])` or
   equivalent), so app code and the standard Bouncer initializer (`() => ctx.auth.user || null`) see it.
4. **Node 24** (`.nvmrc` `24`), pnpm, AdonisJS 7, Lucid 22, Bouncer 4. **[repo]** matches Account Kit.
5. **Tracking:** Account Kit parent issue #771 tracks #768, #769 (helper exports, 0.2) and #770
   (`ctx.auth.user`, 0.3), and closes only after a release is confirmed.
   https://github.com/Kevinjohn/oss-adonisjs-account-kit/issues/771

---

## 1. Repository rules (strict, from the sibling packages)

The new repository is a sibling of `oss-adonisjs-account-kit`, `oss-adonisjs-masquerade` and
`oss-adonisjs-lucid-soft-delete` and follows their shared template exactly. Where a rule below and
anything else in this spec disagree, this section wins. Deviating from a rule needs the owner's
approval and a line in `docs/maintainers/conventions.md` saying why. **[decided]**

**Template source:** `oss-adonisjs-masquerade` at `74b0c1f` (the closest sibling: an Account Kit
consumer with the full toolchain), with MySQL taken from `oss-adonisjs-lucid-soft-delete` at `960a03e`
and `oss-adonisjs-account-kit` at `01c5138`. **[repo]** Only the files listed in the manifest (1.13)
are taken from the template. "Copy" means: change package names, paths and descriptions only.
"Adapt" means: keep the structure and rules, remove what the manifest says to remove, and add only
what this spec requires. Anything not in the manifest is not brought over.

### 1.1 Identity and distribution

- Repository `Kevinjohn/oss-adonisjs-access-control`; package `@kevinjohn/adonisjs-access-control`;
  version starts at `0.1.0`; MIT (`LICENSE.md`).
- Distributed as GitHub **prereleases** with the packed tarball attached; not on npm. Release notes
  carry the install command and the SHA-256. **[repo]** masquerade `docs/maintainers/releasing.md`.
- README install command and `README-AGENTS.md` pin the exact tarball URL of the current version.

### 1.2 Project principles (copied into `AGENTS.md` and `CONTRIBUTING.md`)

- **Built for everyone who uses AdonisJS.** Follow the open-source AdonisJS packages and starter kits
  for names, shapes and behaviour. Match AdonisJS Plus only where that costs nothing; Plus
  compatibility is not a goal and never outweighs consistency for open-source users.
- **The application owns its language.** Errors carry stable codes and English fallback messages. If
  the request context has `i18n`, the package looks up `errors.<code>` there. The package ships no
  translations, loader, locale detection or language setting. (Replaces "no i18n in v1".)
- **The application owns its domain.** Teams, record-level rules, UI and audit storage belong to the
  app. The package owns memberships, the role matrix and their invariants. (Repository-specific.)

### 1.3 Toolchain

- Node 24 only (`.nvmrc` `24`; `engines.node >=24.11.1`); CI tests Node 24 only. `better-sqlite3` is
  compiled against it.
- pnpm only (`packageManager: pnpm@11.23.0`, `pnpm-workspace.yaml` copied). Never npm, npx, yarn or
  `yarn dlx`.
- **No Docker** support, files or tests. PostgreSQL runs through `bin/pg.sh` (local binaries) or an
  external disposable server via `DB_*` variables; MySQL through `DB_CLIENT=mysql2`.
- Run repository scripts, never the bare tool underneath.
- TypeScript `tsconfig.json` extends `@adonisjs/tsconfig/tsconfig.package.json` (copied).
- Build: `tsdown` then `tsc -p tsconfig.build.json --emitDeclarationOnly --declaration`; stubs copied into `build/`.
- Prettier: `"prettier": "@adonisjs/prettier-config"`; `.prettierignore`, `.editorconfig`,
  `.gitattributes` copied.
- ESLint: `eslint.config.js` copied, using `configPkg` from `@adonisjs/eslint-config`, with:
  - the `no-restricted-imports` rule for `configProvider` (import it from `@adonisjs/core`; the peer
    floor is Core 7.0.0);
  - `no-restricted-syntax` banning `throw new Error(...)` and `throw new TypeError(...)` in every
    source folder (`src`, `middleware`, `account_kit`, `services`, `providers`): throw a package error
    class, `InvalidArgumentsException` or `RuntimeException`.
- `.gitignore` adapted (including the private-planning block: `PLAN*.md`, `__*.md`, `/plans/`,
  `docs/maintainers/reviews/`, generated API pages and vitepress cache).

### 1.4 `package.json`

- `type: module`, `sideEffects` and `publishConfig` absent, `repository`, `keywords`
  (`adonisjs`, `authorization`, `roles`, `permissions`, `teams`, `bouncer`).
- `files`: `build`, `!build/bin`, `!build/tests`, `!build/examples`, `README-AGENTS.md`, `CHANGELOG.md`.
- Scripts, with the same names as the siblings (commands identical unless stated below):
  `typecheck`, `lint`, `format`, `format:check`, `quick:test`, `pretest` (`pnpm lint`), `test`
  (`c8 pnpm quick:test`), `test:built-exports`, `test:consumer`, `test:pg`, `pg:start`, `pg:stop`,
  `test:mysql`, `check`, `check:changed`, `precompile` (`pnpm lint`), `compile`, `build`,
  `docs:api`, `docs:dev`, `docs:build`.
- Dev dependencies use the same ranges as Masquerade where they overlap (e.g. `@adonisjs/core ^7.0.1`,
  `@adonisjs/lucid ^22.4.2`, `@adonisjs/bouncer ^4.0.0`, `@japa/runner ^5.3.0`, `@japa/assert ^4.2.0`,
  `@poppinss/ts-exec ^1.5.1`, `eslint ^10.14.0`, `prettier ^3.8.1`, `tsdown ^0.23.4`,
  `typescript ^5.9.3`, `c8 ^12.0.0`, `better-sqlite3 ^13.0.0`, `pg ^8.0.0`, `typedoc ^0.28.20`,
  `typedoc-plugin-markdown ^4.14.1`, `vitepress ^1.6.4`, `luxon ^3.0.0`, `@types/luxon ^3.0.0`,
  `@adonisjs/assembler ^8.6.0`), plus `mysql2 ^3.24.6`.
- Account Kit is a dev dependency by **GitHub release tarball URL**, and the peer is the **exact**
  version of that release (Masquerade pins `"0.2.0"`). **[repo]**
- `typescript` is an optional peer `^5.9.3 || ^6.0.3`.
- `@adonisjs/assembler` is an optional peer `^8.0.0` for configure-time source transforms.
- `tsdown.entry`: `index.ts`, `configure.ts`, `stubs/main.ts`, `src/types.ts`,
  `providers/access_control_provider.ts`, `services/main.ts`, `src/middleware/main.ts`,
  `src/account_kit/main.ts`, `commands/doctor.ts`. The build generates the Ace loader. The `tsdown` `copy` option
  copies `stubs/**/*.stub` to `build/stubs` with `flatten: false`, and
  `stubs/make/migration/released.json` beside the migration stubs, so `build/stubs/` matches
  `stubsRoot`.
- `test:mysql` = `DB_CLIENT=mysql2 pnpm quick:test`; `test:built-exports` =
  `TEST_BUILT_EXPORTS=1 pnpm quick:test --files=package_exports.spec.ts --files=package_files.spec.ts`.
- `c8` block in `package.json` with `check-coverage: true` and `statements`, `lines`, `branches`,
  `functions` floors. The floors are set at the end of M2 to the lower of the SQLite and PostgreSQL
  results, rounded down, and the derivation is written in `docs/maintainers/conventions.md`. Lowering
  a floor is a reviewed change to both together.

### 1.5 Checks

- `pnpm check` (quick): formatting, lint, types, SQLite tests, build, built exports. `pnpm check --full`
  adds PostgreSQL, MySQL, coverage, docs build and the packed consumer. `bin/check.ts`,
  `bin/check_profiles.ts`, `bin/check_changed.ts`, `bin/check_changed_plan.ts` copied and trimmed to
  this package's profiles.
- **PR gate:** `pnpm check`, plus `pnpm test:pg` and `pnpm test:mysql` for changes to database code,
  locks or migrations. CI runs all three databases on every pull request.
- One Japa config: `files: ['tests/**/*.spec.ts']`, no suites, no `node --test`.
- `tests/package_exports.spec.ts` (built exports) and `tests/docs_links.spec.ts` (links and anchors)
  exist from M0.
- Every new test and every fix is mutation-checked: break the code, see the test go red, restore.
- A test counts as evidence only when it names and asserts the required behaviour.

### 1.6 Files and folders (copied from the sibling `AGENTS.md`)

- **Single responsibility per file**, named for that responsibility; split at a seam, not a line count
  (look at ~800 lines, split at ~1,500); split commits only move code; tests follow the source.
- **Folder layout:** `index.ts` (public entry), `configure.ts`, `providers/<name>_provider.ts`,
  `services/main.ts`, `stubs/`, `src/` (implementation; `src/types.ts` and `src/errors.ts` for public
  types and errors), a top-level folder **only** when it backs a `package.json` export, `bin/` (`.ts`
  via ts-exec; `.sh` allowed), `bin/helpers/`, flat `tests/`, `tests/helpers/`, `tests/fixtures/`,
  `tests/tooling/`, `examples/`, `docs/`. No `scripts/` folder.
- TypeScript files and folders are `snake_case`; Markdown under `docs/` is kebab-case, as in the
  siblings.

### 1.7 Exports and source layout (replaces the earlier tables)

| Subpath                     | File                                   | Contents                                                                                                                                                                                             |
| --------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`                         | `index.ts`                             | `defineAccessControl` (also `defineConfig`), `AccessControl`, errors, `configure` (from `configure.ts`) and `stubsRoot` (from `stubs/main.ts`); `node ace configure` reads both from the root export |
| `./types`                   | `src/types.ts`                         | type-only public types (`Role`, `PermissionKeyOf`, `ClientMembershipSummary`, …)                                                                                                                     |
| `./access_control_provider` | `providers/access_control_provider.ts` | service provider (sibling naming: `./account_kit_provider`, `./masquerade_provider`)                                                                                                                 |
| `./services/main`           | `services/main.ts`                     | container-resolved `AccessControl` singleton                                                                                                                                                         |
| `./middleware`              | `src/middleware/main.ts`               | default export `ScopeMiddleware` class; `scopeMiddleware(options)`                                                                                                                                   |
| `./scope_middleware`        | `src/middleware/main.ts`               | equivalent middleware subpath, same exports and class identity                                                                                                                                       |
| `./account-kit`             | `src/account_kit/main.ts`              | `accessControlKitCallbacks` (Masquerade's subpath name)                                                                                                                                              |
| `./commands`                | `build/commands/main.js` (generated)   | Ace commands: `access-control:doctor` (17.2)                                                                                                                                                         |

```
index.ts
configure.ts
providers/access_control_provider.ts
services/main.ts
src/middleware/main.ts         scope middleware (exported subpath)
src/account_kit/main.ts        Account Kit callbacks (exported subpath)
src/types.ts                   public types
src/errors.ts                  Exception classes and shared response handler
src/define.ts                  defineAccessControl and config validation
src/rules.ts                   pure rules
src/memberships.ts             membership service
src/locks.ts                   lock process
src/pagination.ts              cursor encode/decode
src/abilities.ts               Bouncer ability factory
src/client_membership.ts                 client membership summary
stubs/main.ts                  export const stubsRoot = import.meta.dirname
stubs/config/access_control.stub
stubs/make/migration/access_control_create_memberships.stub
bin/                           check, pg.sh, release_check.sh, test.ts, test_consumer.ts
tests/                         flat specs; tests/helpers/ shared fixtures
examples/consumer/             packed-consumer app used by test:consumer
docs/
```

### 1.8 Repository files

Copied and adapted: `AGENTS.md` (Node version, project principles, checks, SRP rules, folder layout,
repository-specific), `CLAUDE.md` (exactly `@AGENTS.md`), `README-AGENTS.md` (fit check,
requirements, install, capabilities, invariants, testing, source map, further reading, tested-against
table; shipped in the package), `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`,
`CHANGELOG.md` (starts with `## Unreleased`), `README.md` with a **Tested against** table that mirrors
`checks.yml` and `compat.yml` (change them in the same PR).

`.github/`: `FUNDING.yml`, `ISSUE_TEMPLATE/` (`bug_report.yml`, `feature_request.yml`, `config.yml`),
`pull_request_template.md` (What changes / Why / Checks checklist, adding `pnpm test:mysql`),
`dependabot.yml` (weekly grouped npm **patch** updates only; minor, major and Actions by hand),
workflows `checks`, `codeql`, `compat`, `docs`, `release`, `scorecard` (no `examples` workflow in
v1; the packed consumer runs in the `compat` workflow's `consumer` job and locally in
`pnpm check --full`; `checks.yml` runs the individual scripts as the siblings do). Before manually
dispatching the main-only `release` workflow, run Code Conventions `release-readiness.yml` on
`main` with the selected repository slugs and wait for success. The package release workflow
requires that run's numeric ID, verifies the exact commit's `checks.yml` run and tag, reuses the
prepared archive, then publishes the prerelease with its SHA-256.
`bin/release_check.sh` runs the package gate locally.

### 1.9 Documentation layout

- `docs/guide/` (user guides, section 14), `docs/recipes/`, `docs/reference/` (`README.md`, generated
  `api/` via typedoc, `errors.md`), `docs/maintainers/` (`README.md`, `conventions.md`,
  `source-map.md`, `verification.md`, `releasing.md`, `requirement-ledger.md`, `design/`). Built with
  vitepress; the `docs` workflow builds it on pull requests.
- **This spec moves into the repository** as `docs/maintainers/design/spec-access-control.md` in M0
  (Masquerade keeps its contract at `docs/maintainers/design/spec-masquerade.md`). From then on the
  repository copy is authoritative.
- `docs/maintainers/requirement-ledger.md` maps each requirement to its test file and case, keeping
  implemented, verified and shipped status separate.
- Private working plans go in the gitignored `plans/` directory, never committed.

### 1.10 Pull requests, commits and public text

- One focused change per pull request; a bug fix includes a test that fails without it.
- User-visible changes update docs and add a line under `## Unreleased` in `CHANGELOG.md`.
- Public error codes are stable; changing one needs a breaking changelog entry.
- Imperative commit messages, signed off (`git commit -s`). Work in a branch and worktree, never on
  `main`; a pull request merges once its review is complete and every check on its head has passed.
- **Public contribution privacy:** no private planning metadata, assistant or provider attribution,
  tool traces or credentials, and not the word the sibling repositories forbid, in any GitHub-visible
  text. Review outgoing text before publishing.
- Do not publish, tag or rename as part of a task unless the owner authorises it.

### 1.11 Releasing (copied from the siblings)

1. On a branch: bump `version`, turn `## Unreleased` into `## <version> - <YYYY-MM-DD>` with a new
   empty `## Unreleased` above, update the README and `README-AGENTS.md` install commands to the exact
   version. When the pinned Account Kit archive changes, update its URL, version and checksum together.
2. Merge the PR once its review is complete and every check on its head has passed (section 1.10).
3. Before release dispatch, run Code Conventions `release-readiness.yml` on `main` for this
   repository and any other candidates in the release set. After it succeeds, the owner runs
   Actions → release → Run workflow on `main` with the readiness run ID; publishing and tagging
   stay owner actions.

### 1.12 Peer dependencies

| Package                           | Range                | Optional |
| --------------------------------- | -------------------- | -------- |
| `@adonisjs/core`                  | `^7.0.0`             | no       |
| `@adonisjs/lucid`                 | `^22.4.2`            | no       |
| `@adonisjs/bouncer`               | `^4.0.0`             | no       |
| `@adonisjs/auth`                  | `^10.0.0`            | no       |
| `luxon`                           | `^3.0.0`             | no       |
| `@kevinjohn/adonisjs-account-kit` | `0.17.3`             | no       |
| `typescript`                      | `^5.9.3 \|\| ^6.0.3` | yes      |

### 1.13 Template manifest

From `oss-adonisjs-masquerade` at `74b0c1f` unless noted. **[repo]**

| Action       | Files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Copy         | `.editorconfig`, `.gitattributes`, `.nvmrc`, `tsconfig.json`, `pnpm-workspace.yaml`, `LICENSE.md`, `CODE_OF_CONDUCT.md`, `CLAUDE.md`, `.github/FUNDING.yml`, `.github/ISSUE_TEMPLATE/*`, `.github/dependabot.yml`, `.github/workflows/codeql.yml`, `.github/workflows/scorecard.yml`, `bin/pg.sh`, `bin/release_check.sh`, `tests/helpers/tracked_markdown.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Adapt        | `.gitignore` and `.prettierignore` (keep the common and private-planning blocks; drop each repository-specific block), `typedoc.json` (entry points per 1.7; empty `intentionallyNotExported`; keep `treatWarningsAsErrors`), `tests/docs_links.spec.ts` (assert this package's pages from sections 14 and 17), `docs/.vitepress/config.mts`, `navigation.ts`, `github_links.ts` (title, base `/oss-adonisjs-access-control/`, sidebar per §1.9 and §14), `docs/README.md`, `docs/reference/README.md`, `docs/recipes/index.md`, `bin/helpers/consumer_artifact.ts`, `bin/helpers/consumer_process.ts`, `bin/helpers/registry_version.ts` (used by `bin/test_consumer.ts`), `eslint.config.js` (file globs per 1.3), `package.json` (1.4), `AGENTS.md`, `CONTRIBUTING.md`, `README-AGENTS.md`, `SECURITY.md`, `README.md` (structure only), `.github/pull_request_template.md` (add `pnpm test:mysql`), `.github/workflows/checks.yml` (database matrix `better-sqlite3`, `pg`, `mysql2`, taking the MySQL service block from `oss-adonisjs-lucid-soft-delete` at `960a03e`), `.github/workflows/compat.yml` (floor and latest of this package's peers, SQLite and PostgreSQL consumers; drop browser and Account Kit demo cells), `.github/workflows/docs.yml`, `.github/workflows/release.yml` (drop the `examples` call), `bin/test.ts`, `bin/test_consumer.ts` (fixture `examples/consumer/`; drop the optional-Account-Kit root probe, because the kit is a required peer; check `config/access_control.ts`), `bin/check.ts`, `bin/check_profiles.ts`, `bin/check_changed.ts`, `bin/check_changed_plan.ts` (profiles: quick and full only; no browser profile), `tests/package_exports.spec.ts`, `docs/maintainers/README.md`, `conventions.md`, `releasing.md`, `verification.md` |
| New          | everything in 1.7 (including `stubs/main.ts`), `tests/helpers/schema.ts` (4.3), `examples/consumer/` (minimal AdonisJS 7 app with Account Kit used by `test:consumer`), `docs/maintainers/source-map.md`, `requirement-ledger.md`, `design/spec-access-control.md` (this file), `CHANGELOG.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Do not bring | `examples/account-kit`, `account-kit-demo`, `inertia-react`, `inertia-vue`, `native-session`, `recipe-host`; `.github/workflows/examples.yml`; `bin/demo*.ts`, `bin/test_account_kit*.ts`, `bin/test_inertia_*.ts`, `bin/test_recipe.ts`, `bin/measure_expiry_scan.ts`, `bin/helpers/account_kit_demo_*`, `bin/helpers/postgres_measurement.ts`, `bin/helpers/prepare_account_kit_demo.ts`, `bin/helpers/account_kit_host_wiring.ts`; every Masquerade source folder (`auth/`, `http/`, `native/`, `stores/`, `testing/`, `plugins/`, `account_kit/`, `src/`, `commands/`, `stubs/`); every Masquerade spec except the two copied above; `docs/maintainers/adoption-validation/`, `alpha-baseline.md`, `expiry-scan-measurement.md`, `design/` contents; Masquerade guides and recipes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

`pnpm test:recipe` and a browser profile are out of scope for v1.

---

## 2. Configuration

### 2.1 Shape

```ts
// config/access_control.ts
import { defineAccessControl } from '@kevinjohn/adonisjs-access-control'

export default defineAccessControl({
  roles: ['viewer', 'editor', 'admin', 'owner'],
  ownerRole: 'owner',
  users: { table: 'users', keyType: 'integer' },
  scope: { table: 'teams', keyType: 'integer' },
  permissions: {
    project: { read: 'viewer', write: 'editor', archive: 'admin' },
    members: { list: 'admin', manage: 'admin' },
    invitations: { manage: 'admin' },
  },
  onMembershipChanged: async (change, trx) => {},
})
```

`roles` may instead be a map from role name to a non-negative integer tier, where roles on one
tier are peers, and a permission value may be `{ only: [...] }`, the exact roles that hold the
key (#265). A bare array is refused, so it cannot be mistaken for a role name:

```ts
roles: { viewer: 0, auditor: 1, billing: 1, editor: 1, admin: 2, owner: 3 },
ownerRole: 'owner',
ownerDemotedTo: 'admin', // optional here: admin is alone on the tier below the owner
permissions: {
  project: { read: 'viewer', write: { only: ['editor', 'admin', 'owner'] } },
  billing: { manage: { only: ['billing', 'owner'] } },
  members: { list: 'admin', manage: 'admin' },
  invitations: { manage: 'admin' },
},
```

### 2.2 Types

```ts
export type KeyType = 'integer' | 'string' | 'uuid' // same set as Account Kit's --user-id-type

export type RoleInput = readonly [string, ...string[]] | Readonly<Record<string, number>>
export type RoleNameOf<R extends RoleInput> = R extends readonly string[]
  ? R[number]
  : keyof R & string
export type PermissionGrant<Role extends string> =
  Role | { readonly only: readonly [Role, ...Role[]] }

export function defineAccessControl<
  const R extends RoleInput,
  const P extends PermissionMap<RoleNameOf<R>>,
>(config: AccessControlConfig<R, P>): AccessControl<R, P>
// `const` type parameters are required: without them roles infer as string[] and the compile-time
// key checks disappear. The returned instance carries R and P for RoleOf / PermissionKeyOf.

// P is checked against the roles through `permissions`, so code holding an instance can name P
// with a looser constraint.
export interface AccessControlConfig<
  R extends RoleInput,
  P extends PermissionMap<string> = PermissionMap<RoleNameOf<R>>,
> {
  /** A tuple, lowest rank first, where the rank is the index; or a map from role name to tier. */
  roles: R
  /** Optional. Must be the last role and alone on the highest rank when set. Enables owner rules. */
  ownerRole?: RoleNameOf<R>
  /** Optional. The previous owner's role after a transfer; requires ownerRole. */
  ownerDemotedTo?: RoleNameOf<R>
  /** The app's users table and key type (must match Account Kit's). */
  users: { table: string; keyType: KeyType }
  /** The app's scope (team) table and key type. */
  scope: { table: string; keyType: KeyType }
  /** Memberships table name. Default 'memberships'. Set it when the app already has that table. */
  membershipsTable?: string
  /** resource -> action -> grant. Must include the reserved keys. */
  permissions: P & PermissionMap<RoleNameOf<R>>
  /**
   * Awaited inside every membership write transaction after the write. Throwing rolls back
   * the package-owned transaction; a caller-owned transaction must roll back on failure.
   * It must not lock or write other users' rows or Account Kit tables, which sit earlier in the
   * lock order (4.2); writing app tables is fine.
   */
  onMembershipChanged?: (change: MembershipChange<RoleNameOf<R>>, trx: Trx) => Promise<void>
}

export type PermissionMap<Role extends string> = Record<
  string,
  Record<string, PermissionGrant<Role>>
> & {
  members: { list: PermissionGrant<Role>; manage: PermissionGrant<Role> } & Record<
    string,
    PermissionGrant<Role>
  >
  invitations: { manage: PermissionGrant<Role> } & Record<string, PermissionGrant<Role>>
}

/** 'project:read' | 'project:write' | ... derived from the permission map. */
export type PermissionKeyOf<P> = {
  [Res in keyof P & string]: `${Res}:${keyof P[Res] & string}`
}[keyof P & string]
```

- **Permission keys use a colon: `resource:operation` [decided].** The Bouncer test build showed Edge's
  `@can('project.write')` splits on `.` and looks up a `project` policy, throwing
  `Invalid bouncer policy "'project'"`; `project:write` works in Edge, `allows` and `authorize`.
  (Spike, section 13.)
- Resource and action names: `^[a-z][a-zA-Z0-9]*$`. Role names: `^[a-z][a-z0-9_-]*$`, at most 32
  characters.
- **Ranks and grants (#265) [decided].** A tuple's rank is the index; a map's rank is the tier.
  The instance exposes `roles` (lowest rank first; declaration order within a tier), `roleRanks`
  and the resolved `ownerDemotedTo`. `config` keeps `roles` and `ownerDemotedTo` as given, so a
  spread of `config` rebuilds the same configuration. A role-name grant holds for that role and every higher rank; an
  `only` grant holds for exactly the roles listed, with nothing inherited.

### 2.3 Boot validation

`defineAccessControl` throws AdonisJS's `InvalidArgumentsException` (status 500), with a message that names the problem, when:

1. `roles` is neither a non-empty tuple nor a non-empty plain map, has duplicates, has a role name that
   fails the pattern, or a map tier that is not a non-negative safe integer.
2. A permission value is not in `roles`; is a bare array, or an object other than `{ only: [...] }`;
   its `only` list is empty, repeats a role or names an unknown one; or a role-name value names a
   role that shares its tier with another role.
3. A resource or action name fails the pattern.
4. `members.list`, `members.manage` or `invitations.manage` is missing.
5. `ownerRole` is set and either is not the last role, shares the highest rank, does not hold
   every reserved key or `roles.length < 2`; `ownerDemotedTo` is set without `ownerRole`, is unknown or is the owner
   role; or `ownerDemotedTo` is unset while several roles share the highest rank below the owner.
6. `users.table`, `scope.table` or `membershipsTable` is not a plain SQL identifier (`^[A-Za-z_][A-Za-z0-9_]*$`), or a
   `keyType` is not `integer | string | uuid`.

The returned object is frozen.

### 2.4 Deployment contract (documented in `docs/guide/roles.md`)

Renaming or removing a role, or changing `ownerRole`, requires a migration that rewrites the
configured memberships table's `role` and pending `account_invitations.role` rows. Boot does not scan the database.
A stored role that is no longer in `roles` is treated as unknown: every check denies. Ranks, tiers
and grants are not stored; changing them is code-only.

---

## 3. Pure rules (`src/rules.ts`)

No AdonisJS imports. Exposed on the `AccessControl` instance.

```ts
rank(role: string): number            // tuple index or map tier; -1 when unknown
can(role: string, key: string): boolean
permissionsFor(role: string): PermissionKey[]
assignableRoles(actorRole: string): Role[]
decideManagement(input: { actorRole: string; targetRole: string; isSelf: boolean }): RuleResult
decideAssignment(input: { actorRole: string; targetRole: string; nextRole: string; isSelf: boolean }): RuleResult
canAdministerIdentity(actorRoles: ReadonlyMap<ScopeKey, string>, targetRoles: ReadonlyMap<ScopeKey, string>, isSelf: boolean): boolean

type RuleResult = { allowed: true } | { allowed: false; code: AccessControlErrorCode }
```

The aliases `canManage` and `canAssign` return the same records and are deprecated in favour of
`decideManagement` and `decideAssignment`: a refusal record is truthy.

Definitions (`O` = owner role, `G(k)` = the set of roles granted key `k`: for a role name `r`, every
role with `rank >= rank(r)`; for `{ only: L }`, exactly the roles in `L`):

- `can(role, key)`: `key known && role ∈ G(key)`.
- `assignableRoles(actorRole)`: if `!can(actorRole, 'members:manage')` then `[]`; else every role with
  `rank <= rank(actorRole)`, excluding `O`.

### 3.1 Management truth table (`decideManagement`: change role target, change status, remove)

Evaluated in order; first match wins.

| #   | Condition                            | Result                 |
| --- | ------------------------------------ | ---------------------- |
| 1   | actor or target role unknown         | deny `UNKNOWN_ROLE`    |
| 2   | `isSelf`                             | deny `SELF_MANAGEMENT` |
| 3   | `!can(actorRole, 'members:manage')`  | deny `FORBIDDEN`       |
| 4   | `O` set and `targetRole === O`       | deny `OWNER_PROTECTED` |
| 5   | `rank(targetRole) > rank(actorRole)` | deny `RANK_TOO_LOW`    |
| 6   | otherwise                            | allow                  |

Equal rank is allowed (an admin may manage another admin; peers on one tier may manage each other).

### 3.2 Assignment (`decideAssignment`)

`decideManagement` first; then, in order:

| #   | Condition                          | Result                 |
| --- | ---------------------------------- | ---------------------- |
| 1   | `nextRole` unknown                 | deny `UNKNOWN_ROLE`    |
| 2   | `O` set and `nextRole === O`       | deny `OWNER_PROTECTED` |
| 3   | `rank(nextRole) > rank(actorRole)` | deny `RANK_TOO_LOW`    |
| 4   | otherwise                          | allow                  |

`add` calls `decideAssignment` with `targetRole = nextRole` and `isSelf = false`. The same
`decideManagement` rules run with the requested role as the target role.

### 3.3 Self operations

- Own role change and own status change: always `SELF_MANAGEMENT` (row 2).
- Leaving (`leave`): allowed for any non-owner; an owner gets `OWNER_PROTECTED`.
- No last-manager protection when `O` is unset. Documented in `docs/guide/rules.md`.

### 3.4 Identity predicate (`canAdministerIdentity`)

For password reset, session revocation and similar actions by one user on another.

1. `targetRoles.size === 0` → false.
2. `isSelf` → true.
3. For every `(scope, targetRole)` in `targetRoles`: actor must have an entry in `actorRoles` for that
   scope, and `decideManagement({ actorRole, targetRole, isSelf: false })` must allow. Any failure → false.
   (A target who is an owner anywhere can therefore only be administered by themselves.)
4. Otherwise true.

`actorRoles` contains the actor's **active** memberships; `targetRoles` contains **all** the target's
memberships, including suspended. Loading is done by `memberships.identityRoles(actorId, targetId,
trx)` (section 5.3). `assertCanAdministerIdentity` loads only the target's scopes, the only keys
the predicate reads.

---

## 4. Database

### 4.1 Migration stub (`stubs/make/migration/access_control_create_memberships.stub`)

Placeholders filled by `configure`: `{{ membershipsTable }}`, `{{ usersTable }}`, `{{ userKeyType }}`,
`{{ scopeTable }}`, `{{ scopeKeyType }}`.

```ts
export default class extends BaseSchema {
  protected tableName = '{{ membershipsTable }}'

  async up() {
    this.schema.createTable(this.tableName, (table) => {
      table.increments('id')
      // keyType mapping, identical to Account Kit's configure.ts:193-198:
      //   'integer' -> integer().unsigned()   'uuid' -> uuid()   'string' -> string(254)
      // bigInteger would break the MySQL foreign key against an increments() parent.
      table.<scopeKey>('scope_id').notNullable()
        .references('id').inTable('{{ scopeTable }}').onDelete('RESTRICT')
      table.<userKey>('user_id').notNullable()
        .references('id').inTable('{{ usersTable }}').onDelete('RESTRICT')
      table.string('role', 32).notNullable()
      table.string('status', 16).notNullable().defaultTo('active')
      table.timestamp('created_at', { useTz: true, precision: 3 }).notNullable()
      table.timestamp('updated_at', { useTz: true, precision: 3 }).notNullable()
      table.unique(['scope_id', 'user_id'], { indexName: '{{ membershipsTable }}_scope_user_unique' })
      table.index(['user_id'], '{{ membershipsTable }}_user_index')
      table.index(['scope_id', 'created_at', 'id'], '{{ membershipsTable }}_scope_page_index')
    })
  }

  async down() {
    this.schema.dropTable(this.tableName)
  }
}
```

- Table name defaults to `memberships` and is configurable (`membershipsTable`, `--memberships-table`),
  because apps may already have a `memberships` table; CapacityLens does. **[repo]** Column names are
  fixed. Adopting the package over an existing membership table is a documented app migration
  (`docs/guide/adopting.md`): create the package table, copy rows mapping the app's team column to
  `scope_id`, then switch. The scope and users tables must have an `id` primary key (the kit already requires this for users). **[repo]** `src/user_lock.ts:17`.
- **Foreign keys are `RESTRICT`, not `CASCADE` [decided].** A cascade would delete memberships without
  `onMembershipChanged` firing, leaving the app's audit trail incomplete. Apps remove memberships
  through the package first (5.4, 5.5); forgetting fails loudly with a foreign-key error instead of
  silently losing history.
- No database-specific owner index. One active owner per scope is enforced by the lock process in 4.2
  on every database (owner ruling: "We code for process, not DB choice").
- Timestamps are written in UTC through Luxon, matching the kit.

### 4.2 Lock process

Every operation that checks an invariant runs inside a kit `transaction()` (or a caller `trx` started by
it) and, before reading memberships:

1. **Locks user rows**: `lockRow(trx, config.users.table, id)` for the target user and, when there is
   one, the actor, in ascending key order. Every membership write locks its target user's row, so a
   user's set of memberships cannot change while that row is held.
2. **Locks the scope row**: `lockRow(trx, config.scope.table, scopeId)`, then on every database
   `trx.from(config.scope.table).select('id').where('id', scopeId).first()`; `undefined` →
   a refusal based on the operation. Trusted operations return `SCOPE_NOT_FOUND`, actor-authorised
   operations return `FORBIDDEN`, and `leave` returns `NOT_A_MEMBER`. On SQLite, `lockRow`
   verifies the kit's writer lock.
3. Re-reads the memberships it needs through `trx`; on MySQL with shared locks (below).
4. Checks, writes, calls `onMembershipChanged`, returns.

**Lock order [decided]:** kit user row (inviter, managing actor or deleting user) → kit invitation
row → package user rows (ascending) → scope rows (ascending) → membership rows. **[repo]** kit
`src/invitations.ts:173-175` ("Lock order: inviter, invitation, then whatever the application locks"),
`src/account_deletion.ts:22-31`. Re-locking a row already held in the same transaction is safe.
Scope deletion (5.5) is the one package operation that writes kit invitation rows: it locks the
member user rows, then deletes the scope's invitation rows, then locks the scope row. Every kit flow
that holds an invitation row already holds, or has just created, each package user row it then
locks (kit `src/invitations.ts:81`, `src/activation_claim.ts:25-27`), and a send, resend or revoke
locks its inviter or managing member first, so this order waits on them without a cycle. Deleting
after the scope lock would deadlock with an acceptance that holds the row and waits for the scope.
One race remains on MySQL: an operator reissue for the same address and scope locks no user and
deletes through the `(email, scope)` index while scope deletion deletes by primary key, so InnoDB
can roll one of the two back with a deadlock error. Nothing is lost; retry the transaction.

**Ascending** means code-unit order of `String(key)` for every multi-row lock sequence in this
package, for every key type (so integer keys sort as strings: `'10'` before `'9'`). This matches the
order Account Kit uses when it calls `onInvitationAccepted` per invitation (section 0),
provided serialized invitation scopes use their stored parent spelling.
Operations spanning several scopes (identity checks, account deletion) hold the user rows first, which
freezes those users' membership sets, then lock the scope rows they read, ascending.

`onMembershipChanged` runs after step 4's write, while these locks are held; it must not lock or write
other users' rows or Account Kit tables, which sit earlier in the lock order.

**Current reads on MySQL [decided].** A caller `trx` from `db.transaction()` runs at InnoDB's
default repeatable read, where a plain read returns the snapshot of the transaction's first read
even after the locks above are granted. Account Kit's runner uses read committed, but the package
cannot tell where a MySQL transaction came from: the kit tracks only SQLite writer transactions.
So on MySQL the reads that decide a rule after the locks are shared locking reads
(`currentRead`, `src/locks.ts`), which InnoDB answers from the latest committed rows: the scope
check of step 2, the actor and target membership reads, and the re-reads of `identityRoles` and
`assertCanAdministerIdentity` (5.3), `prepareAccountDeletion` (5.4) and `removeAllForScope` (5.5).
`identityRoles` reads both users' memberships without locks, locks their scopes, re-reads them,
and returns `CONFLICT` when the set of scopes changed; `assertCanAdministerIdentity` does the same
for the target's memberships only. `identityRoles`, `assertCanAdministerIdentity` and
`prepareAccountDeletion` also return `CONFLICT`, not `SCOPE_NOT_FOUND`, when a scope they read
before the locks no longer exists. Three reads stay plain: the empty-scope check of
`createFirstMember`, `grant` and `acceptInvitation`, the duplicate check before an insert (the
unique `(scope_id, user_id)` index refuses a duplicate anyway) and the `listForScope` page.
Under repeatable read a locking read of a missing row or an empty range also locks the index gap,
and two transactions that hold the same gap and then insert into it deadlock. Measured on MySQL 8 with `db.transaction()`,
concurrent new teams, and new members of neighbouring scopes, failed with `ER_LOCK_DEADLOCK` in
about half of the pairs when those reads locked, and never when they were plain;
`tests/memberships_concurrency.spec.ts` keeps them plain. The shared locks
come after the user and scope locks, on membership rows, the last entry of the lock order. Every
package writer of a membership row holds that row's scope lock first, and under read committed
InnoDB takes no gap locks for these reads, so in the kit runner a shared lock never waits on a
writer that waits for it. PostgreSQL and SQLite keep plain reads; the `identityRoles` and
`assertCanAdministerIdentity` re-reads run on every database.

On SQLite, `TransactionManager.lockRow` verifies that the kit runner holds the writer lock. The
packed consumer tests a cross-user membership write with the `trx` supplied by
`authentication.withCurrent` using one process, one database file and a one-connection pool.

### 4.3 Transactions

- Membership writes and `listForScope` accept `trx?: Trx`. Without it, they run in Account Kit's
  `TransactionManager.run(fn)`. Pass a transaction from that API or an Account Kit hook. The
  manager checks for the shared writer lock on SQLite.
- Tests and `examples/consumer` create, on every database, the kit's `account_transaction_lock` table
  (row id 1, version 0, from the kit's stub), a users table and a scope table with `id` primary keys
  for each key type under test (`tests/helpers/schema.ts`). The kit runner throws without the lock row.
- The kit runner owns SQLite busy retries. Each attempt resolves stored key spellings from the original
  normalised inputs. Committed work is never replayed.
- Network, mail and other side effects are never performed inside these transactions.
- The tested SQLite exception: a caller `trx` from `authentication.withCurrent` may carry
  cross-user membership writes in the configuration of section 4.2; the package still locks in the
  section 4.2 order and leaves commit and rollback to the caller.

---

## 5. Membership service (`src/memberships.ts`)

Resolved from the container as `access_control.manager` (`app.container.make('access_control.manager')`); exposes
`memberships` plus the pure rules.

### 5.1 Types

```ts
export type ScopeKey = number | string
export type UserKey = number | string
export type MembershipStatus = 'active' | 'suspended'

export interface Membership {
  scopeId: ScopeKey
  userId: UserKey
  role: string
  status: MembershipStatus
  createdAt: DateTime
  updatedAt: DateTime
}

export interface Actor {
  id: UserKey
}

export type MembershipChange<Role extends string> =
  | { type: 'membership.added'; scopeId: ScopeKey; userId: UserKey; actorId: UserKey; role: Role }
  | { type: 'membership.first_member'; scopeId: ScopeKey; userId: UserKey; role: Role }
  | {
      type: 'membership.invitation_accepted'
      scopeId: ScopeKey
      userId: UserKey
      role: Role
      invitationId: number
    }
  | {
      type: 'membership.role_changed'
      scopeId: ScopeKey
      userId: UserKey
      actorId: UserKey
      from: Role
      to: Role
    }
  | {
      type: 'membership.status_changed'
      scopeId: ScopeKey
      userId: UserKey
      actorId: UserKey
      from: MembershipStatus
      to: MembershipStatus
    }
  | {
      type: 'membership.removed'
      scopeId: ScopeKey
      userId: UserKey
      actorId: UserKey | null
      role: Role
      reason: 'removed' | 'scope_deleted' | 'account_deleted'
    }
  | { type: 'membership.left'; scopeId: ScopeKey; userId: UserKey; role: Role }
  | { type: 'membership.granted'; scopeId: ScopeKey; userId: UserKey; role: Role }
  | {
      type: 'membership.ownership_transferred'
      scopeId: ScopeKey
      fromUserId: UserKey
      toUserId: UserKey
      demotedTo: Role
    }

export interface MembershipPage {
  items: Membership[]
  nextCursor: string | null
}
```

Keys are normalised on read: `keyType: 'integer'` → JS number (throw `INVALID_INPUT` if not a safe
positive integer); `'uuid'` → lower-case string matching the UUID pattern (else `INVALID_INPUT`);
`'string'` → string of 1-254 characters. For string keys, ordinary reads and writes use a matching parent row's stored spelling under
that parent's collation, or the supplied spelling if no parent matches. A serialized invitation
scope must exactly equal the stored string parent spelling before acceptance locks its scope;
otherwise a matching alias is `INVALID_INPUT` and a missing parent is `SCOPE_NOT_FOUND`.

### 5.2 Ordinary operations (actor-authorized)

For each write (`add`, `changeRole`, `setStatus`, `remove`, `leave`, `transferOwnership`):
run in a transaction (4.3) → locks (4.2) → load the actor's membership in that scope
through `trx`; missing or suspended → `FORBIDDEN` → apply `decideManagement`/`decideAssignment` rows that depend only
on the actor (unknown actor role, `members:manage`) → only then check the target's existence (so a
non-manager cannot probe membership by 404 versus 403) → remaining rule rows → write → event → return.

| Method              | Input                                       | Rule                                                                                                                                                                             | Result                                     | Event                                                         |
| ------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------- |
| `find`              | `scopeId, userId, trx?`                     | none (no lock, plain read)                                                                                                                                                       | `Membership \| null`                       | none                                                          |
| `listForUser`       | `userId, trx?`                              | none (no lock)                                                                                                                                                                   | `Membership[]` ordered by `created_at, id` | none                                                          |
| `listForUsers`      | `userIds, { status?, trx? }`                | none (no lock); `status` is `'all'` (default) or `'active'`, else `INVALID_INPUT`                                                                                                | `Map` of each ID to its `Membership[]`     | none                                                          |
| `listForScope`      | `{ actor, scopeId, cursor?, limit?, trx? }` | actor `can('members:list')`                                                                                                                                                      | `MembershipPage`                           | none                                                          |
| `add`               | `{ actor, scopeId, userId, role, trx? }`    | `decideAssignment` (3.2); after locking, `trx.from(users.table).select('id').where('id', userId).first()` is `undefined` → `USER_NOT_FOUND`; already a member → `ALREADY_MEMBER` | `Membership`                               | `membership.added`                                            |
| `changeRole`        | `{ actor, scopeId, userId, role, trx? }`    | target must exist (`NOT_A_MEMBER`); `decideAssignment`                                                                                                                           | `Membership`                               | `membership.role_changed` (skip write and event if unchanged) |
| `setStatus`         | `{ actor, scopeId, userId, status, trx? }`  | target exists; `decideManagement`                                                                                                                                                | `Membership`                               | `membership.status_changed` (skip if unchanged)               |
| `remove`            | `{ actor, scopeId, userId, trx? }`          | target exists; `decideManagement`                                                                                                                                                | `void`                                     | `membership.removed` (`reason: 'removed'`)                    |
| `leave`             | `{ scopeId, userId, trx? }`                 | member exists; owner → `OWNER_PROTECTED`                                                                                                                                         | `void`                                     | `membership.left`                                             |
| `transferOwnership` | `{ actor, scopeId, toUserId, trx? }`        | `O` unset → `OWNER_DISABLED`; actor not the active `O` → `FORBIDDEN`; target is actor → `SELF_MANAGEMENT`; target missing → `NOT_A_MEMBER`; target suspended → `INVALID_INPUT`   | `void`                                     | `membership.ownership_transferred`                            |

- `listForScope`: `limit` default 25, max 100; ordered by `created_at asc, id asc`; cursor is
  base64url JSON `[createdAt, id]` like the kit's invitation cursor **[repo]**
  `src/invitation_cursor.ts:11`. Millisecond timestamps go through the kit's
  `sqlTimestamp`/`readTimestamp`. An unreadable cursor timestamp returns `INVALID_INPUT`.
  On SQLite, ordering and the cursor compare `strftime('%Y-%m-%dT%H:%M:%fZ', created_at)`, so
  rows written as `yyyy-MM-dd HH:mm:ss` and as ISO 8601 page by instant; `listForUser` orders
  the same way.
  In a single transaction it locks the actor's user row and the scope row, in that order, then
  checks the actor's membership and reads the page. A missing scope returns `FORBIDDEN`.
- `leave` does not require the leaving member to be active; a suspended member may leave. Route `leave`
  without the scope middleware, which refuses suspended members.
- `transferOwnership` demotes the old owner to `ownerDemotedTo` (default: the only role on the
  highest rank below `O`; for a tuple, `roles[roles.length - 2]`) and sets the new owner's role to
  `O`, in the same transaction.

### 5.3 Trusted operations (no actor)

| Method                        | Input                                                         | Checks                                                                                                                                                                                                                                       | Event                            |
| ----------------------------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `createFirstMember`           | `{ scopeId, userId, role?, trx? }`                            | scope locked; any membership exists → `SCOPE_NOT_EMPTY`. When `O` set: role is `O` (passing another role → `INVALID_INPUT`). When unset: `role` required and must satisfy `can(role, 'members:manage')`, else `INVALID_INPUT`.               | `membership.first_member`        |
| `acceptInvitation`            | `{ scopeId, userId, role, invitationId, trx }` (trx required) | scope locked; role known and not `O` else `INVALID_INPUT`; existing membership → `ALREADY_MEMBER`                                                                                                                                            | `membership.invitation_accepted` |
| `grant`                       | `{ scopeId, userId, role, trx }` (trx required)               | scope locked; role known and not `O` else `INVALID_INPUT`; missing user row → `USER_NOT_FOUND`; existing membership → `ALREADY_MEMBER`. For a membership the application authorised itself (admission, eligibility); no actor, no invitation | `membership.granted`             |
| `identityRoles`               | `{ actorId, targetId, trx? }`                                 | locks both user rows ascending (freezing both membership sets), reads memberships, locks the scope rows of both maps' union, ascending, re-reads (changed scopes → `CONFLICT`); returns `{ actorRoles, targetRoles }` per 3.4                | none                             |
| `assertCanAdministerIdentity` | `{ actorId, targetId, trx? }`                                 | locks both user rows ascending, then only the target's scope rows; re-reads the target's memberships (changed scopes → `CONFLICT`) and the actor's in those scopes; `canAdministerIdentity` false → `FORBIDDEN`                              | none                             |

These are server-only. They are on the service but documented as "do not expose to request input
without your own checks".

`assertCanAdministerIdentity` runs in its own transaction immediately **before** the Account Kit
operation it guards (password reset request, session revocation). Kit operations open their own
transactions and may send mail, so they cannot run inside the package's. The guarantee covers the
check only, not the gap between check and kit operation; this is documented.

### 5.4 Account deletion support

`memberships.prepareAccountDeletion({ userId, trx })`, called by the kit's deleting hook:

1. The user row is already locked by the kit; read the user's memberships through `trx`.
2. Lock those scope rows ascending; a scope deleted since step 1 is `CONFLICT`. If there are no
   scope rows, lock the user row again through the transaction runner, which verifies the writer
   lock on the SQLite drivers Account Kit checks (`better-sqlite3` and `sqlite3`).
3. Re-read the memberships through `trx` (on MySQL with shared locks, 4.2). If the user holds `O`
   in any scope, including while suspended, return `LAST_OWNER`.
4. Otherwise delete every membership of the user, emitting `membership.removed` with
   `actorId: null, reason: 'account_deleted'` for each, so the kit's user delete then passes the
   `RESTRICT` foreign key.

### 5.5 Scope deletion support

`memberships.removeAllForScope({ scopeId, actor?, trx })`, which the app calls in the same transaction
immediately before deleting its scope row:

1. Keep the lock order (users before scopes): read the scope's member ids without locking, lock
   those user rows ascending, lock the scope row, then re-read the members through `trx`. If the
   member set differs, throw `E_ACCESS_CONTROL_CONFLICT` (409) without locking any further rows; the
   app retries the whole transaction.
   Between the user locks and the scope lock, delete the scope's pending Account Kit invitations
   (the `account_invitations` rows whose `scope` is the stored key text): select their ids without
   locking, then delete by id. Skip this when the table or its `scope` column is not installed. The
   kit emits no `invitation.revoked` notification for them. Without this, a scope created later
   with the same key would admit the deleted scope's invitees, and an address's other invitations
   would fail with it.
2. Delete every membership, emitting `membership.removed` with `reason: 'scope_deleted'` and
   `actorId` from `actor` (or null).
3. Authorization of who may delete a team is the app's; the package does not check it.

### 5.6 Export support

`memberships.exportFor({ userId, trx })` returns
`{ memberships: Array<{ scopeId; role; status; createdAt: string; updatedAt: string }> }` with ISO
timestamps.

---

## 6. Errors (`src/errors.ts`)

Each code identifies a concrete AdonisJS exception class with static code, status and fallback
message. Throw the class exported by `src/errors.ts` under that code. Applications import the
`errors` namespace from the root package and check the class or the code.

Invalid application configuration or a missing required transaction raises AdonisJS
`InvalidArgumentsException`. A service accessed before initialization raises `RuntimeException`.

| Code                               | HTTP | Message                                                                                 | Thrown when                                                                                                        |
| ---------------------------------- | ---- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `E_ACCESS_CONTROL_FORBIDDEN`       | 403  | You do not have permission to do that.                                                  | an actor-authorised operation has a missing scope, or the actor lacks the required active membership or permission |
| `E_ACCESS_CONTROL_NOT_A_MEMBER`    | 404  | That person is not a member of this team.                                               | the target membership is missing, or `leave` finds the scope missing                                               |
| `E_ACCESS_CONTROL_USER_NOT_FOUND`  | 404  | That person does not exist.                                                             | `add` for a missing users row                                                                                      |
| `E_ACCESS_CONTROL_ALREADY_MEMBER`  | 409  | That person is already a member of this team.                                           | add or accept on an existing membership                                                                            |
| `E_ACCESS_CONTROL_UNKNOWN_ROLE`    | 422  | That role does not exist.                                                               | a role outside the configured roles                                                                                |
| `E_ACCESS_CONTROL_RANK_TOO_LOW`    | 403  | You cannot manage someone with a higher role.                                           | rank rules                                                                                                         |
| `E_ACCESS_CONTROL_OWNER_PROTECTED` | 409  | The owner cannot be changed, suspended or removed except through an ownership transfer. | owner targeted, assigned, or leaving                                                                               |
| `E_ACCESS_CONTROL_SELF_MANAGEMENT` | 409  | You cannot change your own role or status.                                              | self role or status change; transfer to self                                                                       |
| `E_ACCESS_CONTROL_OWNER_DISABLED`  | 409  | This application has no owner role.                                                     | transfer without `ownerRole`                                                                                       |
| `E_ACCESS_CONTROL_LAST_OWNER`      | 409  | Transfer ownership before deleting this account.                                        | account deletion while owner                                                                                       |
| `E_ACCESS_CONTROL_SCOPE_NOT_EMPTY` | 409  | This team already has members.                                                          | `createFirstMember` on a non-empty scope                                                                           |
| `E_ACCESS_CONTROL_SCOPE_NOT_FOUND` | 404  | That team does not exist.                                                               | a trusted operation finds the scope row missing                                                                    |
| `E_ACCESS_CONTROL_INVALID_INPUT`   | 422  | The request is not valid.                                                               | malformed keys, bad trusted-op input, transfer to a suspended member                                               |
| `E_ACCESS_CONTROL_INVALID_CONFIG`  | 500  | The access-control configuration is not valid.                                          | invalid stored membership role, status or timestamp                                                                |
| `E_ACCESS_CONTROL_CONFLICT`        | 409  | The team changed while it was being deleted. Try again.                                 | `removeAllForScope`, `identityRoles` or `prepareAccountDeletion`: a member set changed between read and lock       |

Elsewhere in this spec, codes are written without the `E_ACCESS_CONTROL_` prefix for brevity. The
scope middleware's refusals use `FORBIDDEN`.

**Language (1.2):** Each package exception implements `handle(error, ctx)`: the message is
`ctx.i18n.t('errors.<code>', {}, <English message>)` when `ctx.i18n` exists, otherwise the English
message. It sets the exception's status and `Cache-Control: no-store`, then
`ctx.response.json({ errors: [{ code, message }] })` (Masquerade's shape; no content negotiation). The
package ships no translations. `docs/reference/errors.md` lists every code with its English message.

## 7. Scope middleware (`./middleware`)

```ts
export interface ScopeMiddlewareOptions {
  /** Default: (ctx) => ctx.params.scopeId */
  resolveScope?: (ctx: HttpContext) => unknown
}

/** Default export, registered as named middleware `scope`: `middleware.scope()` in routes. */
export default class ScopeMiddleware {
  handle(ctx: HttpContext, next: NextFn, options?: ScopeMiddlewareOptions): Promise<unknown>
}

/** Same behaviour for `.use(scopeMiddleware(options))`. */
export function scopeMiddleware(
  options?: ScopeMiddlewareOptions
): (ctx: HttpContext, next: NextFn) => Promise<unknown>
```

- Runs after Account Kit's `ManagedAccountMiddleware` or Account Admission's admission middleware.
  Both use the configured guard and check the credential revision. The admission middleware also
  checks admission. Register `scope` as named middleware and apply it per route or route group.
- Clears any previous `ctx.membership` at entry. Reads `ctx.auth.user`, which the authentication
  guard sets. No user → `FORBIDDEN`.
- Normalises the scope key (5.1); malformed → `FORBIDDEN` (do not reveal existence).
- Loads the membership without locking. Missing or `suspended` → `FORBIDDEN`.
- Sets `ctx.membership: Membership` (module augmentation on `HttpContext` declares
  `membership?: Membership | null`).
- No caching across requests.
- Docs note: under Masquerade the effective guard is the business guard, so `ctx.auth.user`, the
  membership and the Bouncer subject are the same customer. **[repo]**
  `oss-adonisjs-masquerade/README.md:36-44`.

---

## 8. Bouncer integration (`src/abilities.ts`)

```ts
ac.abilities(resolve: () => Membership | null | undefined): Record<PermissionKey, BouncerAbility<{ id: UserKey }>>
// Any app user model with an `id` narrows correctly under Bouncer's NarrowAbilitiesForAUser.
```

- One ability per permission key, named exactly by the key (`project:write`).
- Each ability, when executed with Bouncer's subject `user`:
  1. `m = resolve()`; if `!m` → false.
  2. `m.status !== 'active'` → false.
  3. `String(m.userId) !== String(user.id)` → false; with `users.keyType: 'uuid'` both sides are
     lower-cased first.
  4. return `can(m.role, key)`.
- Guests: Bouncer's default (`allowGuest: false`) denies without calling the ability.
- The resolver is read on every execution (lazy), never captured at construction.

App wiring (documented; `configure` prints it, does not edit the file):

```ts
// app/middleware/initialize_bouncer_middleware.ts
import accessControl from '@kevinjohn/adonisjs-access-control/services/main'

ctx.bouncer = new Bouncer(
  () => ctx.auth.user || null,
  { ...abilities, ...accessControl.abilities(() => ctx.membership) },
  policies
).setContainerResolver(ctx.containerResolver)

declare module '@adonisjs/core/http' {
  export interface HttpContext {
    bouncer: Bouncer<
      Exclude<HttpContext['auth']['user'], undefined>,
      typeof abilities & ReturnType<typeof accessControl.abilities>,
      typeof policies
    >
  }
}
```

Usage: `await bouncer.authorize('project:write')`, `await bouncer.allows('members:manage')`, Edge
`@can('project:write')`.

---

## 9. Account Kit callbacks (`./account-kit`)

```ts
export function accessControlKitCallbacks(options?: {
  /** Existing app callback to run after the package's, in the same transaction. */
  onInvitationAccepted?: AccountKitConfig['onInvitationAccepted']
  /** Required denies authorization if the admission provider is absent. */
  admission?: 'required' | 'optional' | false
}): {
  authorize: Required<
    Pick<AuthorizationCallbacks, 'invite' | 'manageInvitation' | 'listInvitations'>
  >
  onInvitationAccepted: NonNullable<AccountKitConfig['onInvitationAccepted']>
  onAccountDeletingTransaction: NonNullable<AccountKitConfig['onAccountDeletingTransaction']>
  exportAccountData: NonNullable<AccountKitConfig['exportAccountData']>
}
```

Behaviour:

| Callback                                                 | Behaviour                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authorize.invite(actor, role, context)`                 | Never locks: reads through `context.trx` without `forUpdate`. False if `context.scope` is null or malformed, `role` unknown or `O`, actor not admitted (when admission is enabled), actor lacks an active membership with `invitations:manage` in that scope, or `rank(role) > rank(actorRole)`. Uses `context.trx` when present (the kit's in-transaction recheck), otherwise a plain read. |
| `authorize.manageInvitation(actor, invitation, context)` | same checks against `invitation.scope` and `invitation.role`                                                                                                                                                                                                                                                                                                                                 |
| `authorize.listInvitations(actor, context)`              | false if `context.scope` is null; else actor admitted and has an active membership with `invitations:manage` in that scope                                                                                                                                                                                                                                                                   |
| `onInvitationAccepted(user, invitation, trx)`            | For a set scope, call `acceptInvitation({ scopeId: invitation.scope, userId: user.id, role: invitation.role, invitationId: invitation.id, trx })`; then the app callback if given                                                                                                                                                                                                            |
| `onAccountDeletingTransaction(user, trx)`                | `memberships.prepareAccountDeletion({ userId: user.id, trx })` (5.4)                                                                                                                                                                                                                                                                                                                         |
| `exportAccountData(user, trx)`                           | `memberships.exportFor({ userId: user.id, trx })`                                                                                                                                                                                                                                                                                                                                            |

- All `authorize.*` callbacks only read (through `context.trx` when given, never `forUpdate`); they
  never lock rows inside the kit's transaction.
- The callbacks are created in `config/account_kit.ts`, before providers boot, so they resolve
  `AccessControl` lazily on every call (`app.container.make('access_control.manager')`), never at creation.
- The Account Admission package registers the `admission` binding. `'required'` denies authorization
  if the binding is absent at call time. `'optional'` and an omitted option allow the
  membership and role checks to suffice if the binding is absent. Both modes use
  `AccountAdmission.isAdmitted(userId, trx)` when the binding exists. `false` skips that check.
  Invalid values throw `InvalidArgumentsException` when creating the callbacks.
- **Acceptance failures fail the whole acceptance [decided].** `acceptInvitation` errors
  (`SCOPE_NOT_FOUND` for a deleted team, `UNKNOWN_ROLE`/`INVALID_INPUT` for a renamed or owner role,
  `ALREADY_MEMBER`) propagate and roll back the kit's acceptance transaction, matching #768's proposal.
  Silently skipping would hide a data-path error. Apps that prefer to skip wrap the callback.
- With admission evidence enabled, the app composes
  `onInvitationAccepted: withInvitationEvidence(callbacks.onInvitationAccepted)`. Import the helper
  from `@kevinjohn/adonisjs-account-admission`.
- `onInvitationAccepted` also fires from `src/invitation_match.ts` (social registration, activation,
  a reset that confirms a never-confirmed account) **[repo]**; behaviour is identical on every path.
- If the app already has `exportAccountData`, it merges the package's object into its own; documented.
- Invitations are stored grants: acceptance does not re-check the inviter.

Wiring example in `docs/guide/account-kit.md`:

```ts
const kitCallbacks = accessControlKitCallbacks()
export default defineConfig({
  // ...
  authorize: kitCallbacks.authorize,
  onInvitationAccepted: kitCallbacks.onInvitationAccepted,
  onAccountDeletingTransaction: kitCallbacks.onAccountDeletingTransaction,
  exportAccountData: kitCallbacks.exportAccountData,
})
```

---

## 10. Client membership summary (`src/client_membership.ts`)

```ts
ac.buildClientMembership(membership: Membership | null): ClientMembershipSummary | null

export interface ClientMembershipSummary<Role extends string = string, Key extends string = string> {
  scopeId: string
  role: Role
  permissions: Key[]
  assignableRoles: Role[]
}
```

- `null` in → `null` out. Suspended membership → `null`.
- `scopeId` is always a string in the payload.
- `./types` re-exports `ClientMembershipSummary`, plus `RoleOf<typeof config>` and `PermissionKeyOf<...>` helpers,
  type-only.

---

## 11. `configure` command

`node ace configure @kevinjohn/adonisjs-access-control --scope-table=teams [--scope-id-type=integer]
[--users-table=users] [--user-id-type=integer] [--memberships-table=memberships] [--migration-directory=database/migrations]`.
Flags are authoritative; a missing scope table prompts only in an interactive terminal.

1. Fail with a clear message if `account_kit.ts` is missing in `app.configPath()`, or `--scope-table` is missing in unattended use, or a
   table name or id type is invalid.
2. Write `app.configPath('access_control.ts')` from `stubs/config/access_control.stub` (the 2.1 example with the flag values),
   always including `membershipsTable: '<value>'` (default `'memberships'`).
3. Publish `<timestamp>_access_control_create_memberships.ts` in the selected directory (default
   `app.migrationsPath()`). New numeric prefixes must sort after existing numeric prefixes there.
   Refuse a missing predecessor of an existing successor and preserve applied history. Lucid's
   ordering between separate migration directories is owned by the application.
4. Register `@kevinjohn/adonisjs-access-control/access_control_provider` in `adonisrc.ts`.
5. Register named middleware `scope` → `@kevinjohn/adonisjs-access-control/middleware` in
   `start/kernel.ts` (`codemods.registerMiddleware('named', ...)`).
6. Print the Bouncer initializer change (section 8) and the Account Kit config change (section 9).
7. Idempotent: existing files are skipped with a message; never overwritten.

## 12. Milestones

Each milestone is one pull request, passes the gate, and lists its tests by name.

| #   | Scope                                                                                                                                                                                         | Done when                                                                                                                         |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| M0  | Scaffold the repository from the template (section 1): every file in 1.3-1.10, empty exports, this spec moved to `docs/maintainers/design/spec-access-control.md`, requirement ledger started | `pnpm check --full` green; CI green on SQLite, PostgreSQL and MySQL; `test:built-exports` covers every subpath in 1.7; docs build |
| M1  | `defineAccessControl`, validation (2.3), types, `src/rules.ts` (section 3)                                                                                                                    | unit tests below for 2.3 and every row of 3.1, 3.2, 3.4                                                                           |
| M2  | Migration stub, lock process (4.2), service (section 5), errors (section 6)                                                                                                                   | requires prerequisite 0.2; DB tests below pass on SQLite, PG, MySQL                                                               |
| M3  | Scope middleware (7), abilities (8), services/main, client membership summary (10)                                                                                                            | requires prerequisite 0.3; integration tests below                                                                                |
| M4  | Account Kit callbacks (9)                                                                                                                                                                     | requires #768 and the transaction export; tests below                                                                             |
| M5  | `configure` (11), `access-control:doctor` (17.2), docs (14, 17)                                                                                                                               | configure and doctor tests on a fresh app; docs reviewed                                                                          |

### Tests (minimum, by milestone)

- **M1:** each validation failure in 2.3 throws; `can` per key per role; `assignableRoles` with and
  without `O`; every row of tables 3.1 and 3.2 including first-match order; identity predicate: empty
  target false, self with non-empty true, self with empty false, missing actor scope false, suspended
  target scope counts, admin-on-owner denied.
- **M2:** unique `(scope_id, user_id)`; `add` happy path and each error; `changeRole`/`setStatus`/
  `remove`/`leave` happy paths and errors; unchanged role/status writes nothing and emits nothing;
  `transferOwnership` demotes to `ownerDemotedTo` atomically (failure mid-way rolls back both);
  `onMembershipChanged` throwing rolls back the write; **concurrent `createFirstMember` on an empty
  scope: exactly one succeeds**; concurrent `remove` of two admins by each other: at most one succeeds;
  concurrent `transferOwnership` twice, and transfer versus remove: exactly one active owner remains;
  each `transferOwnership` error code; `add` for a missing user → `USER_NOT_FOUND`; non-manager gets 403,
  not 404, for a missing target; `identityRoles` maps (actor active only, target includes suspended);
  `assertCanAdministerIdentity` allowed and `FORBIDDEN`; a stored role outside the configured roles → `can` false,
  `decideManagement` `UNKNOWN_ROLE`; `SCOPE_NOT_FOUND`; cursor paging across equal `created_at`;
  caller-supplied `trx` path and package-owned path both covered; deleting a scope or user row with
  memberships still present fails on the `RESTRICT` key; `removeAllForScope` emits one
  `scope_deleted` event per membership and the scope row then deletes; custom `membershipsTable`.
- **M3:** Bouncer: editor allows `project:write`, denies `project:archive`; membership set after
  Bouncer construction is seen; no membership denies; suspended denies; abilities reused with another
  subject deny; guest denies; concurrent requests in different scopes isolated; app abilities still
  work; `authorize` throws 403; Edge `can`/`cannot` with colon keys. Middleware: non-member 403,
  suspended 403, malformed scope 403, member sets `ctx.membership`; route without middleware has no
  membership; **kit middleware only (no `middleware.auth()`)**: member request sets `ctx.membership` and
  `bouncer.allows` works; named `middleware.scope()` and `.use(scopeMiddleware())` behave the same; a
  stored role outside the configured roles → 403. Payload: null, suspended, editor shapes.
- **M4:** invite allowed/denied per rule and per admission state; manage and list per scope; one
  address invited to two scopes accepted once → two memberships (scope locks and events in ascending
  `String(scope)` order); acceptance via `invitation_match`
  path; null-scope invitation ignored; acceptance with a deleted scope, a renamed role and an existing
  membership each fail the whole acceptance (no user created); deletion refused for an active owner,
  allowed otherwise with one `account_deleted` event per membership and the user row deleted; export shape; composition with `withInvitationEvidence`; callbacks
  created before the provider boots still work; an absent provider denies required admission and
  allows optional admission to rely on membership and role checks.
- **M5:** configure on a fresh AdonisJS app with Account Kit writes every file, re-run is a no-op; the
  generated migration runs on SQLite, PostgreSQL and MySQL against `increments()` parents, and for
  `uuid` and `string` key types.

---

## 13. Bouncer spike result (2026-11-05)

Throwaway code in `/tmp/ac-spike/` (`spike.ts`, `types_check.ts`) against `@adonisjs/bouncer` 4.0.1
as installed in CapacityLens. **[repo]**

- 11/11 runtime checks pass: the cases listed for M3 above.
- Mutation 1 (remove the subject id check): the "reused with another subject" check fails.
- Mutation 2 (resolve the membership eagerly at construction): lazy, isolation, editor and Edge checks
  fail.
- Type check: generated `resource:operation` keys merge with app abilities in `new Bouncer<User, typeof
all>`; an unknown key (`project:delete`) fails to compile (`@ts-expect-error` removed → `tsc` exit 2).
- Edge's `bouncer.can('project.write')` throws `Invalid bouncer policy "'project'"` because it splits on
  `.`; this is why keys use `:`.
- Bouncer memoises the resolved user per instance but calls ability functions on every check, so a
  per-request resolver closure is enough; no async local storage, no WeakMap, no rebuild of
  `ctx.bouncer`.

## 14. Documentation (M5)

Layout per 1.9. `README.md` (what, install, 10-line quick start, Tested against table), `README-AGENTS.md`,
`docs/reference/errors.md`, `docs/guide/`:
`setup.md`, `roles.md` (config, keys, deployment contract), `rules.md` (truth tables in prose,
no last-manager guarantee), `memberships.md` (service API, trusted operations warning, events),
`bouncer.md` (wiring, Edge), `account-kit.md` (callbacks, admission, evidence composition),
`client.md` (payload, type-only imports). Original wording and examples only; nothing copied from
AdonisJS Plus docs.

## 15. Out of scope for v1

Custom or runtime roles; roles table; several roles per member; record-level rules; attribute-based
rules; admin UI; per-scope rate limits; scope CRUD; shipped translations; permission key aliases or
inactive keys; access-token narrowing; inviting existing accounts into another scope; join-scope
flow; configurable membership column names.

## 16. Review record

An independent high-effort review of this spec on 2026-11-05 found 24 findings (3 P1, 13 P2, 8 P3), all applied.
P1s: Account Kit middleware does not set `ctx.auth.user` (now prerequisite 0.3); `bigInteger` keys
break MySQL foreign keys (now the kit's `integer | string | uuid` mapping); acceptance failure policy
was unstated (now whole-acceptance failure). Notable P2s: user-row locks freeze membership sets for
identity and deletion checks (4.2); identity checks run before, not around, kit operations (5.3);
named middleware needs a class default export (7); callbacks resolve services lazily (9); configure
uses flags (11); prefixed error codes (6).

A second independent review on 2026-11-05 (section 1, the post-review changes and the Account Kit
prerequisites): 16 findings (3 P1, 9 P2, 4 P3), all applied. P1s: the root export lacked `configure`
and `stubsRoot`; copied `bin/test_consumer.ts` needed excluded helpers; docs build inputs were missing
from the manifest. Notable P2s: a deadlock in scope deletion's retry; multi-scope acceptance lock order
(now pinned on #768); the kit's real lock order; error response shape; missing `luxon`; test schema
fixtures. Section 17 (change over time) was added after this review and has not been reviewed.

## 17. Change over time [decided]

### 17.1 The package's own schema

- **Released migration bodies are immutable.** A template destination directive may move the
  generated file during configure. Schema
  changes ship as **new, additive** stubs.
- Every stub has a stable name: `access_control_create_memberships` for v0.1 (the package prefix
  keeps the published file name clear of an app's own `create_memberships` migration); later ones
  `access_control_<YYYYMMDD>_<change>` (e.g. `access_control_20270115_add_membership_note`).
- `stubs/make/migration/released.json` records `{ name, bodySha256 }` for every released stub.
  Configure checks the recorded SHA-256 against each stub body before writing files.
  `tests/migration_stubs.spec.ts` also verifies the released manifest.
  Adding a stub to a release adds its entry in the release PR.
- `configure` publishes every stub whose stable name is not already present (matched by file-name
  suffix in the selected migration directory) and never rewrites an existing file. Re-running `configure` after
  an upgrade is how an app receives new migrations.
- The changelog gets a `### Migrations` subsection for any release that adds a stub, naming the stub
  and what it does.
- A change that cannot be additive (dropping or renaming a column) is a breaking release (17.4) with
  explicit data-migration steps in the changelog.

### 17.2 `node ace access-control:doctor`

Read-only consistency check for the database against the config. Run it before and after any role,
owner or package upgrade.

```
node ace access-control:doctor [--scope=<id>] [--json]
```

Checks, each reported with a count and up to 20 sample ids (ids only, never names or emails):

1. The memberships table exists with the expected columns.
2. Memberships whose `role` is not in `roles` (renamed or removed roles).
3. Memberships whose `status` is not `active` or `suspended`.
4. When `ownerRole` is set: scopes with members but no active owner; scopes with more than one active
   owner; owner rows whose status is not `active` (`suspended_owner`).
5. Memberships whose `scope_id` or `user_id` has no matching row (possible only if the app's foreign
   keys are missing).
6. The installed Account Kit version matches the package's exact peer version.
7. The membership table has a unique scope/user pair and separate restrictive foreign keys to
   the configured scope and user tables. These checks apply to the entire table when `--scope`
   is given. A missing structural guarantee reports a count of 1 and no sample ids.
8. Memberships whose `scope_id` or `user_id` is not a valid key of the configured key type
   (`invalid_key`), read with the membership service's row reader; each row counts once.
9. On SQLite: memberships whose readable `created_at` is not text, or that SQLite's date functions
   cannot read, so paging by instant cannot place them (`timestamp_format`).
10. Unexpired scoped Account Kit invitations whose role is not a configured non-owner role
    (`invitation_unknown_role`); 0 when the kit's invitations table is not installed.
11. Unexpired scoped Account Kit invitations whose scope has no row, or is not spelled exactly as
    the stored scope key (`orphan_invitation`); 0 when the kit's invitations table is not
    installed.
12. Account Kit's `password_reset_tokens.tokenable_id` references the configured users table
    (`users_table_mismatch`, the other tables in `sampleIds`); 0 when the kit's table is not
    installed. It applies to the whole database when `--scope` is given.

Exit code `0` when clean, `1` when any check reports a finding, `2` when a check could not run. `--json`
prints `{ checks: [{ name, ok, count, sampleIds }] }`. The doctor reads one transaction snapshot
on SQLite, PostgreSQL and MySQL. It writes nothing and takes no explicit row locks.

### 17.3 Role and owner changes (guide: `docs/guide/changing-roles.md`)

- **Rename a role:** change the config and, in one app migration, `UPDATE <membershipsTable> SET role
= '<new>' WHERE role = '<old>'` and the same for pending `account_invitations.role`; deploy both
  together; run the doctor.
- **Remove a role:** move its members to another role first (same migration shape), then remove it
  from the config.
- **Turn the owner role on later:** run the doctor (check 4 lists every scope without an owner); assign
  one owner per scope with an app migration, choosing by the app's own rule (for example the earliest
  active member with the highest role); set `ownerRole`; run the doctor again before relying on owner
  rules.
- **Turn the owner role off:** remove `ownerRole`; owner rows keep the role name, which must stay in
  `roles` (or be renamed as above).
- **Rename a permission key:** code-only (keys are not stored), but frontends reading
  `payload.permissions` must change in the same deploy. Aliases are a later candidate (section 15).

### 17.4 Versioning and upgrades

- Semver. While on `0.x`: a **patch** never breaks; a **minor** may break only with a `### Changed`
  entry marked **Breaking** and an `### Upgrading` section in the changelog giving exact steps.
- Public API for this purpose: exports and their signatures, config keys, permission-key format,
  error codes, `MembershipChange` types, client membership summary shape, migration stub names and columns,
  `configure` flags, doctor exit codes and JSON shape.
- Account Kit upgrades that change the exact peer version require a package release. Update the peer
  version and the dev-dependency archive URL, version and checksum together (1.11).

### 17.5 Unsupported after install

Changing `membershipsTable`, `users.table`, `scope.table` or any `keyType` after the first migration
has run is not supported; it needs a new install and an app-written data copy. Documented in
`docs/guide/setup.md`.

### 17.6 Release verification

After each release is published, install the advertised README tarball in a fresh AdonisJS 7 app with
Account Kit, run `configure`, migrate, run the doctor (expect exit 0) and one scoped request with a
Bouncer check. Record the result in `docs/maintainers/verification.md`, as Account Kit does
(`docs/maintainers/release-gate.md`). **[repo]**

### 17.7 Tests (added to milestones)

- **M2:** `tests/migration_stubs.spec.ts` (hash manifest; mutation: edit a stub, the test fails).
- **M5:** doctor: each check on seeded bad data, clean data exits 0, `--json` shape, `--scope`
  filter, no writes (row counts unchanged); configure re-run after adding a second stub publishes only
  the new one.
