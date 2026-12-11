# US-ACCESS-21 — Bootstrap the first member of a scope

As an application operator or trusted scope-creation callback, I want to bootstrap the first member of a scope so that new scopes start with a valid and authorized first member.

**Status:** Current
**Access:** Trusted host code only; method accepts user/scope IDs without actor authorization.
**Entry:** After creating a new scope, host calls `memberships.createFirstMember` from trusted application code.
**Documentation:** [memberships.md](../docs/guide/memberships.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [`tests/memberships_trusted.spec.ts`](../tests/memberships_trusted.spec.ts)

## Acceptance criteria

- The user and scope must exist. Scope must have no existing memberships; occupied scopes refuse with `E_ACCESS_CONTROL_SCOPE_NOT_EMPTY`. Lock or storage failures propagate rather than becoming an occupied-scope refusal.
- Call `memberships.createFirstMember({ scopeId, userId, role?, trx? })`. With `ownerRole`, omit `role` or supply exactly that owner role. Without it, supply a role holding `members:manage`. A missing scope raises `E_ACCESS_CONTROL_SCOPE_NOT_FOUND`.
- Method inserts membership and emits `membership.first_member` inside `#run(input.trx)`: when `trx` is omitted, the configured runner owns transaction commit/rollback; when supplied, it reuses the caller transaction. Host derives IDs from trusted context.

## User flow

```mermaid
flowchart TD
    A["Application creates a new scope"] --> B["Trusted code selects initial user"]
    B --> C{"Scope is empty and role setup is valid?"}
    C -->|No| D["Bootstrap is refused"]
    C -->|Yes| E["First member receives owner or manager role"]
```

## Code flow

Scope: package behaviour and host callback boundary; the application owns scope records; transaction ownership depends on whether input.trx is supplied.

```mermaid
flowchart TD
    A["MembershipService.createFirstMember(input)"] --> B["normalize keys; validate role from ownerRole or supplied manager role"]
    B -->|Invalid input| X["Invalid input: refuse before locking"]
    B --> C["reuse input.trx or open runner transaction; resolve stored keys; lock user then scope"]
    C -->|Scope missing| S["Throw SCOPE_NOT_FOUND"]
    C --> D{"Scope empty?"}
    D -->|No| E["throw SCOPE_NOT_EMPTY error"]
    D -->|Yes| U{"User exists?"}
    U -->|No| V["throw USER_NOT_FOUND"]
    U -->|Yes| F["Insert active membership, await membership.first_member hook and return membership"]
    F --> G["runner commits if trx omitted; otherwise caller commits"]
```

**Code references:** [createFirstMember](../src/memberships.ts), [trusted operations](../docs/guide/memberships.md)
