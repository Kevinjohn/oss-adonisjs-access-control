# US-ACCESS-33 — Read identity role maps

As an application integrator, I want to read the actor's and target's role maps so that a trusted workflow can use their memberships across scopes.

**Status:** Current
**Access:** Trusted host code supplies the two user IDs and authorizes disclosure or any follow-up action.
**Entry:** Call `memberships.identityRoles({ actorId, targetId, trx? })`.
**Documentation:** [Identity role maps and assertions](../docs/maintainers/design/spec-access-control.md#53-trusted-operations-no-actor)
**Source:** [`MembershipService.identityRoles`](../src/memberships.ts)
**Coverage:** [Trusted membership operations](../tests/memberships_trusted.spec.ts), [membership concurrency](../tests/memberships_concurrency.spec.ts)

## Acceptance criteria

- `actorId` and `targetId` are required. The service validates and resolves them to stored user keys. Omit `trx` to use a runner-owned transaction, or supply the transaction the workflow already owns.
- The service returns `{ actorRoles, targetRoles }` as maps keyed by scope. `actorRoles` includes active memberships in all actor scopes. `targetRoles` includes active and suspended memberships in all target scopes. Entries are in scope-key order and preserve stored role strings. A user with no applicable memberships contributes an empty map.
- Both user rows are locked before the service reads memberships and locks the union of their scopes. If a scope disappears before locking or the combined scope set differs at the reread, `E_ACCESS_CONTROL_CONFLICT` asks the caller to retry from a fresh transaction.
- The read makes no authorization decision and writes no membership or audit event. For the package's identity administration assertion, use [US-ACCESS-11](US-ACCESS-11-administer-account-identity.md), which reads only the target's scopes.

## User flow

```mermaid
flowchart TD
    A["Trusted workflow identifies the two accounts"] --> B["Request role maps across their scopes"]
    B -->|Membership scopes changed| C["Retry with a fresh transaction"]
    C --> B
    B -->|Invalid input or storage failure| D["Handle the error"]
    B -->|Read succeeds| E["Use role maps in the host workflow"]
```

## Code flow

```mermaid
flowchart TD
    A["MembershipService.identityRoles reuses or opens trx"] --> B["Normalize and resolve actorId and targetId; lock both user rows"]
    B --> C["Read both membership sets; reuse one read for the same resolved user"]
    C --> D["Lock the union of their scopes"]
    D -->|Scope disappeared| X["Throw CONFLICT"]
    D --> R["Read current membership sets and compare combined scope keys"]
    R -->|Changed| X
    R -->|Matches| F["indexRolesByScope maps active actor rows and all target rows"]
    F --> G["Return actorRoles and targetRoles; runner commits if trx omitted"]
    B -->|Invalid input| Y["Propagate validation failure"]
```

**Code references:** [Role-map read](../src/memberships.ts), [lock order and current reads](../src/locks.ts), [identity types](../src/membership_types.ts)
