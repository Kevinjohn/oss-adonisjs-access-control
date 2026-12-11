# US-ACCESS-16 — Review a paginated scope member list

As a scope member, I want to review a paginated scope member list so that scope membership stays clear and controlled.

**Status:** Current
**Access:** Actor must have an active membership and a role satisfying `members:list`; this permission need not imply `members:manage`.
**Entry:** Route loads a page through `memberships.listForScope({ actor, scopeId, cursor?, limit?, trx? })`.
**Documentation:** [memberships.md](../docs/guide/memberships.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [`tests/memberships.spec.ts`](../tests/memberships.spec.ts)

## Acceptance criteria

- `actor: { id }` and `scopeId` are required; `cursor`, `limit` and `trx` are optional. Omit `cursor` for the first page. Results contain `items` and `nextCursor`, null on the last page, ordered by creation instant then `id`. SQLite normalizes stored `created_at` values for comparison and builds the cursor from the same compared instant. The page can contain active and suspended members.
- `limit` defaults to 25 and must be from 1 to 100.
- Missing scope, missing or suspended actor membership, and missing `members:list` permission all return `E_ACCESS_CONTROL_FORBIDDEN` (403). The same response conceals whether the scope exists. `members:list` is sufficient even when the actor lacks `members:manage`.
- The package uses one transaction for actor and scope locking, permission and the page query. Supply `trx` from Account Kit’s `TransactionManager.run` or an Account Kit hook. When omitted, the package opens and completes its own transaction through the manager.
- With the Account Kit runner, PostgreSQL and MySQL lock the actor’s user row before the scope row with `FOR UPDATE`. The manager starts MySQL transactions in `READ COMMITTED`. On SQLite the manager holds the shared writer lock for the transaction; there are no individual row locks.

## User flow

```mermaid
flowchart TD
    A["Member opens the scope roster"] --> B{"Scope exists and actor can list members?"}
    B -->|No| C["See the same forbidden response"]
    B -->|Yes| D["See the current page"]
    D --> E{"More rows?"}
    E -->|Yes| F["Continue with next cursor"]
    E -->|No| G["Roster page is complete"]
```

## Code flow

Scope: the service reads membership rows without changing them or emitting events. The host owns screens, response mapping and application-specific policy.

```mermaid
flowchart TD
    A["MembershipService.listForScope validates keys, limit and cursor"] --> B{"Caller supplies trx?"}
    A -->|Invalid| X["E_ACCESS_CONTROL_INVALID_INPUT"]
    B -->|Yes| C["Reuse caller's Account Kit transaction"]
    B -->|No| D["Start transaction with TransactionManager.run"]
    C --> E["Resolve stored keys; lock actor then scope and check scope exists"]
    D --> E
    E -->|Scope missing| Y["E_ACCESS_CONTROL_FORBIDDEN"]
    E -->|Scope exists| F["Read actor membership; require active and members:list"]
    F -->|Denied| Y
    F -->|Allowed| Q{"SQLite?"}
    Q -->|Yes| S["Use sqliteCreatedAtInstant for sorting, comparison and cursor timestamp"]
    Q -->|No| T["Use stored created_at and runner timestamp conversion"]
    S --> G["Apply cursor predicates and query by creation instant and id with limit + 1"]
    T --> G
    G --> H["Build items and nextCursor; commit if package owns trx"]
    H --> I["Return page to caller"]
```

**Code references:** [listForScope](../src/memberships.ts), [lock order](../src/locks.ts), [Kit transaction runner](../src/kit_transaction.ts), [pagination](../src/pagination.ts), [lock coverage](../tests/locks.spec.ts)
