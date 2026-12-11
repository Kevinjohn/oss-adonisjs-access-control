# US-ACCESS-25 — Remove memberships when deleting a scope

As an application operator, I want to remove memberships and pending invitations when deleting a scope so that scope deletion removes them in the same host transaction, records each membership removal, and leaves no invitation that a later scope with the same key would honour.

**Status:** Current when host scope deletion transaction calls the integration method
**Access:** Trusted application code; `removeAllForScope` requires caller transaction and does not authorize actor.
**Entry:** Before deleting the scope row, host calls `memberships.removeAllForScope({ scopeId, actor?, trx })` in same transaction.
**Documentation:** [memberships.md](../docs/guide/memberships.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [`tests/memberships_trusted.spec.ts`](../tests/memberships_trusted.spec.ts), [`tests/invitation_batch.spec.ts`](../tests/invitation_batch.spec.ts)

## Acceptance criteria

- The method snapshots current member IDs, locks user rows, deletes the scope's pending Account Kit invitations, locks the scope, and checks the member set did not change.
- Concurrent membership-set change raises `E_ACCESS_CONTROL_CONFLICT`; host retries the whole deletion transaction.
- Membership rows and `membership.removed` events with reason `scope_deleted` share the host transaction. Optional actor is recorded in events only, not authorized by this method.
- The invite cleanup deletes Account Kit rows whose stored scope text matches exactly, including expired rows. It leaves invitations to other scopes intact. Account Kit sends no `invitation.revoked` notification for them. The deletion is skipped when the kit's invitations table or its `scope` column is not installed. An invitation issued for the scope while it is being deleted, by an operator or by an app-authorised inviter who is not a member, can survive. Until it expires it fails acceptance with `E_ACCESS_CONTROL_SCOPE_NOT_FOUND` ([US-ACCESS-10](US-ACCESS-10-accept-invitation.md)), but a scope created later with the same key honours it. Do not issue such invitations to a scope that is being deleted, and delete any that survive before the key is used again.

## User flow

```mermaid
flowchart TD
    A["Application authorises scope deletion"] --> B["Remove memberships and pending invitations before deleting the scope row"]
    B --> C{"Membership set remained stable?"}
    C -->|No| D["Retry deletion transaction"]
    C -->|Yes| E["Delete scope and commit together"]
```

## Code flow

Scope begins at membership cleanup inside the host's scope deletion transaction; the host owns its commit.

```mermaid
flowchart TD
    A["MembershipService.removeAllForScope requires trx"] --> B["resolve stored keys; snapshot members; lock users; delete scope invitations; lock scope"]
    B -->|Scope missing| X["Throw SCOPE_NOT_FOUND and let host roll back"]
    B --> C["Read current memberships after taking the scope lock"]
    C --> D{"Same member user IDs?"}
    D -->|No| E["throw CONFLICT"]
    D -->|Yes| F["delete memberships and emit scope_deleted events"]
    F -->|Completes| G["Host deletes scope row in same trx"]
    F -->|Hook or storage fails| X2["Host rolls back scope cleanup"]
```

**Code references:** [removeAllForScope](../src/memberships.ts), [lock order](../src/locks.ts), [invitation rows](../src/kit_invitations.ts)
