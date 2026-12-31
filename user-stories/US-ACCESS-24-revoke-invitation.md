# US-ACCESS-24 — Revoke a pending invitation

As an active member authorized to manage invitations, I want to revoke a pending invitation so that authorized teammates can revoke invitations that should no longer be accepted.

**Status:** Current when Account Kit invitations are enabled and the relevant Access Control callback is wired
**Access:** Actor has an active membership in the canonical invitation scope and `invitations:manage`, passes the configured admission policy and can manage the invitation’s role.
**Entry:** `invitations.revoke({ actorId, invitationId, scope? })` invokes `authorize.manageInvitation` from Access Control callback.
**Documentation:** [account-kit.md](../docs/guide/account-kit.md)
**Source:** [src/account_kit_callbacks.ts](../src/account_kit_callbacks.ts)
**Coverage:** [`tests/account_kit.spec.ts`](../tests/account_kit.spec.ts)

## Acceptance criteria

- Supply the expected `scope` to restrict the operation to that invitation scope. Account Kit checks the exact stored scope before calling Access Control. A mismatch looks like a missing invitation. Omission leaves the lookup unrestricted by scope, while the callback still authorizes the invitation's own scope. Explicit `null` selects global invitations, which lack the membership scope this callback requires.

- `invitationId` is a positive safe integer. Account Kit only revokes an unexpired invitation the actor may manage. Missing or expired rows return `E_ACCOUNT_KIT_INVITATION_NOT_FOUND` (404); failed authorization returns `E_ACCOUNT_KIT_INVITATION_MANAGEMENT_DENIED` (404).
- Callback checks the invitation’s own canonical scope and role before allowing revoke.
- Unknown role, owner role, role above actor, missing membership/permission or failed admission denies revoke.
- With `admission: 'required'`, a missing Account Admission provider refuses the request. The default `'optional'` checks admission when the provider is registered. `false` skips admission. When checked, admission must return true. See [admission modes](../docs/guide/account-kit.md#admission).
- Access Control authorizes only; Account Kit deletes the invitation, then runs its lifecycle follow-up after committing. A follow-up failure leaves the invitation deleted.

## User flow

```mermaid
flowchart TD
    A["Member chooses to revoke a pending invitation"] --> B{"Scope matches, invitation unexpired and actor authorized?"}
    B -->|No| C["Revocation is refused"]
    B -->|Yes| D["Invitation can no longer be accepted"]
    D -->|Follow-up fails| E["Host handles error; invitation remains deleted"]
```

## Code flow

Scope: package behaviour and host callback boundary; the application owns its screens and scope records; Account Kit owns the transaction and its commit, and the package callback only authorizes.

```mermaid
flowchart TD
    A["lockManagedInvitation locks the actor and checks the invitation against any expected scope"] -->|Missing, expired or wrong scope| N["Throw INVITATION_NOT_FOUND"]
    A -->|Found unexpired row| B["authorize.manageInvitation: reject unknown or owner role; resolve canonical scope and active membership"]
    B --> C["Require invitations:manage, apply configured checkAdmission, then compare role rank"]
    C --> D{"Allowed?"}
    D -->|No, including missing required provider| E["return false; Kit refuses"]
    D -->|Yes| S["Delete only while invitation is still unexpired and matches any expected scope"]
    S -->|No row deleted| N
    S -->|One row deleted| F["Commit revocation"]
    F --> G["Kit runs lifecycle follow-up"]
    G -->|Completes| J["Resolve void"]
    G -->|Follow-up fails| H["Error propagates; deletion remains committed"]
```

**Code references:** [admission options](../src/account_kit_types.ts), [manageInvitation callback](../src/account_kit_callbacks.ts), [invitation rules](../docs/guide/account-kit.md), [Account Kit revoke](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/4deb21c479db1ebfda636298443cd5f1203ee607/src/invitation_management.ts).
