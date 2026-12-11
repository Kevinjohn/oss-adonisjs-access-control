# US-ACCESS-11 — Apply cross-scope identity administration rules

As an application administrator, I want to apply cross-scope identity administration rules so that a global account action respects every scope’s role rules.

**Status:** Current when host checks before protected account operation
**Access:** For another account, actor must be able to manage target in every target scope; another target with no memberships cannot be administered. Self-administration is allowed even with no memberships.
**Entry:** Host invokes `memberships.assertCanAdministerIdentity` immediately before an Account Kit identity-wide operation.
**Documentation:** [rules.md](../docs/guide/rules.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [`tests/memberships_trusted.spec.ts`](../tests/memberships_trusted.spec.ts), [`tests/memberships_concurrency.spec.ts`](../tests/memberships_concurrency.spec.ts)

## Acceptance criteria

- The assertion locks both users and only the target’s scopes. It checks active actor memberships in those scopes against all target memberships, including suspended ones. To read full role maps instead, use [US-ACCESS-33](US-ACCESS-33-read-identity-role-maps.md).
- Self-administration is allowed even with no memberships. For another target, an empty target map denies; any target scope where actor is absent, too low-ranked, or target owns scope denies the operation.
- Assertion covers authorization at check time only; it uses the supplied transaction or the runner's own. The assertion returns without a payload. A separate Account Kit operation owns its own transaction. If a scope disappears before locking or the target scope set changes between reads, retry from a fresh transaction after `E_ACCESS_CONTROL_CONFLICT`.

## User flow

```mermaid
flowchart TD
    A["Actor requests an identity-wide password or session action"] --> B["Application checks every target scope"]
    B -->|Membership scopes changed| R["Retry with a fresh transaction"]
    R --> B
    B --> C{"Self-service or allowed across every nonempty target scope?"}
    C -->|No| D["Action is refused"]
    C -->|Yes| E["Host proceeds with Account Kit operation"]
```

## Code flow

Scope: package behaviour; the host owns team records, page rendering, route placement, record-level policy, and trusted operations outside the package callback.

```mermaid
flowchart TD
    A["assertCanAdministerIdentity({ actorId, targetId, trx? })"] --> B["Reuse or open trx, normalize and resolve stored user IDs"]
    B --> R["readTargetScopeRoles locks both user rows, reads target memberships and locks only those scopes"]
    R --> T["Read current target rows and compare scope sets"]
    R -->|Scope disappeared| X["Throw CONFLICT"]
    T -->|Scope set differs| X
    T -->|Matches| U["Read current active actor roles in the target scopes"]
    U --> C["canAdministerIdentity allows self first; otherwise refuses empty target map and checks every target scope"]
    C --> D{"Allowed?"}
    D -->|No| E["throw FORBIDDEN"]
    D -->|Yes| F["return to host for separate Kit operation"]
```

**Code references:** [identity methods](../src/memberships.ts), [predicate](../src/rules.ts), [rules guide](../docs/guide/rules.md)
