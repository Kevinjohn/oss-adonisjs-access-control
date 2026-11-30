# US-ACCESS-24 — Revoke a pending invitation

As an active member authorized to manage invitations, I want to revoke a pending invitation so that authorized teammates can revoke invitations that should no longer be accepted.

**Status:** Current when Account Kit invitations are enabled and the relevant Access Control callback is wired
**Access:** Actor has an active membership in the canonical invitation scope and `invitations:manage`, passes the configured admission policy and can manage the invitation’s role.
**Entry:** `invitations.revoke({ actorId, invitationId })` invokes `authorize.manageInvitation` from Access Control callback.
**Documentation:** [account-kit.md](../docs/guide/account-kit.md)
**Source:** [src/account_kit_callbacks.ts](../src/account_kit_callbacks.ts)
**Coverage:** [`tests/account_kit.spec.ts`](../tests/account_kit.spec.ts)

## Acceptance criteria

- `invitationId` is a positive safe integer. Account Kit can revoke any retained invitation row the actor is permitted to manage, including an expired row.
- Callback checks the invitation’s own canonical scope and role before allowing revoke.
- Unknown role, owner role, role above actor, missing membership/permission or failed admission denies revoke.
- With `admission: 'required'`, a missing Account Admission provider refuses the request. The default `'optional'` (also `true`) checks admission when the provider is registered. `false` skips admission. When checked, admission must return true. See [admission modes](../docs/guide/account-kit.md#admission).
- Access Control authorizes only; Account Kit deletes the invitation, then runs its lifecycle follow-up after committing. A follow-up failure leaves the invitation deleted.

## User flow

```mermaid
flowchart TD
    A["Member chooses to revoke a pending invitation"] --> B{"Membership, role and configured admission checks pass?"}
    B -->|No| C["Revocation is refused"]
    B -->|Yes| D["Invitation can no longer be accepted"]
    D -->|Follow-up fails| E["Host handles error; invitation remains deleted"]
```

## Code flow

Scope: package behaviour and host callback boundary; the application owns its screens and scope records; Account Kit owns the transaction and its commit, and the package callback only authorizes.

```mermaid
flowchart TD
    A["Kit locks actor and invitation in its transaction; invokes authorize.manageInvitation"] --> B["Reject unknown or owner role; resolve canonical scope and active membership"]
    B --> C["Require invitations:manage, apply configured checkAdmission, then compare role rank"]
    C --> D{"Allowed?"}
    D -->|No, including missing required provider| E["return false; Kit refuses"]
    D -->|Yes| F["Kit deletes invitation and commits"]
    F --> G["Kit runs lifecycle follow-up"]
    G -->|Follow-up fails| H["Error propagates; deletion remains committed"]
```

**Code references:** [admission options](../src/account_kit_types.ts), [manageInvitation callback](../src/account_kit_callbacks.ts), [invitation rules](../docs/guide/account-kit.md), [Account Kit revoke](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/3f6802b2079ab50b80502110c4475063e5e3d806/src/invitation_management.ts).
