# US-ACCESS-19 — View scopes I belong to

As a signed-in account holder, I want to see my memberships so that I can choose which scope to enter.

**Status:** Current as a service read; the application supplies the route and page.
**Access:** For `listForUser` and `listScopesForUser`, the host derives `userId` from the authenticated effective account. `listForUsers` accepts any user IDs, so the host first authorizes the caller to read the memberships of every account in the list.
**Entry:** Host account/team switcher calls `memberships.listForUser(userId, trx?)` for full records or `memberships.listScopesForUser(input)` for scope IDs. An account list that the host has authorized calls `memberships.listForUsers(userIds, options?)` for several users.
**Documentation:** [Membership operations](../docs/guide/memberships.md)
**Source:** [MembershipService list queries](../src/memberships.ts)
**Coverage:** [`tests/memberships.spec.ts`](../tests/memberships.spec.ts)

## Acceptance criteria

- The returned memberships include scope ID, user ID, role, status and timestamps for that user, including suspended memberships, ordered by creation instant then `id`. SQLite compares `created_at` using its normalized instant.
- `MembershipService.listScopesForUser({ userId, status?, role?, permission?, trx? })` returns unique matching scope IDs sorted in ascending `String(key)` code-unit order. Choose `active` (default), `suspended` or `all`. Optional role and permission filters must both match when supplied. Historical roles cannot match a permission. An unknown role raises `E_ACCESS_CONTROL_UNKNOWN_ROLE`. An invalid status, non-string role or unknown permission raises `E_ACCESS_CONTROL_INVALID_INPUT`.
- `MembershipService.listForUsers(userIds, { status?, trx? })` returns a `Map` with an entry for every requested ID, keyed as passed, and an empty array for a user without matching memberships. Each list matches `listForUser`. `status` is `all` (default, including suspended memberships) or `active`. A host checking whether an account belongs only to another scope uses `all`, because `active` makes a suspended-only member look unassigned. An invalid ID or status raises `E_ACCESS_CONTROL_INVALID_INPUT`, and an empty list runs no query.
- For a self-service read, the host uses the effective authenticated account ID, not a user ID supplied by an untrusted client.
- These list reads do not authorize scope access; the destination route still runs account middleware, scope middleware and Bouncer.

## User flow

```mermaid
flowchart TD
    A["Signed-in person opens the scope switcher"] --> B["Application loads memberships or matching scope IDs"]
    B -->|Invalid filters| G["Host corrects the request"]
    G --> B
    B -->|Valid request| C{"Any matching memberships?"}
    C -->|No| D["See no scopes available"]
    C -->|Yes| E["Choose a scope"]
    E --> F["Destination route checks current access again"]
```

## Code flow

Scope: service read only; host owns identity binding, authorization of account lists, route and presentation.

```mermaid
flowchart TD
    A["Host derives the effective user ID"] --> B["listForUser validates the key"]
    A --> F["listScopesForUser validates key, status, role and permission"]
    F -->|Invalid filter| G["Reject the request before reading"]
    F -->|Valid| C["Resolve stored user ID and call #readAll without locks"]
    B --> C
    C -->|Full records| D["Return memberships in creation order"]
    C -->|IDs only| H["Apply filters and sortUniqueKeys"]
    H --> E["Host renders choices and authorizes the destination separately"]
    D --> E
    I["Host authorizes an account list"] --> J["listForUsers validates status and every key"]
    J -->|Invalid input| G
    J -->|Valid| K["Resolve stored user IDs and read memberships in batches without locks"]
    K --> L["Filter by status and return a Map with every requested ID"]
    L --> M["Host filters or renders the account list"]
```

**Code references:** [listForUser, listForUsers and listScopesForUser](../src/memberships.ts), [filters](../src/membership_types.ts), [scope middleware](../src/middleware/main.ts)
