# US-ACCESS-20 — Protect scope ownership during account deletion

As an application integrator, I want to protect scope ownership during account deletion so that account deletion removes its memberships without leaving an ownerless scope.

**Status:** Current when Account Kit account deletion is enabled and the Access Control deletion hook is wired
**Access:** Account Kit owns deletion; Access Control callback refuses deletion while account has active owner membership.
**Entry:** Account Kit `accountData.delete({ actorId, currentPassword?, recentProof? })` invokes the `onAccountDeletingTransaction` callback, which calls `memberships.prepareAccountDeletion` in the Kit transaction. Pass an optional application callback to `accessControlKitCallbacks({ onAccountDeletingTransaction })` to compose it with that cleanup.
**Documentation:** [account-kit.md](../docs/guide/account-kit.md)
**Source:** [src/account_kit_callbacks.ts](../src/account_kit_callbacks.ts)
**Coverage:** [`tests/memberships_trusted.spec.ts`](../tests/memberships_trusted.spec.ts)

## Acceptance criteria

- Membership rows are removed in the Kit deletion transaction when no active owner rule blocks it.
- If account owns any scope as an active member, deletion raises `E_ACCESS_CONTROL_LAST_OWNER`; host transfers ownership first.
- The package owns membership removal; the application owns its scope and business records. If supplied, the application callback receives `(user, trx)` after membership removal and its change callbacks complete, before Account Kit deletes the account. A failure here rolls back the deletion transaction, including membership removal. Deletion notice or lifecycle follow-up failure is reported after commit and does not restore the account or memberships.

## User flow

```mermaid
flowchart TD
    A["Account holder requests account deletion"] --> B{"Account is active owner of any scope?"}
    B -->|Yes| C["Deletion is refused; transfer ownership first"]
    B -->|No| J["Remove memberships and run any application deletion hook"]
    J -->|Completes| D["Account Kit deletes account and memberships together"]
    J -->|Fails| L["Deletion rolls back; account and memberships remain"]
```

## Code flow

Scope: package behaviour and host callback boundary; the application owns its screens and scope records; Account Kit owns the deletion transaction and its commit.

```mermaid
flowchart TD
    A["Account Kit confirms actor and holds user lock; calls onAccountDeletingTransaction(user, trx)"] --> B["memberships.prepareAccountDeletion requires same trx"]
    B --> C["read memberships and lock involved scopes"]
    C --> D{"Owner role configured and any active owner membership?"}
    D -->|Yes| E["throw LAST_OWNER; Kit transaction rolls back"]
    D -->|No| F["delete memberships and emit membership.removed with reason account_deleted"]
    F -->|Succeeds| J["Run optional options.onAccountDeletingTransaction(user, trx)"]
    F -->|Throws| K["Kit transaction rolls back"]
    J -->|Throws| K
    J -->|Completes or omitted| G["Kit deletes account rows and user in same trx and commits"]
    G -->|Transaction fails before commit| K
    G --> H["Kit attempts deletion notice and lifecycle event"]
    H -->|Follow-up fails| I["Error propagates; account remains deleted"]
```

**Code references:** [callback](../src/account_kit_callbacks.ts), [callback options](../src/account_kit_types.ts), [prepareAccountDeletion](../src/memberships.ts#L955), [Account Kit deletion](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/3f6802b2079ab50b80502110c4475063e5e3d806/src/account_deletion.ts).
