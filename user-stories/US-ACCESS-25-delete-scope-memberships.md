# US-ACCESS-25 — Remove memberships when deleting a scope

As an application operator, I want to remove memberships when deleting a scope so that scope deletion removes its memberships in the same host transaction and records each removal.

**Status:** Current when host scope deletion transaction calls the integration method
**Access:** Trusted application code; `removeAllForScope` requires caller transaction and does not authorize actor.
**Entry:** Before deleting the scope row, host calls `memberships.removeAllForScope({ scopeId, actor?, trx })` in same transaction.
**Documentation:** [memberships.md](../docs/guide/memberships.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [`tests/memberships_trusted.spec.ts`](../tests/memberships_trusted.spec.ts)

## Acceptance criteria

- The method snapshots current member IDs, locks user rows then scope, and checks the set did not change.
- Concurrent membership-set change raises `E_ACCESS_CONTROL_CONFLICT`; host retries the whole deletion transaction.
- Membership rows and `membership.removed` events with reason `scope_deleted` share the host transaction. Optional actor is recorded in events only, not authorized by this method.
- Pending Account Kit invitations are outside membership cleanup. Use host controls to pause sends and resends for the scope and wait for in-flight requests to finish. List and [revoke live invitations](US-ACCESS-24-revoke-invitation.md) while the scope and authorizing memberships still exist. Keep the pause in place through deletion. If an invitation remains live after the scope is deleted, it can block a matching invitee’s activation or confirming password reset until expiry or operator cleanup ([US-ACCESS-10](US-ACCESS-10-accept-invitation.md)).

## User flow

```mermaid
flowchart TD
    A["Application plans scope deletion"] --> W["Pause sends and resends for this scope and wait for in-flight requests"]
    W --> P["List and revoke live invitations while the scope and authorizing memberships exist"]
    P -->|Refused or uncertain| X["Resolve invitation cleanup before deleting"]
    P -->|Resolved| B["Keep the pause in place and remove memberships before deleting the scope row"]
    B --> C{"Membership set remained stable?"}
    C -->|No| D["Retry deletion transaction"]
    C -->|Yes| E["Delete scope and commit together"]
```

## Code flow

Scope begins at membership cleanup. The host coordinates invitation writes and [Kit revocation](US-ACCESS-24-revoke-invitation.md#code-flow) before entering the scope deletion transaction, then owns its commit.

```mermaid
flowchart TD
    A["MembershipService.removeAllForScope requires trx"] --> B["resolve stored keys; snapshot members; lock users then scope"]
    B --> C["read member set again"]
    C --> D{"Same member user IDs?"}
    D -->|No| E["throw CONFLICT"]
    D -->|Yes| F["delete memberships and emit scope_deleted events"]
    F --> G["host deletes scope row in same trx"]
```

**Code references:** [removeAllForScope](../src/memberships.ts), [lock order](../src/locks.ts)
