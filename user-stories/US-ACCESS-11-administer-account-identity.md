# US-ACCESS-11 — Apply cross-scope identity administration rules

As an application administrator, I want to apply cross-scope identity administration rules so that a global account action respects every scope’s role rules.

**Status:** Current when host checks before protected account operation
**Access:** For another account, actor must be able to manage target in every target scope; another target with no memberships cannot be administered. Self-administration is allowed even with no memberships.
**Entry:** Host invokes `memberships.assertCanAdministerIdentity` immediately before an Account Kit identity-wide operation.
**Documentation:** [rules.md](../docs/guide/rules.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [`tests/memberships_trusted.spec.ts`](../tests/memberships_trusted.spec.ts), [`tests/memberships_concurrency.spec.ts`](../tests/memberships_concurrency.spec.ts)

## Acceptance criteria

- Actor map contains active memberships; target map includes suspended memberships and is loaded under locks.
- Self-administration is allowed even with no memberships. For another target, an empty target map denies; any target scope where actor is absent, too low-ranked, or target owns scope denies the operation.
- Assertion covers authorization at check time only; it uses the supplied transaction or the runner's own. A separate Account Kit operation is not made atomic with that check.

## User flow

```mermaid
flowchart TD
    A["Actor requests an identity-wide password or session action"] --> B["Application checks every target scope"]
    B --> C{"Self-service or allowed across every nonempty target scope?"}
    C -->|No| D["Action is refused"]
    C -->|Yes| E["Host proceeds with Account Kit operation"]
```

## Code flow

Scope: package behaviour; the host owns team records, page rendering, route placement, record-level policy, and trusted operations outside the package callback.

```mermaid
flowchart TD
    A["assertCanAdministerIdentity({ actorId, targetId, trx? })"] --> B["Reuse or open trx; resolve stored user IDs; identityRoles locks users, reads memberships, locks union of scopes, re-reads memberships (changed set: CONFLICT), builds role maps"]
    B --> C["canAdministerIdentity allows self first; otherwise refuses empty target map and checks every target scope"]
    C --> D{"Allowed?"}
    D -->|No| E["throw FORBIDDEN"]
    D -->|Yes| F["return to host for separate Kit operation"]
```

**Code references:** [identity methods](../src/memberships.ts), [predicate](../src/rules.ts), [rules guide](../docs/guide/rules.md)
