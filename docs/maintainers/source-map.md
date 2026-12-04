# Maintainer source map

Start with the owning module and its focused test. Read the relevant
[specification](design/spec-access-control.md) section when changing behaviour.

## Public entry points and reference coverage

The `exports` map in [package.json](../../package.json) defines supported imports. Generated API
routes below are relative to the documentation site's base. Run `pnpm docs:api` to regenerate
their Markdown sources under `docs/reference/api/`.

| Public subpath              | Source                                             | Reference coverage                                      |
| --------------------------- | -------------------------------------------------- | ------------------------------------------------------- |
| package root                | `index.ts`                                         | `reference/api/index/index`                             |
| `./types`                   | `src/types.ts`                                     | `reference/api/src/types/index`                         |
| `./access_control_provider` | `providers/access_control_provider.ts`             | `reference/api/providers/access_control_provider/index` |
| `./services/main`           | `services/main.ts`                                 | `reference/api/services/main/index`                     |
| `./middleware`              | `src/middleware/main.ts`                           | `reference/api/src/middleware/main/index`               |
| `./scope_middleware`        | `src/middleware/main.ts` (alias of `./middleware`) | `reference/api/src/middleware/main/index`               |
| `./account-kit`             | `src/account_kit/main.ts`                          | `reference/api/src/account_kit/main/index`              |
| `./commands`                | generated loader in `build/commands/main.js`       | Ace loader (generated)                                  |

TypeDoc requires comments on classes, functions, interfaces, type aliases and variables. Comments
should explain a contract, ordering or non-obvious constraint.

## Modules by task

| Task                            | Module                                                                                                                         | Focused tests                                                                                                                                         | Specification      |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| Configure the package in an app | `configure.ts`, `stubs/config/access_control.stub`, `stubs/main.ts`                                                            | `tests/configure.spec.ts`                                                                                                                             | 11                 |
| Order migrations for configure  | `src/migration_order.ts`                                                                                                       | `tests/configure.spec.ts` (ordering refusals, future-dated parents, nested history)                                                                   | 11                 |
| Validate the configuration      | `src/define.ts`                                                                                                                | `tests/define.spec.ts`, `tests/define_types.spec.ts`                                                                                                  | 2                  |
| Pure rules and truth tables     | `src/rules.ts`                                                                                                                 | `tests/rules.spec.ts`                                                                                                                                 | 3                  |
| Memberships table               | `stubs/make/migration/access_control_create_memberships.stub`, `stubs/make/migration/released.json`, `src/migration_schema.ts` | `tests/migration_stubs.spec.ts`, `tests/helpers/schema.ts`                                                                                            | 4.1, 17.1          |
| Lock process and transactions   | `src/locks.ts`, `src/kit_transaction.ts`, `src/keys.ts`                                                                        | `tests/locks.spec.ts`, `tests/kit_transaction.spec.ts`, `tests/memberships_concurrency.spec.ts`                                                       | 0.2, 4.2, 4.3, 5.1 |
| Account Kit invitation rows     | `src/kit_invitations.ts`                                                                                                       | `tests/invitation_batch.spec.ts`, `tests/doctor.spec.ts` (pending invitations)                                                                        | 4.2, 5.5           |
| Membership service              | `src/memberships.ts`, `src/membership_rows.ts`, `src/pagination.ts`, `src/sqlite_instants.ts`                                  | `tests/memberships.spec.ts`, `tests/memberships_trusted.spec.ts`, `tests/pagination.spec.ts`, `tests/membership_storage.spec.ts` (stored-row mapping) | 5                  |
| Errors and responses            | `src/errors.ts`                                                                                                                | `tests/errors.spec.ts`                                                                                                                                | 6                  |
| Scope middleware                | `src/middleware/main.ts`                                                                                                       | `tests/middleware.spec.ts`; `./scope_middleware` alias: `tests/package_exports.spec.ts` · "loads every built public export"                           | 7                  |
| Bouncer abilities               | `src/abilities.ts`                                                                                                             | `tests/abilities.spec.ts`, `tests/abilities_types.spec.ts`                                                                                            | 8                  |
| Account Kit callbacks           | `src/account_kit_callbacks.ts`                                                                                                 | `tests/account_kit.spec.ts`, `tests/account_kit_types.spec.ts`                                                                                        | 9                  |
| Client membership summary       | `src/client_membership.ts`                                                                                                     | `tests/client_membership.spec.ts`                                                                                                                     | 10                 |
| Doctor command                  | `commands/doctor.ts`, generated loader in `build/commands/main.js`, `src/doctor.ts`, `src/kit_users_table.ts`                  | `tests/doctor.spec.ts`                                                                                                                                | 17.2               |
| Package exports and docs links  | `index.ts`, `docs/`                                                                                                            | `tests/package_exports.spec.ts`, `tests/docs_links.spec.ts`                                                                                           | 1.5                |
| Check scripts                   | `bin/`                                                                                                                         | `tests/tooling/` (check plan and runner, format check, release gate, registry version, test runner)                                                   | 1.5                |

Rows marked with a milestone name the module and test that milestone adds; until then the row is
a plan, not a map.
