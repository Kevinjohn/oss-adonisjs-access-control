# US-ACCESS-17 — List pending invitations

As an active member allowed to manage invitations, I want to list pending invitations so that I can review invitations for my scope.

**Status:** Current when Account Kit invitations are enabled and the relevant Access Control callback is wired
**Access:** Actor has an active membership in the canonical current scope and `invitations:manage` and passes the configured admission policy.
**Entry:** Account Kit `invitations.list({ actorId, scope, limit?, cursor? })` invokes `accessControlKitCallbacks().authorize.listInvitations`.
**Documentation:** [account-kit.md](../docs/guide/account-kit.md)
**Source:** [src/account_kit_callbacks.ts](../src/account_kit_callbacks.ts)
**Coverage:** [`tests/account_kit.spec.ts`](../tests/account_kit.spec.ts)

## Acceptance criteria

- With `admission: 'required'`, a missing Account Admission provider refuses the request. The default `'optional'` (also `true`) checks admission when the provider is registered. `false` skips admission. When checked, admission must return true. See [admission modes](../docs/guide/account-kit.md#admission).
- A scope is required for authorization: a list call without `scope` reaches the callback with an empty context and is refused.
- Account Kit returns unexpired invitations for the authorized scope, ordered by creation time and ID. `limit` defaults to 25 and accepts integers from 1 to 100. An optional `cursor` resumes the page. The result contains `items` and `nextCursor` (null at the end). The host owns page rendering.

## User flow

```mermaid
flowchart TD
    A["Member requests pending invitations for a scope"] --> B{"Membership permission and configured admission checks pass?"}
    B -->|No| C["Account Kit refuses listing"]
    B -->|Yes| D["Host receives invitation page"]
```

## Code flow

Scope: the package callback authorizes; Account Kit performs the invitation query and response.

```mermaid
flowchart TD
    A["Account Kit invitations.list validates page arguments and loads actor"] --> B["authorize.listInvitations(actor, context)"]
    B --> C["resolve active membership and canonical scope"]
    C --> D["Require invitations:manage, then apply configured checkAdmission"]
    D --> E{"Allowed?"}
    E -->|No, including missing required provider| F["return false; Kit refuses"]
    E -->|Yes| G["Kit queries unexpired scoped rows and returns items and nextCursor"]
```

**Code references:** [admission options](../src/account_kit_types.ts), [callbacks](../src/account_kit_callbacks.ts), [membership rules](../docs/guide/rules.md), [Account Kit invitation listing](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/3f6802b2079ab50b80502110c4475063e5e3d806/src/invitation_management.ts).
