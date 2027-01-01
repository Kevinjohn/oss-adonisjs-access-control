# Memberships

The membership service stores one row per user and scope with a role and a status. It is
reached through the configured `AccessControl` instance:

```ts
import accessControl from '@kevinjohn/adonisjs-access-control/services/main'

const page = await accessControl.memberships.listForScope({ actor: { id: user.id }, scopeId })
```

Import `services/main` only after AdonisJS creates its application. The live service export is
populated at boot: modules imported between creation and boot may import it, but must wait for
boot before using it. A pre-creation import throws explicitly and stays failed in that ESM
module graph; bootstrap the application in a fresh process instead. For standalone configuration
and rules use `defineConfig` from the root export; `defineAccessControl` remains a supported alias.

A membership is `{ scopeId, userId, role, status, createdAt, updatedAt }`. Keys are normalised to
the configured key types on the way in: a numeric string becomes a number for `integer` keys, a
UUID is lower-cased, and a `string` key keeps its exact spelling when it has 1 to 254
characters. Other inputs are `E_ACCESS_CONTROL_INVALID_INPUT`. For string keys,
reads use the stored parent spelling when the database matches an alias; if no parent matches,
the supplied spelling is used. This follows the parent table's collation without changing
historical rows.

## Raw reads

`getMembership(scopeId, userId, trx?)` (also available under its older name `find`),
`listForUser(userId, trx?)`, and `listScopesForUser({ userId, status?, role?, permission?, trx? })`
return stored memberships (or `ScopeKey[]` sorted in ascending `String(key)` code-unit order, such
as `'11'` before `'2'`) without authorising a caller. `listScopesForUser` defaults to
`status: 'active'` (accepting `'active'`, `'suspended'`, or `'all'`), intersects any supplied
`role` and `permission` filters, validates them against the configuration, and excludes historical
unconfigured roles when `permission` is given (historical roles remain visible when unfiltered, and
passing `status: 'suspended'` or `'all'` with `permission` tests the role matrix rather than
effective access). None of these methods writes data or invokes the change callback. Keep them
behind application checks;
a request-supplied user ID does not
prove the caller may read that user's memberships. `authorize` checks the supplied user's active
membership and permission inside the required transaction; the application still chooses whose
identity to pass. It returns the membership without writing data or calling the change callback.

`findActive(scopeId, userId, trx?)` returns an active membership with a role narrowed to the
configured role type. It returns `null` for an absent or suspended membership and throws
`E_ACCESS_CONTROL_UNKNOWN_ROLE` for an active row with a role outside the configuration. Use
`getMembership` instead to inspect historical roles. The same caller authorization and transaction
considerations apply to both reads.

`listForUsers(userIds, { status?, trx? })` reads the memberships of several users at once, for
example to filter a page of accounts. It returns a `Map` keyed by the IDs as you passed them. Every
requested ID is present, with an empty array for a user without matching memberships. Each list
matches `listForUser`, in the same order. It runs one query per 1000 users and none for an empty
list. String keys add one read of the stored users per 1000 IDs, and one for each spelling, in the
IDs or in historical rows, that no user has exactly. A status other than `'active'` or `'all'` is
`E_ACCESS_CONTROL_INVALID_INPUT`.

`status` defaults to `'all'`, which includes suspended memberships. With `'active'`, a user whose
only memberships are suspended has an empty array, like a user without any. Use `'all'` to check
whether an account belongs only to another scope. Compare with the `scopeId` of a stored
membership, such as the one the scope middleware sets: a route parameter can be `'42'` where the
membership has `42`.

```ts
const { scopeId } = ctx.membership!
const membershipsByUser = await accessControl.memberships.listForUsers(userIds)
const visibleIds = userIds.filter((userId) => {
  const memberships = membershipsByUser.get(userId)!
  return memberships.length === 0 || memberships.some((m) => m.scopeId === scopeId)
})
```

The caller must authorise this read too: it accepts any user IDs.

Rows with a null or non-string role, an unsupported status, or a missing or unreadable
`created_at` or `updated_at` fail
with `errors.E_ACCESS_CONTROL_INVALID_CONFIG` (500). This diagnostic also applies
to Account Kit's membership data export. Historical role strings remain valid data for raw reads and exports. The client summary returns
`null` for these memberships, and scope middleware refuses access with
`E_ACCESS_CONTROL_FORBIDDEN`. Repair invalid stored values in application-owned data migrations.

## Actor-authorised operations

Manager writes take an `actor` (the acting user), open a transaction through Account Kit's runner,
lock the rows in a fixed order, load the actor's own membership in the scope and apply the
[rules](rules.md). The actor must be an active member; a missing or suspended actor gets
`E_ACCESS_CONTROL_FORBIDDEN` before the target is looked at. A missing scope returns the same
refusal for every actor-authorised operation.

