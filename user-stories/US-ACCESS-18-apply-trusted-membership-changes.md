# US-ACCESS-18 — Grant a membership after application approval

As an application lifecycle integration, I want to grant a membership after application approval so that application-specific eligibility can create scope access.

**Status:** Current
**Access:** Trusted callback only; host must authorize the change and keep provided Kit/application transaction. Never expose actorless methods to raw request input.
**Entry:** Trusted application code calls `memberships.grant({ scopeId, userId, role, trx })` after its own admission or eligibility check.
**Documentation:** [memberships.md](../docs/guide/memberships.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [`tests/memberships_trusted.spec.ts`](../tests/memberships_trusted.spec.ts)

## Acceptance criteria

- `grant` creates a non-owner membership only after the application has independently authorized it; it requires the Kit runner transaction and refuses a missing user, missing scope, duplicate membership, or an empty scope when owner rules are enabled.
- The method has no actor authorization of its own. Host keeps it behind its admission/eligibility policy and passes the existing Kit transaction. The result is the new active membership. The hook runs inside that transaction.

## User flow

```mermaid
flowchart TD
    A["Application approves a user under its own eligibility policy"] --> B["Call grant in existing transaction"]
    B --> C{"Known user, scope and non-owner role; no duplicate and owner-enabled scope is not empty?"}
    C -->|No| D["Transaction receives domain error"]
    C -->|Yes| E["Membership is created transactionally"]
```

## Code flow

Scope: trusted membership creation; application eligibility and transaction commit belong to the host.

```mermaid
flowchart TD
    A["MembershipService.grant(input)"] --> B["require caller trx; validate known non-owner role; normalize and lock user/scope"]
    B --> C["check user exists, not already member, and owner-enabled scope is not empty"]
    C --> D{"All checks pass?"}
    D -->|No| E["throw domain error"]
    D -->|Yes| F["Insert active membership, await membership.granted hook and return membership"]
    F --> G["caller commits surrounding transaction"]
```

**Code references:** [trusted methods](../src/memberships.ts), [transaction guidance](../docs/guide/memberships.md)
