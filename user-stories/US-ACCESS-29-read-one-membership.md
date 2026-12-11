# US-ACCESS-29 — Read one membership

As a host application developer, I want to distinguish a stored membership from an eligible active member when loading a scope.

**Status:** Current
**Access:** Host supplies scope and user keys.
**Entry:** Call `getMembership(scopeId, userId, trx?)`, `find(scopeId, userId, trx?)` or `findActive(scopeId, userId, trx?)` on `access.memberships`.
**Documentation:** [Guide](../docs/guide/memberships.md)
**Source:** [src/memberships.ts](../src/memberships.ts)
**Coverage:** [memberships.spec.ts](../tests/memberships.spec.ts), [membership_storage.spec.ts](../tests/membership_storage.spec.ts)

## Acceptance criteria

- getMembership and its alias find normalise the configured keys, resolve stored spelling and return a membership or null. Suspended rows are returned. These reads accept an optional transaction and acquire no locks. The host controls who may see the row.
- findActive returns null for absent or suspended rows. It returns a typed active membership for a configured role and raises E_ACCESS_CONTROL_UNKNOWN_ROLE for an active row outside the matrix.
- Invalid input or stored keys raise `E_ACCESS_CONTROL_INVALID_INPUT`. An unreadable role value, invalid stored status or invalid required timestamp raise `E_ACCESS_CONTROL_INVALID_CONFIG`. Historical role strings remain visible through `getMembership` and `find`.

## User flow

```mermaid
flowchart TD
    A["Host requests membership"] --> B{"Needs an active role?"}
    B -->|No| C["Read stored row or null"]
    B -->|Yes| D["Read eligible member or handle absence or error"]
```

## Code flow

```mermaid
flowchart TD
    A["findActive"] --> F["find"]
    F --> G["find delegates to getMembership"]
    A1["Direct find call"] --> F
    G --> B["getMembership normalizes and resolves keys, then reads without locks"]
    B0["Direct getMembership call"] --> B
    B --> X["Invalid key or stored data: error propagates"]
    B --> H{"findActive caller?"}
    H -->|No| J["Return stored row or null"]
    H -->|Yes| C{"Present and active?"}
    C -->|No| D["Return null"]
    C -->|Yes| K{"Configured role?"}
    K -->|Yes| E["Return typed active membership"]
    K -->|No| R["Throw UNKNOWN_ROLE"]
```

**Code references:** [getMembership, find and findActive](../src/memberships.ts), [stored key resolution](../src/stored_keys.ts).
