# US-ACCESS-23 — Resend a pending invitation

As an active member authorized to manage invitations, I want to resend a pending invitation so that authorized teammates can remind invitees without widening invitation authority.

**Status:** Current when Account Kit invitations are enabled and the relevant Access Control callback is wired
**Access:** Actor has an active membership in the canonical invitation scope and `invitations:manage`, passes the configured admission policy and can manage the invitation’s role.
**Entry:** Account Kit `invitations.resend` invokes `authorize.manageInvitation` and then `authorize.invite` for the invitation's role and scope, from the Access Control callbacks. Kit runs both in preflight and again inside the write transaction, after locking an unexpired invitation.
**Documentation:** [account-kit.md](../docs/guide/account-kit.md)
**Source:** [src/account_kit_callbacks.ts](../src/account_kit_callbacks.ts)
**Coverage:** [`tests/account_kit.spec.ts`](../tests/account_kit.spec.ts)

## Acceptance criteria

- Supply the expected `scope` to restrict the operation to that invitation scope. Account Kit checks the exact stored scope before calling Access Control. A mismatch looks like a missing invitation. Omission leaves the lookup unrestricted by scope, while the callback still authorizes the invitation's own scope. Explicit `null` selects global invitations, which lack the membership scope this callback requires.

- Call `invitations.resend({ actorId, invitationId, scope? })` with a positive safe integer invitation ID. Account Kit refuses a registered recipient in both preflight and the write transaction. A missing or expired invitation returns `E_ACCOUNT_KIT_INVITATION_NOT_FOUND` (404). Send a new invitation if the old one expired.
- Callback checks the invitation’s own canonical scope and role, not a client-selected replacement.
- Unknown role, owner role, role above actor, missing membership/permission or failed admission denies resend.
- With `admission: 'required'`, a missing Account Admission provider refuses the request. The default `'optional'` checks admission when the provider is registered. `false` skips admission. When checked, admission must return true. See [admission modes](../docs/guide/account-kit.md#admission).
- Access Control authorizes only; Account Kit applies actor and invitation throttles after preflight. If allowed, it replaces the token and expiry in the write transaction, then sends the replacement invitation notification after commit. Delivery can fail after the old link has been invalidated.
- Account Kit reports a denial from either callback as a not-found error (`E_ACCOUNT_KIT_INVITATION_MANAGEMENT_DENIED`, status 404).

## User flow

```mermaid
flowchart TD
    A["Member requests invitation resend"] --> B{"Invitation in the expected scope, unexpired, recipient unregistered and actor authorized?"}
    B -->|No| C["Account Kit refuses resend"]
    B -->|Yes| D["Account Kit rotates the link and attempts notice"]
    D -->|Delivery fails| E["Old link remains invalid; host handles delivery failure"]
```

## Code flow

Scope: package behaviour and host callback boundary; the application owns its screens and scope records; Account Kit owns the transaction and its commit, and the package callback only authorizes.

```mermaid
flowchart TD
    A["lockResendable loads actor and unexpired invitation under lock and checks any expected scope"] -->|Missing, expired or wrong scope| N["Throw INVITATION_NOT_FOUND"]
    A -->|Found| B["authorize.manageInvitation: check role, canonical scope, active membership and permission, then apply configured checkAdmission and compare rank"]
    B --> D{"Allowed?"}
    D -->|No, including missing required provider| E["Return false; Kit refuses with not-found error"]
    D -->|Yes| C["Kit invokes authorize.invite; repeat the checks with invitation role and scope"]
    C --> Q{"Allowed?"}
    Q -->|No| E
    Q -->|Yes| R{"Recipient address already registered?"}
    R -->|Yes| X["Throw EMAIL_ALREADY_REGISTERED"]
    R -->|No| P{"Preflight?"}
    P -->|Yes| W["Commit preflight and consume both throttles before the write transaction"]
    W -->|Throttled| T["Stop before rotation"]
    W -->|Allowed| A
    P -->|No| S["Update token and expiry only if row is still unexpired and matches any expected scope"]
    S -->|No row updated| N
    S -->|One row updated| V{"Reloaded row has the original scope?"}
    V -->|No| N
    V -->|Yes| F["Commit rotation"]
    F --> G["Kit attempts provision and lifecycle follow-up"]
    G -->|Completes| J["Return rotated invitation"]
    G -->|Follow-up fails| H["Error propagates; rotation remains committed"]
```

**Code references:** [admission options](../src/account_kit_types.ts), [manageInvitation and invite callbacks](../src/account_kit_callbacks.ts), [invitation rules](../docs/guide/account-kit.md), [Account Kit resend](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/4deb21c479db1ebfda636298443cd5f1203ee607/src/invitation_management.ts).
