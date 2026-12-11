# US-ACCESS-13 — Export membership data with account records

As an application integrator, I want to export membership data with account records so that people can receive a complete account export.

**Status:** Current when Access Control callbacks are included in Account Kit config
**Access:** Account Kit data export must be enabled and the account holder must satisfy its proof check. Access Control callback adds the user’s membership rows using the supplied Kit transaction.
**Entry:** Host wires `exportAccountData` from `accessControlKitCallbacks()` into Account Kit and calls `accountData.export({ actorId, currentPassword?, recentProof? })`.
**Documentation:** [account-kit.md](../docs/guide/account-kit.md)
**Source:** [src/account_kit_callbacks.ts](../src/account_kit_callbacks.ts)
**Coverage:** [`tests/account_kit.spec.ts`](../tests/account_kit.spec.ts)

## Acceptance criteria

- Account Kit requires `currentPassword` for a password-backed account. For a passwordless account, Account Kit requires social authentication and consumes a one-time `recentProof` for `account_export` inside the export transaction before calling Access Control. Proof refusal stops the operation before the callback. A rollback restores the proof and a committed export spends it.
- Exporting a stored row with an invalid status or a missing or unreadable required timestamp raises `E_ACCESS_CONTROL_INVALID_CONFIG` (500). The host receives the failure before the export completes. See [storage and export tests](../tests/membership_storage.spec.ts).

- Account export includes `application.memberships` with `scopeId`, `role`, `status`, `createdAt` and `updatedAt`. Both timestamps are ISO strings in UTC.
- Access Control reads memberships through the supplied transaction without changing them. The host wires the surrounding export route and response. `memberships.exportFor({ userId, trx? })` returns only `{ memberships }`; trusted host code supplies the identity. Account Kit’s `accountData.export` returns the complete document. If Account Kit detects a fault after commit, it throws `E_ACCOUNT_KIT_POST_COMMIT` carrying `outcome: { kind: 'account_export', document }`.

## User flow

```mermaid
flowchart TD
    A["Account holder requests account export"] --> B["Account Kit collects package and host export data"]
    B --> C["Export includes membership list with timestamps"]
    B --> X["Proof or storage check fails: export is refused"]
    B --> Y["After-commit fault: complete document accompanies the error"]
```

## Code flow

Scope: package behaviour; the host owns team records, page rendering, route placement, record-level policy, and trusted operations outside the package callback.

```mermaid
flowchart TD
    A0["Kit accountData.export checks feature and throttle, then confirms actor and spends recent proof for a passwordless account in trx"] --> A["Kit builds the export and calls configured exportAccountData(user, trx)"] --> B["memberships.exportFor({ userId, trx }) calls listForUser in trx"]
    S["Trusted host calls memberships.exportFor directly"] --> B
    A0 -->|Refused| R["Kit returns an error"]
    B --> V["Return memberships with UTC ISO timestamps"]
    V -->|Kit callback| C["Kit copies membership export into application section"]
    V -->|Direct call| H["Return membership-only export to host"]
    C -->|Commit succeeds| D["Return document"]
    C -->|Fault after commit| F["Throw POST_COMMIT with account_export document outcome"]
    B --> X["Invalid stored status or timestamps: INVALID_CONFIG"]
```

**Code references:** [Account Kit actor confirmation](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/actor_confirmation.ts), [callbacks](../src/account_kit_callbacks.ts), [lifecycle methods](../src/memberships.ts), [Account Kit export](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/account_export.ts).