| Method              | Input                                       | Result     | Change record `type`               |
| ------------------- | ------------------------------------------- | ---------- | ---------------------------------- |
| `listForScope`      | `{ actor, scopeId, cursor?, limit?, trx? }` | a page     | none                               |
| `add`               | `{ actor, scopeId, userId, role, trx? }`    | membership | `membership.added`                 |
| `changeRole`        | `{ actor, scopeId, userId, role, trx? }`    | membership | `membership.role_changed`          |
| `setStatus`         | `{ actor, scopeId, userId, status, trx? }`  | membership | `membership.status_changed`        |
| `remove`            | `{ actor, scopeId, userId, trx? }`          | nothing    | `membership.removed`               |
| `transferOwnership` | `{ actor, scopeId, toUserId, trx? }`        | nothing    | `membership.ownership_transferred` |

- `listForScope` requires `members:list`, pages by `created_at` then `id` with an opaque cursor,
  and accepts a `limit` from 1 to 100 (default 25). Authorization and page retrieval share one
  transaction.
  Membership timestamps use millisecond precision. On SQLite, rows page by instant whether
  `created_at` stores `yyyy-MM-dd HH:mm:ss` or ISO 8601. A cursor with an unreadable timestamp
  returns `E_ACCESS_CONTROL_INVALID_INPUT`. Each page returns `{ items, nextCursor }`.
  Use `nextCursor` as the next call's `cursor`. It is `null` on the last or an empty page, where
  an empty page has `items: []`.
- `add` requires the user row to exist (`USER_NOT_FOUND`) and no existing membership
  (`ALREADY_MEMBER`).
- `changeRole` and `setStatus` skip the write and the change callback when nothing changes.
- `transferOwnership` requires the owner role to be configured, the actor to be the active owner
  and the target to be a different active member with a configured role. The old owner is demoted to
  `ownerDemotedTo` (by default the role on the highest rank below the owner) in the same
  transaction.

## Authenticated self-service

`leave({ scopeId, userId, trx? })` takes no manager actor and works for a suspended member;
the owner must transfer ownership first. Require authentication and derive `userId` from
`ctx.auth.user.id`, never a request parameter or body. Route it without the scope middleware,
which refuses suspended members. Authentication must still run before this handler.

## Trusted operations

These take no actor and must stay behind your own checks; never expose them to request input
directly. `removeAllForScope` takes an optional `actor` for attribution only: it sets `actorId` on
the `membership.removed` events and is not authorised.

