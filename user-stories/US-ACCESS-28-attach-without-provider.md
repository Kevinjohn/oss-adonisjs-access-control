# US-ACCESS-28 — Attach Access Control without the provider

As an application operator, I want to attach the database and transaction runner myself so that scripts and non-provider code can use the membership service.

**Status:** Operator
**Access:** Application code that holds the `AccessControl` instance exported by `config/access_control.ts`, a Lucid `Database` and a transaction runner.
**Entry:** `access.attach(db, runner)`; the provider calls the same method at boot.
**Documentation:** [troubleshooting.md](../docs/guide/troubleshooting.md)
**Source:** [attach](../src/define.ts), [provider](../providers/access_control_provider.ts)
**Coverage:** [`tests/provider.spec.ts`](../tests/provider.spec.ts)

## Acceptance criteria

| Field    | Control             | Required/default/conditions                                                                                                                                                                                                                                                                              |
| -------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `db`     | Lucid `Database`    | Required; the connection the membership service reads and writes.                                                                                                                                                                                                                                        |
| `runner` | `TransactionRunner` | Required; `{ transaction, lockRow, sqlTimestamp, readTimestamp }`. The optional `source` field is deprecated and not read. The runner adapts Account Kit's `TransactionManager` and timestamp helpers. Access Control builds the provider's runner in [`kit_transaction.ts`](../src/kit_transaction.ts). |

- The first `attach` returns the same `AccessControl` instance with `memberships` available. A repeated attachment throws `RuntimeException` and preserves the existing service.
- Reading `memberships` before any attach throws `RuntimeException` with a message that names `attach(db, runner)`.
- The runner supplies `transaction`, `lockRow`, `sqlTimestamp` and `readTimestamp`. Its `source` label is deprecated and does not select routing. The provider attaches `lucid.db` and Account Kit’s runner when it resolves the configured service. Provider shutdown releases its own attachment; manual attachment has no public detach method.

## User flow

```mermaid
flowchart TD
    A["Operator imports the access control config in a script"] --> B{"attach(db, runner) called?"}
    B -->|No| C["Using memberships fails with the missing-database error"]
    B -->|First attachment| D["Membership operations run through the supplied database and runner"]
    B -->|Repeated attachment| I["The second attachment fails and the first stays active"]
```

## Code flow

Scope: package instance binding; creating the database connection and runner is host-owned.

```mermaid
flowchart TD
    A["AccessControl.attach(db, runner)"] --> I{"Already attached?"}
    I -->|Yes| J["throw RuntimeException"]
    I -->|No| B["new MembershipService(this, db, runner)"]
    B --> C["Set the private attachment state to attached"]
    C --> D["return this"]
    E["access.memberships"] --> F{"Service attached?"}
    F -->|No| G["throw RuntimeException naming attach(db, runner)"]
    F -->|Yes| H["return MembershipService"]
```

**Code references:** [attach and memberships getter](../src/define.ts), [provider register](../providers/access_control_provider.ts), [Account Kit runner](../src/kit_transaction.ts)
