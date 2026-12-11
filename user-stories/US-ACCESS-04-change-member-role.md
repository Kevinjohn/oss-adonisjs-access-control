# US-ACCESS-04 — Change a member's role

As an active scope manager, I want to change a member role so that a member’s responsibilities match the actor’s authority.

**Status:** Current
**Access:** Actor must pass `members:manage`; a changed role cannot target self or owner, and assigned role must be known, non-owner and no higher than actor.
**Entry:** Host member route calls `memberships.changeRole({ actor, scopeId, userId, role, trx? })`.
**Documentation:** [memberships.md](../docs/guide/memberships.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [`tests/memberships.spec.ts`](../tests/memberships.spec.ts)

## Acceptance criteria

| Field     | Control              | Required/default/conditions                                                                                          |
| --------- | -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `actor`   | API input `{ id }`   | Required; the acting user, who must be an active member of the scope with `members:manage`.                          |
| `scopeId` | API input            | Required; normalised to the configured scope key type.                                                               |
| `userId`  | API input            | Required; the member whose role changes. Not a member: `E_ACCESS_CONTROL_NOT_A_MEMBER` (404), after the actor check. |
| `role`    | API input            | Required; the next role. Must be known, non-owner and no higher than the actor.                                      |
| `trx`     | Optional transaction | Omitted: the runner opens and commits one. Supplied: the caller owns commit and rollback.                            |

- A self request for the current role returns the actor without writing; a different self role is refused. An active owner with `members:manage` can migrate a historical target role to a configured non-owner role. Other actors cannot manage historical roles. Owner targets, higher-ranked targets and invalid assignments are refused; a target who is not a member is refused with `NOT_A_MEMBER`, and a scope row that does not exist with `E_ACCESS_CONTROL_FORBIDDEN` (403).
- No-op role change does not write or emit an event.
- Successful change writes new role and emits `membership.role_changed` transactionally.

## User flow

```mermaid
flowchart TD
    A["Manager selects a member and new role"] --> B{"Role assignment allowed?"}
    B -->|No| C["See authorization error"]
    B -->|Yes| N{"Role already current?"}
    N -->|Yes| M["No membership change"]
    N -->|No| D["Member has the new role"]
```

## Code flow

Scope: package behaviour; the runner commits when `input.trx` is omitted; supplied transactions remain caller-owned and may later roll back; the host owns team records, page rendering, route placement, record-level policy, and trusted operations outside the package callback.

```mermaid
flowchart TD
    A["MembershipService.changeRole"] --> B["normalize keys; reuse or open trx; resolve stored keys; lock users then scope; require known active manager"]
    B -->|Scope or actor check fails| X["Missing scope: FORBIDDEN; unknown actor role: UNKNOWN_ROLE; no active manager: FORBIDDEN"]
    B --> S{"Self request?"}
    S -->|Same role| G["return without write/event"]
    S -->|Different role| E["throw rule error"]
    S -->|Other member| C["load target; historical target requires active owner; decideAssignment uses proposed role as target for historical rows, otherwise stored target role"]
    C -->|Missing target| X2["throw NOT_A_MEMBER"]
    C --> D{"Allowed?"}
    D -->|No| E
    D -->|Yes| F{"Role changed?"}
    F -->|No| G
    F -->|Yes| H["update role, await membership.role_changed hook and return updated membership"]
```

**Code references:** [changeRole](../src/memberships.ts), [decideAssignment](../src/rules.ts)
