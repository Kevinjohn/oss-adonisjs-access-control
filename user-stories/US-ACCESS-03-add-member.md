# US-ACCESS-03 — Add a member to a scope

As an active scope manager, I want to add a member to a scope so that the added person receives an assignable role.

**Status:** Current
**Access:** Active actor membership with `members:manage`; actor can assign the requested known non-owner role at or below own rank; target user row must exist.
**Entry:** Host member-management route calls `memberships.add({ actor, scopeId, userId, role, trx? })`.
**Documentation:** [memberships.md](../docs/guide/memberships.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [`tests/memberships.spec.ts`](../tests/memberships.spec.ts)

## Acceptance criteria

- `actor: { id }`, `scopeId`, `userId` and `role` are required. `trx` is optional: the runner opens and commits a transaction when omitted; the caller owns a supplied transaction. Add uses the Kit transaction/lock process.
- Unknown or owner role, unknown user, existing member, inactive/missing actor or role above actor is refused. An actor who adds themselves is refused as an existing member (`E_ACCESS_CONTROL_ALREADY_MEMBER`) before the assignment checks. A scope row that does not exist is refused with `E_ACCESS_CONTROL_FORBIDDEN` (403) when the scope is locked, before the actor is checked.
- Successful add creates membership and emits `membership.added` inside the same transaction.

## User flow

```mermaid
flowchart TD
    A["Manager submits member and role"] --> B{"Scope exists and actor can manage members?"}
    B -->|No| C["See authorization error"]
    B -->|Yes| S{"Adding own account?"}
    S -->|Yes| E
    S -->|No| R{"Requested role assignable?"}
    R -->|No| C
    R -->|Yes| D{"User exists and is not already a member?"}
    D -->|No| E["See user/member error"]
    D -->|Yes| F["Member is added to scope"]
```

## Code flow

Scope: package behaviour; the runner commits when `input.trx` is omitted; supplied transactions remain caller-owned and may later roll back; the host owns team records, page rendering, route placement, record-level policy, and trusted operations outside the package callback.

```mermaid
flowchart TD
    A["MembershipService.add"] --> B["normalize keys; enter transaction; lock users then scope row (missing scope: FORBIDDEN)"]
    B --> C["load and require active actor with configured role and members:manage"]
    C --> S{"Actor already is the target?"}
    S -->|Yes| X["Throw ALREADY_MEMBER"]
    S -->|No| D{"decideAssignment allows proposed role as target and next role?"}
    D -->|No| F["Throw rule or membership error"]
    D -->|Yes| E{"User exists and no membership?"}
    E -->|No| F
    E -->|Yes| G["insert active membership and await membership.added hook"]
    G --> H["Return membership; runner commits if trx omitted"]
```

**Code references:** [add operation](../src/memberships.ts), [rules](../src/rules.ts)
