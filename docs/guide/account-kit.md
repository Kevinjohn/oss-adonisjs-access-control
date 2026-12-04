# Account Kit

Account Kit owns accounts and invitations; Access Control owns memberships. The package provides
the kit's callbacks so that an invitation carries a scope and a role, acceptance creates the
membership, account deletion removes memberships, and the data export includes them.

## Wiring

```ts
// config/account_kit.ts
import { defineConfig } from '@kevinjohn/adonisjs-account-kit'
import { accessControlKitCallbacks } from '@kevinjohn/adonisjs-access-control/account-kit'

const kitCallbacks = accessControlKitCallbacks({ admission: 'optional' })

export default defineConfig({
  // ...
  authorize: kitCallbacks.authorize,
  onInvitationAccepted: kitCallbacks.onInvitationAccepted,
  onAccountDeletingTransaction: kitCallbacks.onAccountDeletingTransaction,
  exportAccountData: kitCallbacks.exportAccountData,
})
```

The callbacks are created while the configuration file loads, before any provider boots, so they
look the `AccessControl` instance up on every call rather than at creation.

## Invitations

| Callback                     | Answer                                                                                                                                                                                                          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authorize.invite`           | True when the actor is an active member of `context.scope` with `invitations:manage`, the invited role is known, is not the owner role and ranks at or below the actor's, and the admission check below passes. |
| `authorize.manageInvitation` | The same checks against the invitation's own scope and role.                                                                                                                                                    |
| `authorize.listInvitations`  | True when the actor is an active member of `context.scope` with `invitations:manage` and the admission check below passes.                                                                                      |

The checks read through the kit's transaction when one is given and never lock rows, so they
cannot change the kit's lock order. An invitation without a scope is not a team invitation and is
refused by these callbacks; keep your own callbacks for those if you send them. The scope must be
spelled canonically: a lower-case UUID, a plain integer, or the exact stored parent spelling
for a bounded string key. The spelling includes case and accents even when the database compares
those as equal. The authorization callbacks return false for an absent membership, a missing string
scope parent or invalid key input, including a wrong stored spelling. Other lookup errors propagate
to the caller. The kit accepts an address's pending invitations sequentially in JavaScript
code-unit order of their stored scope strings. Actor send, manage and list callbacks deny aliases;
operator issuance can bypass those callbacks. Acceptance independently rejects a matching string
alias with `E_ACCESS_CONTROL_INVALID_INPUT` before locking that scope; a missing string parent is
`E_ACCESS_CONTROL_SCOPE_NOT_FOUND`. Earlier accepted invitations in that batch are rolled back
with the account and invitation consumption if a later one fails.

`onInvitationAccepted` creates the membership for the invitation's scope and role inside the
kit's acceptance transaction. A deleted scope, a role that no longer exists, the owner role or an
existing membership makes the whole acceptance fail, so no account is created for an invitation
that cannot be honoured. Invitations are stored grants: acceptance does not check the inviter
again. [`removeAllForScope`](../recipes/index.md#delete-a-team) deletes a scope's pending
invitations with its memberships, so they cannot be accepted after the scope is gone. An invitation with a null or omitted scope skips membership creation and still calls any host callback
supplied to `accessControlKitCallbacks`.

An outstanding aliased invitation prevents acceptance of the matching batch, including when a
different token for the same email starts it. Actor revoke and resend also deny that alias. Let
it expire, prune expired invitations, then reissue with the stored spelling. For immediate repair,
the application owner should identify the pending row by ID, verify its intended scope and role
and other invitations for that address, remove the invalid grant through a privileged maintenance
procedure, then issue a canonical grant. Do not rewrite invitation scopes blindly across matches.

To keep an existing callback, pass it in; it runs after the membership exists, in the same
transaction:

```ts
const kitCallbacks = accessControlKitCallbacks({
  onInvitationAccepted: async (user, invitation, trx) => {
    /* your own work through trx */
  },
})
```

## Admission

When your application gates invitations with [Account Admission](https://github.com/Kevinjohn/oss-adonisjs-account-admission),
register its provider and require admission in `config/account_kit.ts`:

```ts
const kitCallbacks = accessControlKitCallbacks({ admission: 'required' })
```

In required mode, all three invitation authorization callbacks deny the request if the provider
is missing. With the provider registered, the callbacks also require
`AccountAdmission.isAdmitted(actor.id, trx)` to return true.

Use `admission: 'optional'` (the default) to check admission whenever the provider is registered
and otherwise apply the membership and role rules alone. With `admission: false`, the callbacks
always use the membership and role rules alone. Invalid values throw
`InvalidArgumentsException` when you create the callbacks. Replace an existing
`admission: true` with `'optional'` or omit the option.

With admission evidence enabled, compose Account Admission's helper around the package callback so the
evidence row and the membership are written in one transaction:

```ts
import { withInvitationEvidence } from '@kevinjohn/adonisjs-account-admission'

onInvitationAccepted: withInvitationEvidence(kitCallbacks.onInvitationAccepted)
```

## Account deletion and export

`onAccountDeletingTransaction` removes every membership of the account inside the kit's deletion
transaction, emitting `membership.removed` with `reason: 'account_deleted'` for each, so the
foreign key lets the account row go afterwards. The callback re-reads memberships after locking
their scopes and requires the SQLite writer lock even when there are no memberships. Account
deletion fails with `E_ACCESS_CONTROL_LAST_OWNER` while an account holds a scope's owner role,
including while suspended. Transfer ownership first. Pass an existing
`onAccountDeletingTransaction` callback in `accessControlKitCallbacks({ onAccountDeletingTransaction })`
to chain it in the same transaction after memberships are removed.

`exportAccountData` returns `{ memberships: [{ scopeId, role, status, createdAt, updatedAt }] }`.
If you already export application data, call the package callback from yours and merge the two
objects.

## Identity administration

Before a kit operation taken by one user on another (a password reset request, a session
revocation), call `memberships.assertCanAdministerIdentity({ actorId, targetId })`. It throws
`E_ACCESS_CONTROL_FORBIDDEN` unless the actor may manage the target in every scope the target
belongs to. Run it immediately before the kit operation, in its own transaction; the kit opens its
own and may send mail, so the two cannot share one.
