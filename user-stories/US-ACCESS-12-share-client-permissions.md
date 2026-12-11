# US-ACCESS-12 — Send effective membership permissions to a client

As a client application using team-aware controls, I want to send effective membership permissions to a client so that the client can reflect the effective account’s current access.

**Status:** Current
**Access:** Host derives the client membership summary from effective account membership; the summary is presentational and does not authorize requests.
**Entry:** Host controller calls `accessControl.buildClientMembership(membership)`.
**Documentation:** [client.md](../docs/guide/client.md)
**Source:** [src/client_membership.ts](../src/client_membership.ts)
**Coverage:** [`tests/client_membership.spec.ts`](../tests/client_membership.spec.ts)

## Acceptance criteria

- An active membership with a configured role returns `{ scopeId, role, permissions, assignableRoles }`. The scope ID is a string. `permissions` follows grant declaration order, while `assignableRoles` follows role order and requires `members:manage`. Peer roles can be assignable even when they hold different permissions.
- The standalone helper returns `null` for missing, suspended or unknown-role membership. A scoped HTTP route
  refuses that request with 403 before its controller reaches the helper. It also refuses an unknown role.
- Server still checks each route with scope middleware/Bouncer and application record policy.

## User flow

```mermaid
flowchart TD
    A["Host prepares membership data for a client"] --> B{"Scoped route or standalone helper?"}
    B -->|Scoped route| C{"Active membership with configured role?"}
    C -->|No| D["Scope middleware refuses with 403"]
    C -->|Yes| E["Host sends membership summary"]
    B -->|Standalone| G{"Membership active with configured role?"}
    G -->|No| H["Helper returns null"]
    G -->|Yes| E
    E --> F["Each server request is authorized again"]
```

## Code flow

Scope: package behaviour; the host owns team records, page rendering, route placement, record-level policy, and trusted operations outside the package callback.

```mermaid
flowchart TD
    R["Scoped request runs ScopeMiddleware.handle"] -->|Refused| X["Return forbidden for missing or ineligible membership"]
    R -->|Storage or unexpected failure| X2["Propagate failure"]
    R -->|Allowed| A["AccessControl.buildClientMembership"]
    S["Standalone host supplies a membership or null"] --> A
    A --> B["buildClientMembershipSummary classifies membership and configured role"]
    B --> C{"Active with configured role?"}
    C -->|No| D["return null"]
    C -->|Yes| E["return string scopeId, stored role, permissionsFor(role) and assignableRoles(role)"]
```

**Code references:** [scope route](US-ACCESS-02-enter-scoped-route.md), [instance methods](../src/define.ts), [client membership summary](../src/client_membership.ts), [client guide](../docs/guide/client.md)
