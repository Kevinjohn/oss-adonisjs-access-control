# US-ACCESS-01 — Declare ordered roles and permission keys

As an application developer, I want to declare ordered roles and permission keys so that permission names and role rules stay consistent across the application.

**Status:** Current
**Access:** Application config author declares a non-empty ordered role list, or a map of roles to tiers, and maps permission keys to roles.
**Entry:** `config/access_control.ts` calls `defineAccessControl`; pure rule methods are available immediately. Provider boot or manual attachment enables membership operations.
**Documentation:** [roles.md](../docs/guide/roles.md)
**Source:** [src/define.ts](../src/define.ts)
**Coverage:** [`tests/define.spec.ts`](../tests/define.spec.ts)

## Acceptance criteria

- Roles are ordered lowest to highest, as a tuple or as a map of roles to non-negative safe integer tiers where peers share a tier. Role names match `^[a-z][a-z0-9_-]*$`, have at most 32 characters and are not duplicated; resource and action names match `^[a-z][a-zA-Z0-9]*$`.
- A permission names a role, granting it and every higher rank, or gives `{ only: [...] }`, the exact roles that hold it. A role name on a tier shared by peers, a bare array, an empty `only` list and an unknown or repeated role are refused.
- The reserved keys `members:list`, `members:manage` and `invitations:manage` must be declared, each granted to listed roles.
- Optional owner role is last, alone on the highest rank, holds every reserved key and has another role below it. `ownerDemotedTo` defaults to the sole role on the highest rank below the owner. Set it to any configured non-owner role to override the default. A shared highest rank below the owner requires an explicit value. Without `ownerRole`, setting `ownerDemotedTo` is invalid. Users, scope and memberships table names are plain SQL identifiers; `membershipsTable` defaults to `memberships`; key types are `integer`, `string` or `uuid`.
- The root export `defineConfig` aliases `defineAccessControl`. The constructor and both factories copy and freeze the config. `config.roles` keeps its input shape so a spread rebuild keeps the tiers. `roles` lists roles by increasing rank and preserves declaration order within a tier. `roleRanks` maps names to ranks. Unknown roles rank −1. Unknown roles or permissions make `can` false. `permissionsFor` keeps declaration order. `assignableRoles` requires members:manage and excludes higher ranks and the owner; peers on the actor's tier are included.
- `decideManagement` (deprecated alias `canManage`) returns a decision with `allowed` and a denial code. Checks run in order for unknown roles, self-management, missing permission, protected owner and higher target rank. Equal rank can pass. `decideAssignment` (deprecated alias `canAssign`) first applies management, then rejects an unknown, owner or higher proposed role. Both are pure checks. See [rules and denial precedence](../tests/rules.spec.ts).

## User flow

```mermaid
flowchart TD
    A["Developer declares roles and permission keys"] --> B["Application boots"]
    B --> C{"Configuration valid?"}
    C -->|No| D["Boot reports invalid configuration"]
    C -->|Yes| E["Routes and services use typed matrix"]
```

## Code flow

Scope: package behaviour; the host owns team records, page rendering, route placement, record-level policy, and trusted operations outside the package callback.

```mermaid
flowchart TD
    A["defineAccessControl(config)"] --> B["requireRoleMatrix validates role tuple or tier map, grants, identifiers and ownership settings"]
    B --> C{"Valid?"}
    C -->|No| D["InvalidArgumentsException"]
    C -->|Yes| E["AccessControl freezes a config copy and exposes the resolved roles and rank registry"]
    E --> F["Evaluate grants and management decisions without storage"]
    E --> G["Attach database and runner through provider or host call for membership operations"]
```

**Code references:** [configuration](../src/define.ts), [rules](../src/rules.ts), [types](../src/types.ts)
