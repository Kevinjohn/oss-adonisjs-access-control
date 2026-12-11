# US-ACCESS-20 — Protect scope ownership during account deletion

As an application integrator, I want to protect scope ownership during account deletion so that account deletion removes its memberships without leaving an ownerless scope.

**Status:** Current when Account Kit account deletion is enabled and the Access Control deletion hook is wired
**Access:** Account Kit owns deletion; Access Control callback refuses deletion while account has owner membership, including suspended.
**Entry:** Account Kit `accountData.delete({ actorId, currentPassword?, recentProof? })` invokes the `onAccountDeletingTransaction` callback, which calls `memberships.prepareAccountDeletion` in the Kit transaction. Pass an optional application callback to `accessControlKitCallbacks({ onAccountDeletingTransaction })` to compose it with that cleanup.
**Documentation:** [account-kit.md](../docs/guide/account-kit.md)
**Source:** [src/account_kit_callbacks.ts](../src/account_kit_callbacks.ts)
**Coverage:** [`tests/memberships_trusted.spec.ts`](../tests/memberships_trusted.spec.ts)

## Acceptance criteria

- Account Kit requires `currentPassword` for a password-backed account. A passwordless account needs social authentication enabled and a one-time `recentProof` for `account_delete` consumed in the deletion transaction. A rollback restores the proof. Proof refusal stops the operation before the Access Control callback.
- Membership rows are removed in the Kit deletion transaction when no owner membership blocks it.
- If account owns any scope even when suspended, deletion raises `E_ACCESS_CONTROL_LAST_OWNER`; host transfers ownership first.
- The package owns membership removal; the application owns its scope and business records. If supplied, the application callback receives `(user, trx)` after membership removal and its change callbacks complete, before Account Kit deletes the account. A failure here rolls back the deletion transaction, including membership removal. Deletion notice or lifecycle follow-up failure is reported after commit and does not restore the account or memberships.

## User flow

```mermaid
flowchart TD
    A["Account holder requests account deletion"] --> P{"Account Kit accepts proof?"}
    P -->|No| Q["Request refused before membership cleanup"]
    P -->|Yes| B{"Account holds the owner role in any scope, including suspended?"}
    B -->|Yes| C["Deletion is refused; transfer ownership first"]
    B -->|No| J["Remove memberships and run any application deletion hook"]
    J -->|Completes| D["Account Kit deletes account and memberships together"]
    J -->|Fails| L["Deletion rolls back; account and memberships remain"]
```

## Code flow

Scope: package behaviour and host callback boundary; the application owns its screens and scope records; Account Kit owns the deletion transaction and its commit.

```mermaid
flowchart TD
    A["Account Kit checks capability, then locks and confirms actor"] -->|Proof refused| P["Reject before membership cleanup"]
    A -->|Confirmed| A1["Call onAccountDeletingTransaction(user, trx)"] --> B["memberships.prepareAccountDeletion requires same trx"]
    B --> R["Resolve user key and read memberships"]
    R -->|No memberships| T["Ask runner to lock user row; on SQLite this verifies the Kit writer lock"]
    R -->|Memberships found| C["Lock discovered scopes, then reread current memberships"]
    T --> C
    C -->|Discovered scope disappears or storage fails| K
    C --> D{"Owner role configured and any owner membership, including suspended?"}
    D -->|Yes| E["throw LAST_OWNER; Kit transaction rolls back"]
    D -->|No| F["delete memberships and emit membership.removed with reason account_deleted"]
    F -->|Succeeds| J["Run optional options.onAccountDeletingTransaction(user, trx)"]
    F -->|Throws| K["Kit transaction rolls back"]
    J -->|Throws| K
    J -->|Completes or omitted| G["Kit deletes account rows and user in same trx and commits"]
    G -->|Transaction fails before commit| K
    G -->|Commit| H["Kit attempts deletion notice and lifecycle event"]
    H -->|Follow-up fails| I["Error propagates; account remains deleted"]
```

**Code references:** [Account Kit actor confirmation](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/actor_confirmation.ts), [callback](../src/account_kit_callbacks.ts), [callback options](../src/account_kit_types.ts), [prepareAccountDeletion](../src/memberships.ts), [Account Kit deletion](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/account_deletion.ts).