| Method                        | Purpose                                                                                                                                                                                                                                       |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createFirstMember`           | Seeds a new scope with its owner (or a manager role when no owner role is set). Refuses a non-empty scope with `SCOPE_NOT_EMPTY`.                                                                                                             |
| `acceptInvitation`            | Creates the membership an accepted Account Kit invitation grants, inside the kit's transaction. The [Account Kit guide](account-kit.md) wires it.                                                                                             |
| `grant`                       | Creates a membership the application has authorised itself (admission, eligibility), inside the application's kit transaction. Takes no actor and no invitation; refuses the owner role, a missing user or scope, and an existing membership. |
| `identityRoles`               | Loads the actor's active memberships and all of the target's, under locks, for `canAdministerIdentity`. A membership set that changed since the first read is `CONFLICT`; retry the transaction.                                              |
| `assertCanAdministerIdentity` | Throws `FORBIDDEN` unless the actor may administer the target across every scope. Locks only the target's scopes.                                                                                                                             |
| `prepareAccountDeletion`      | Removes every membership of a user inside the kit's deletion transaction; refuses an owner with `LAST_OWNER`, even when suspended. A scope deleted since the first read is `CONFLICT`; retry.                                                 |
| `removeAllForScope`           | Removes memberships and cleans up Account Kit invitations inside your scope-deletion transaction, just before you delete the scope row. A member set that changed since the first read is `CONFLICT`; retry the transaction.                  |
| `exportFor`                   | The user's memberships with ISO timestamps, for the kit's data export.                                                                                                                                                                        |

`removeAllForScope` deletes invitation rows whose stored scope matches, including expired rows,
when the Account Kit invitation table and scope column exist. It deletes these rows directly, so
Account Kit sends no `invitation.revoked` notification. Prevent operators and authorised non-members
from issuing invitations during scope deletion. Check for any surviving invitations before
reusing the scope key.

`createFirstMember` returns `E_ACCESS_CONTROL_USER_NOT_FOUND` if the user row is missing.
Create or load that user first and pass its verified ID.

In an owner-enabled scope, call `createFirstMember` before granting memberships or accepting
invitations. Calling `grant` or `acceptInvitation` for an empty scope returns
`E_ACCESS_CONTROL_INVALID_INPUT`. Once any membership exists, `createFirstMember` returns
`E_ACCESS_CONTROL_SCOPE_NOT_EMPTY`. Keep bootstrap and initial grants in the same transaction
when they form one operation. For existing ownerless scopes, use an application-owned data
migration to assign an owner.

<a id="events"></a>

## Membership change callback

`onMembershipChanged(change, trx)` is an awaited callback in the configuration, invoked after
the row changes, with the same active `trx`. It is not a framework event or a post-commit
notification. Throwing rolls back a package-owned transaction. With a caller-owned transaction,
the error propagates to the caller, who must roll back; do not catch the failure and commit the
partial operation. Use it for audit rows written through `trx`, or to queue notifications that
a commit hook sends afterwards. Anything the application emits after commit, such as an
AdonisJS event fired from that hook, is the application's own and separate from this callback.

Change types: `membership.added`, `membership.first_member`, `membership.invitation_accepted`,
`membership.granted`, `membership.role_changed`, `membership.status_changed`, `membership.removed`
(with `reason`: `removed`, `scope_deleted` or `account_deleted`), `membership.left` and
`membership.ownership_transferred`. The callback receives one change record per write; the
`MembershipChange<Role>` union in `@kevinjohn/adonisjs-access-control/types` describes each
record's fields.

## Transactions and locks

Writes lock the user rows involved first, ascending by the string form of their keys, then the
scope rows, ascending. `listForScope` follows the same order, locking the actor's user row and
then the scope row before checking permission and fetching the page. On SQLite these operations
share Account Kit's `account_transaction_lock` row with kit writes.

Pass your own `trx` to list a scope's memberships or change memberships inside a larger
transaction. The package uses it for locks and queries and leaves commit and rollback to you.
Follow these rules:

- Start `trx` with the kit's runner, `TransactionManager.run(callback)` from
  `@kevinjohn/adonisjs-account-kit/transaction`. SQLite requires it: the runner takes the shared
  lock row. On PostgreSQL and MySQL it is recommended; on MySQL it runs at read committed.
- A plain `db.transaction()` on MySQL runs at repeatable read and keeps the snapshot of its first
  read. After taking its locks, the package reads the rows its rules decide on with shared locks,
  which see the latest committed rows: the scope, the actor, the target, the owner, a deleted
  scope's members and a deleted account's memberships. Three reads still use the snapshot, because
  a locking read there would lock index gaps and make concurrent inserts deadlock: the empty-scope
  check of `createFirstMember`, `grant` and `acceptInvitation`, the duplicate check before a new
  membership, and the `listForScope` page. In such a transaction two `createFirstMember` calls for
  one existing empty scope can both succeed, and a duplicate membership fails with the database's
  unique-key error instead of `ALREADY_MEMBER`.
- On PostgreSQL and MySQL, hold no scope row lock when you call an operation that locks: every
  write, `listForScope`, `identityRoles` and `assertCanAdministerIdentity`. Hold no user row lock
  either, unless the operation names only that one user, as in Account Kit's hooks for
  `acceptInvitation` and `prepareAccountDeletion`. The package locks users, then scopes, in
  ascending key order, and a lock taken earlier in another order can deadlock with a concurrent
  change. Account Kit's `authentication.withCurrent` locks the current account first; a
  membership change from inside it that targets another user locks the users in key order and
  can wait on a writer that holds the other user and waits for this one. Run cross-user
  membership changes in their own transaction.
- On SQLite, with one application process owning one database file and a one-connection pool, a
  membership operation may run inside Account Kit's `authentication.withCurrent` when it receives
  that callback's `trx`. The kit runner takes the shared writer lock before it checks the session.
  Access Control uses the same transaction and leaves commit and rollback to the caller. Keep the
  callback database-only and safe to retry: the runner retries it after `SQLITE_BUSY`. Await all
  work and let errors escape. Use one resolved Account Kit module instance across the application
  and Access Control, so the nesting guard and error classes are shared. Do not open another
  transaction or run queries on the root client inside the callback. The packed consumer tests
  this configuration; it says nothing about row-locking databases.
- Do not lock the scope row yourself before `removeAllForScope`; it locks the member users first,
  then deletes the scope's invitations, then locks the scope. A lock taken in another order can
  deadlock with a concurrent change or invitation acceptance.

```ts
import db from '@adonisjs/lucid/services/db'
import { TransactionManager } from '@kevinjohn/adonisjs-account-kit/transaction'

const transactions = new TransactionManager(db)

await transactions.run(async (trx) => {
  await accessControl.memberships.transferOwnership({ actor, scopeId, toUserId, trx })
  await Project.query({ client: trx }).where('team_id', scopeId).update({ owner_id: toUserId })
})
```

On SQLite, the same `trx` from `withCurrent` carries the session check, the membership change and
the application's own writes; a throw anywhere before commit rolls all of them back:

```ts
import accountKit from '@kevinjohn/adonisjs-account-kit/services/main'

await accountKit.authentication.withCurrent(current, async ({ account, trx }) => {
  await accessControl.memberships.changeRole({
    actor: { id: account.id },
    scopeId,
    userId,
    role: 'admin',
    trx,
  })
  await trx.table('audit_entries').insert({ action: 'member.role_changed', user_id: userId })
})
```

## Errors

The root `errors` namespace exposes each package exception by its code. For example, catch
`errors.E_ACCESS_CONTROL_NOT_A_MEMBER` to handle a missing membership. See the
[error reference](../reference/errors.md) for the corresponding statuses and messages. An
uncaught package exception renders `{ errors: [{ code, message }] }` with
`Cache-Control: no-store`.
