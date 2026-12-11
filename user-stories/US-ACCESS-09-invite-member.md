# US-ACCESS-09 — Invite a person to a scope

As an active team member allowed to invite, I want to invite a person to a scope so that a permitted teammate can bring another person into the scope.

**Status:** Current when Account Kit invitations are enabled and the relevant Access Control callback is wired
**Access:** Inviter has an active canonical-scope membership and `invitations:manage` and passes the configured admission policy. The role must be valid, non-owner and at or below inviter rank.
**Entry:** Account Kit `invitations.send` invokes `accessControlKitCallbacks().authorize.invite`; app owns invitation entry/UI.
**Documentation:** [account-kit.md](../docs/guide/account-kit.md)
**Source:** [src/account_kit_callbacks.ts](../src/account_kit_callbacks.ts)
**Coverage:** [`tests/account_kit.spec.ts`](../tests/account_kit.spec.ts)

## Acceptance criteria

- `invitations.send({ actorId, email, role, scope })` requires an existing actor, a recipient email, a role and a canonical scope for this integration. The Access Control callback receives the actor, role and scope, plus the transaction on the recheck. Account Kit validates the email and handles recipient eligibility; its role input is a string of 1–64 characters. A registered address is refused in preflight and checked again inside the write transaction. An unexpired invitation for the same normalized email and scope is refused as already pending.
- With `admission: 'required'`, a missing Account Admission provider refuses the request. The default `'optional'` checks admission when the provider is registered. `false` skips admission. When checked, admission must return true. See [admission modes](../docs/guide/account-kit.md#admission).
- Role above inviter, unknown role, owner role, noncanonical scope (including string-key case differing from the stored parent) or missing permission is denied.
- Account Kit checks invite permission in preflight and again in the write transaction; delivery follows commit. If delivery fails, the invitation remains pending.

## User flow

```mermaid
flowchart TD
    A["Member asks to invite a person with a role"] --> B{"Membership, role and configured admission checks pass?"}
    B -->|No| C["Account Kit refuses invitation"]
    B -->|Yes| R{"Recipient unregistered and no equivalent live invitation?"}
    R -->|No| C
    R -->|Yes| D["Account Kit stores invitation and attempts notice"]
    D -->|Delivery fails| E["Invitation remains pending; host handles delivery failure"]
```

## Code flow

Scope: package behaviour; the host owns team records, page rendering, route placement, record-level policy, and trusted operations outside the package callback.

```mermaid
flowchart TD
    A["Account Kit invitations.send validates inputs and loads actor"] --> B["accessControlKitCallbacks authorize.invite"]
    B --> C["reject unknown or owner invitation role; resolve canonical scope and active membership"]
    C --> D["Require invitations:manage, apply configured checkAdmission, then compare role rank"]
    D --> E{"Allowed?"}
    E -->|No, including missing required provider| F["return false; Kit denies"]
    E -->|Yes| P["Kit checks actor throttle, recipient registration and recipient throttle"]
    P -->|Refused| R["Kit refuses send"]
    P -->|Passes| G["storeInvitation locks and reloads actor; deletes expired rows for email and scope; rechecks authorize.invite and recipient registration"]
    G -->|Refused| R
    G --> S["Insert invitation"]
    S -->|Live duplicate| R2["Throw INVITATION_PENDING"]
    S -->|Committed| H["Kit attempts delivery and lifecycle follow-up"]
    H -->|Completes| H2["Kit returns the invitation"]
    H -->|Follow-up fails| I["Error propagates; invitation remains committed"]
```

**Code references:** [admission options](../src/account_kit_types.ts), [callback factory](../src/account_kit_callbacks.ts), [Kit guide](../docs/guide/account-kit.md), [Account Kit sendInvitation](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/1057020503e4035a7d70e6318c05027206b6a120/src/invitations.ts).
