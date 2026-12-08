# Roles and permission keys

`config/access_control.ts` declares the roles, the optional owner role, the tables and the
permission keys. Everything else derives from it, and the types follow the declaration.

```ts
import { defineConfig } from '@kevinjohn/adonisjs-access-control'

export default defineConfig({
  roles: ['viewer', 'editor', 'admin', 'owner'],
  ownerRole: 'owner',
  users: { table: 'users', keyType: 'integer' },
  scope: { table: 'teams', keyType: 'integer' },
  membershipsTable: 'memberships',
  permissions: {
    project: { read: 'viewer', write: 'editor', archive: 'admin' },
    members: { list: 'admin', manage: 'admin' },
    invitations: { manage: 'admin' },
  },
  onMembershipChanged: async (change, trx) => {},
})
```

## Roles

`roles` is an ordered tuple, lowest first. The position is the rank: a role may manage members
of equal or lower rank and may assign roles of equal or lower rank. Role names are lower-case
identifiers of up to 32 characters (`^[a-z][a-z0-9_-]*$`), unique within `roles`.

When some roles are peers rather than steps on one ladder, give `roles` as a map from role name
to tier instead. A tier is a non-negative integer; roles on the same tier share a rank, so they
may manage and assign each other, and gaps between tiers are allowed:

```ts
export default defineConfig({
  roles: { viewer: 0, auditor: 1, billing: 1, editor: 1, admin: 2, owner: 3 },
  ownerRole: 'owner',
  users: { table: 'users', keyType: 'integer' },
  scope: { table: 'teams', keyType: 'integer' },
  permissions: {
    project: { read: 'viewer', write: { only: ['editor', 'admin', 'owner'] } },
    billing: { manage: { only: ['billing', 'owner'] } },
    audit: { read: { only: ['auditor', 'admin', 'owner'] } },
    members: { list: 'admin', manage: 'admin' },
    invitations: { manage: 'admin' },
  },
})
```

Here `admin` outranks `billing` and may manage billing members, but it does not hold
`billing:manage`, and `billing` does not hold `project:write`. A tuple is the same as a map whose
tiers are the positions.

`accessControl.roles` lists the roles lowest rank first; with a map, roles on one tier keep their
declaration order. `accessControl.roleRanks` maps each role to its rank, and `rank(role)` returns
the tier.

`defineConfig` copies and freezes the configuration. The caller's input object remains writable,
but `config` on the returned instance is readonly. `config.roles` and `config.ownerDemotedTo` stay
as written, so a second configuration built from a spread keeps the tiers:

```ts
defineConfig({ ...accessControl.config, membershipsTable: 'team_members' })
```

`ownerRole`, when set, must be the last role and the only role on the highest rank, and must hold
the three reserved keys below. The owner of
a scope is protected: nobody changes, suspends or removes an owner, nobody assigns the owner role,
and the owner cannot leave. Ownership moves only through `transferOwnership`, which demotes the
previous owner to `ownerDemotedTo` in the same transaction. `ownerDemotedTo` defaults to the role
on the highest rank below the owner; set it when several roles share that rank, or to demote the
previous owner to another role. It needs `ownerRole`, and the resolved value is on
`accessControl.ownerDemotedTo`. Without `ownerRole` there is no protected member and no
last-manager guarantee.

## Permission keys

Each key is `resource:action`, built from the nested object: `project: { read: 'viewer' }` becomes
`project:read`. Resource and action names match `^[a-z][a-zA-Z0-9]*$`. The value says who holds
the key:

- A role name, such as `read: 'viewer'`, grants the key to that role and every role of higher
  rank. With a tiered map the role must be alone on its tier; on a shared tier, which peers hold
  the key is ambiguous, and boot refuses the configuration. TypeScript does not catch this;
  the boot error names the peers.
- `{ only: [...] }`, such as `manage: { only: ['billing', 'owner'] }`, grants the key to exactly
  those roles. Nothing is inherited: include the owner role and any higher role that should hold
  the key. The reserved keys below accept `only` as well; with `ownerRole` set, each must include
  the owner, so a scope always has a member who can manage it.

A bare array, such as `manage: ['billing', 'owner']`, is refused at boot and in TypeScript, so
`'editor'` and `['editor']` can never be mixed up.

Three keys are required because the package uses them. They follow the same rules as any other
key, so a role on a shared tier needs `{ only: [...] }` here too:

| Key                  | Used by                                            |
| -------------------- | -------------------------------------------------- |
| `members:list`       | `memberships.listForScope`                         |
| `members:manage`     | every actor-authorised write and `assignableRoles` |
| `invitations:manage` | the Account Kit `authorize` callbacks              |

Holding `members:manage` lets a role manage and assign every role of equal or lower rank,
whatever keys those roles hold. A peer that may manage members may therefore move another member
to any role on its own tier.

Keys are not stored. Renaming a key is a code change, but a frontend reading the
[client membership summary](client.md) must change in the same deployment.

## Boot validation

The provider resolves the configuration at boot and refuses to start with
AdonisJS's `InvalidArgumentsException` when the roles, a tier, the owner role, `ownerDemotedTo`,
a table name, a key type or a permission value is invalid, when a role name grants a key on a
shared tier, when a required key is missing or when `config/access_control.ts` is missing. The provider and `services/main` resolve the same container singleton. Boot never
reads the database.

## Deployment contract

Roles are stored by name in the memberships table and in pending Account Kit invitations. A stored
role that is no longer in `roles` grants no permissions. The scope middleware refuses the
request and the Bouncer abilities return false. Renaming or removing a role, or changing
`ownerRole`, therefore needs a data migration deployed with the configuration change; the
[changing roles guide](changing-roles.md) gives the steps, and the doctor verifies them:
`unknown_role` for memberships and `invitation_unknown_role` for pending invitations.

`buildClientMembership` returns `null` for a historical role. An active owner may use
`changeRole`, `setStatus` or `remove` to migrate, suspend or remove a member with a historical
role. Migrate the role before reactivating the membership or transferring ownership to it.

The membership change callback can receive historical role strings in `membership.left`,
`membership.removed` and the `from` value of `membership.role_changed`. Newly assigned
roles remain typed to the configured roles.

## Types

`RoleOf<typeof config>` and `PermissionKeyOf<typeof config>` from
`@kevinjohn/adonisjs-access-control/types` name the role union and the key union of your
configuration, for controllers, frontends and tests. Through the instance exported by
`config/access_control.ts`, an unknown key passed to a generated Bouncer ability is a type error;
`can(role, key)` takes any string and answers false for an unknown key, and the container
singleton from `services/main` is typed as a bare `AccessControl`, so wire Bouncer from the
config module as the [Bouncer guide](bouncer.md) shows.
