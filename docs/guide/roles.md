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
identifiers of up to 32 characters (`^[a-z][a-z0-9_-]*$`), unique within the tuple.

`defineConfig` copies and freezes the resolved configuration. The caller's input object
remains writable, but `config` on the returned instance exposes readonly roles, table settings
and permission entries.

`ownerRole`, when set, must be the last role. The owner of a scope is protected: nobody changes,
suspends or removes an owner, nobody assigns the owner role, and the owner cannot leave. Ownership
moves only through `transferOwnership`, which demotes the previous owner to the highest non-owner
role in the same transaction. Without `ownerRole` there is no protected member and no last-manager
guarantee.

## Permission keys

Each key is `resource:action`, built from the nested object: `project: { read: 'viewer' }` becomes
`project:read`. The value names the lowest role allowed; every role of equal or higher rank
satisfies the key. Resource and action names match `^[a-z][a-zA-Z0-9]*$`.

Three keys are required because the package uses them:

| Key                  | Used by                                            |
| -------------------- | -------------------------------------------------- |
| `members:list`       | `memberships.listForScope`                         |
| `members:manage`     | every actor-authorised write and `assignableRoles` |
| `invitations:manage` | the Account Kit `authorize` callbacks              |

Keys are not stored. Renaming a key is a code change, but a frontend reading the
[client membership summary](client.md) must change in the same deployment.

## Boot validation

The provider resolves the configuration at boot and refuses to start with
AdonisJS's `InvalidArgumentsException` when the roles, the owner role, a table name, a key type or a
permission value is invalid, when a required key is missing or when `config/access_control.ts`
is missing. The provider and `services/main` resolve the same container singleton. Boot never
reads the database.

## Deployment contract

Roles are stored by name in the memberships table and in pending Account Kit invitations. A stored
role that is no longer in the tuple grants no permissions. The scope middleware refuses the
request and the Bouncer abilities return false. Renaming or removing a role, or changing
`ownerRole`, therefore needs a data migration deployed with the configuration change; the
[changing roles guide](changing-roles.md) gives the steps, and the doctor verifies them:
`unknown_role` for memberships and `invitation_unknown_role` for pending invitations.

`buildClientMembership` returns `null` for a historical role. An active owner may use
`changeRole`, `setStatus` or `remove` to migrate, suspend or remove a member with a historical
role. Migrate the role before reactivating the membership or transferring ownership to it.

The membership change callback can receive historical role strings in `membership.left`,
`membership.removed` and the `from` value of `membership.role_changed`. Newly assigned
roles remain typed to the configured role tuple.

## Types

`RoleOf<typeof config>` and `PermissionKeyOf<typeof config>` from
`@kevinjohn/adonisjs-access-control/types` name the role union and the key union of your
configuration, for controllers, frontends and tests. Through the instance exported by
`config/access_control.ts`, an unknown key passed to a generated Bouncer ability is a type error;
`can(role, key)` takes any string and answers false for an unknown key, and the container
singleton from `services/main` is typed as a bare `AccessControl`, so wire Bouncer from the
config module as the [Bouncer guide](bouncer.md) shows.
