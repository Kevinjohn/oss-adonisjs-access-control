# Access Control for AdonisJS

[![checks](https://github.com/Kevinjohn/oss-adonisjs-access-control/actions/workflows/checks.yml/badge.svg?branch=main)](https://github.com/Kevinjohn/oss-adonisjs-access-control/actions/workflows/checks.yml)
[![coverage](https://codecov.io/gh/Kevinjohn/oss-adonisjs-access-control/branch/main/graph/badge.svg)](https://app.codecov.io/gh/Kevinjohn/oss-adonisjs-access-control)
[![Node.js 24.11.1+](https://img.shields.io/badge/node-%3E%3D24.11.1-339933)](package.json)
[![AdonisJS 7](https://img.shields.io/badge/AdonisJS-7-5a45ff)](https://adonisjs.com)

> Pre-release (`0.12.0`). Installed from GitHub releases; not published to npm.

Team authorisation for AdonisJS 7 applications built on
[Account Kit](https://github.com/Kevinjohn/oss-adonisjs-account-kit):

- Scoped team memberships
- A ranked role matrix in code
- Generated Bouncer abilities

Access Control sits cleanly between identity (Account Kit) and record-level rules (your own Bouncer
policies). Instead of scattering `if (member.role === 'admin' || member.role === 'owner')` checks
and ad-hoc owner-transfer locks across controllers, you declare your role ladder and
`resource:operation` matrix once in code and authorise through AdonisJS Bouncer.

## Why use it

- **Typed role ladder in code.** Declare roles from lowest to highest, with peers sharing a tier
  when you need them, and grant each `resource:operation` permission to a minimum role or
  exactly the roles in `{ only: [...] }` — checked at compile time.
- **Safe membership mutations.** Role changes, removals and suspensions enforce rank rules through a
  locking path on SQLite, PostgreSQL and MySQL. Configure `ownerRole` to protect the scope's
  sole active owner and enable atomic ownership transfer.
- **Native Bouncer integration.** Scope middleware loads the request's membership and exposes
  generated abilities (`await bouncer.authorize('project:write')`).
- **Account Kit lifecycle hooks.** Plugs into scoped invitations, account deletion and data export.

## Install

Requires Node.js 24.11.1+, AdonisJS 7, Lucid 22, Bouncer 4 and Account Kit `0.19.0`
([0.12.0 release notes](https://github.com/Kevinjohn/oss-adonisjs-access-control/releases/tag/v0.12.0)):

```sh
pnpm add https://github.com/Kevinjohn/oss-adonisjs-access-control/releases/download/v0.12.0/kevinjohn-adonisjs-access-control-0.12.0.tgz
node ace configure @kevinjohn/adonisjs-access-control --scope-table=teams
node ace migration:run
```

`configure` writes `config/access_control.ts`, publishes the memberships migration, registers the
provider and Ace commands in `adonisrc.ts`, and adds the named `scope` middleware in
`start/kernel.ts`. Run `node ace access-control:doctor` after wiring Bouncer and Account Kit
callbacks (see [setup](docs/guide/setup.md)).

## Quick example

Define your role matrix in `config/access_control.ts`:

```ts
import { defineConfig } from '@kevinjohn/adonisjs-access-control'

export default defineConfig({
  roles: ['viewer', 'editor', 'admin', 'owner'],
  ownerRole: 'owner',
  users: { table: 'users', keyType: 'integer' },
  scope: { table: 'teams', keyType: 'integer' },
  permissions: {
    project: { read: 'viewer', write: 'editor' },
    members: { list: 'admin', manage: 'admin' },
    invitations: { manage: 'admin' },
  },
})
```

Protect a scoped route (always run Account Kit's middleware before `scope`; `middleware.auth()`
alone skips credential-revision and activation checks):

```ts
// start/routes.ts
router
  .put('/teams/:scopeId/projects/:id', [ProjectsController, 'update'])
  .use([kitAccount.handle.bind(kitAccount), middleware.scope()])

// app/controllers/projects_controller.ts
await bouncer.authorize('project:write')
```

Handle refusals via `errors` (`import { errors } from '@kevinjohn/adonisjs-access-control'`, e.g.
`error instanceof errors.E_ACCESS_CONTROL_FORBIDDEN`); see the
[error reference](docs/reference/errors.md).

## Companion ecosystem

| Package                                                                                                | Role                                                                              |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| [Account Kit](https://github.com/Kevinjohn/oss-adonisjs-account-kit)                                   | Core account lifecycle (required peer `0.19.0`)                                   |
| [Account Admission](https://github.com/Kevinjohn/oss-adonisjs-account-admission)                       | Domain allowlists, invitation evidence and approval queues                        |
| **Access Control**                                                                                     | Team memberships, ranked roles and Bouncer abilities (this package)               |
| [Confirm Action with Password](https://github.com/Kevinjohn/oss-adonisjs-confirm-action-with-password) | Step-up password confirmation for sensitive operations                            |
| [Masquerade](https://github.com/Kevinjohn/oss-adonisjs-masquerade)                                     | Time-bounded support impersonation                                                |
| [Audit Log](https://github.com/Kevinjohn/oss-adonisjs-audit-log)                                       | Transactional security and domain audit logging with zero-coupling suite adapters |
| [Starter Examples](https://github.com/Kevinjohn/oss-adonisjs-starter-examples)                         | Runnable AdonisJS 7 apps combining these packages                                 |

## Where to go next

- **Searchable docs**: [kevinjohn.github.io/oss-adonisjs-access-control](https://kevinjohn.github.io/oss-adonisjs-access-control/) ([getting started](docs/guide/getting-started.md), [setup](docs/guide/setup.md), [Bouncer guide](docs/guide/bouncer.md), [recipes](docs/recipes/index.md), [API reference](docs/reference/README.md)).
- **User stories**: [user-stories/README.md](user-stories/README.md) — source-reviewed role rules,
  membership lifecycles and Mermaid diagrams.
- **Coding agents**: [README-AGENTS.md](README-AGENTS.md) — package invariants, contracts and source
  map.
- **Project files**: [DECISIONS.md](DECISIONS.md), [CHANGELOG.md](CHANGELOG.md),
  [CONTRIBUTING.md](.github/CONTRIBUTING.md), [SECURITY.md](.github/SECURITY.md).

## Tested against

CI tests Node.js 24 and AdonisJS 7 (locked, minimum and latest peer versions) against SQLite,
PostgreSQL 16 and MySQL 8.4.

## License

[MIT](LICENSE.md)
