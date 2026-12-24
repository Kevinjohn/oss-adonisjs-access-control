# US-ACCESS-22 — Diagnose the Access Control installation

As an application operator, I want to diagnose the Access Control installation so that I can find schema or configuration mismatches before traffic depends on them.

**Status:** Operator
**Access:** Operator runs diagnostic command against configured database/schema.
**Entry:** Run `node ace access-control:doctor [--scope=<id>] [--json]` after migration and required setup. The application and its peers, providers and configuration must load first.
**Documentation:** [Doctor checks](../docs/guide/changing-roles.md#the-doctor)
**Source:** [AccessControlDoctor](../commands/doctor.ts), [runDoctor](../src/doctor.ts), [manifest loading](../src/package_root.ts)
**Coverage:** [`tests/doctor.spec.ts`](../tests/doctor.spec.ts)

## Acceptance criteria

- Owner diagnostics count all matching scope groups and return up to 20 ordered scope IDs for each finding. A report count can exceed its sample length. Role and status comparisons use exact case even on MySQL.

- With no flags, the command checks all scopes and prints named results, counts and up to 20 sample IDs. Optional `--scope=<id>` restricts row checks to one normalized configured scope; `--json` prints the report as JSON.
- `runDoctor` checks that the configured memberships table and required columns exist. If present, it checks the unconditional unique scope/user pair and both restrictive parent foreign keys across the entire table, then reports null or unrecognized roles and statuses, null or unreadable timestamps, and orphan user/scope references. A row contributes once to `invalid_timestamp` if either timestamp cannot be read.
- When an owner role is configured, the doctor checks grouped scopes for zero or multiple active owners and separately reports inactive owner rows as `suspended_owner`. Empty scopes are outside the grouping. The shared [checks table](../docs/guide/changing-roles.md#the-doctor) gives the row and invitation checks, including invalid stored keys, SQLite paging timestamp format, historical/owner invitation roles, and missing or noncanonical invitation scopes. The `users_table_mismatch` check compares the configured users table with the Account Kit reset-token foreign key.
- The command reads the expected Account Kit version from the Access Control peer declaration and checks for an exact match (v0.17.6 for Access Control v0.10.6). After the application starts, a missing package or different version produces an `account_kit_version` finding. An unreadable installed manifest or one without a string version prevents the check from running. If the application fails to start, repair the dependency installation before retrying.
- Exit code is 0 when checks are clean, 1 when checks find inconsistencies, and 2 when a check cannot run. The database checks use one read transaction snapshot on SQLite, PostgreSQL and MySQL. The command writes nothing and takes no explicit row locks.
- Apart from the specific unique-pair and foreign-key checks, it does not validate database column types or all indexes, replace operational checks, or repair data; copy the published migration body and correct reported issues before cutover.

## User flow

```mermaid
flowchart TD
    A["Operator runs doctor with optional scope or JSON output"] --> P{"Application starts?"}
    P -->|No| Q["Fix startup or dependency issue and retry"]
    P -->|Yes| B{"Checks can run?"}
    B -->|No| C["Read error; command exits 2"]
    B -->|Yes| D{"Any schema, membership, owner or version inconsistency?"}
    D -->|Yes| E["Read report and correct issue; command exits 1"]
    D -->|No| F["Read clean report; command exits 0"]
```

## Code flow

Scope: read-only Ace command through package diagnostics and report presentation.

```mermaid
flowchart TD
    P["Ace starts the application"] -->|Starts| A["AccessControlDoctor.run"]
    P -->|Startup fails| Q["Ace reports startup failure"]
    A --> B["Resolve access_control.manager and lucid.db"]
    B -->|Resolution fails| X
    B -->|Resolved| C["readAccountKitVersions uses readPackageManifest to find both manifests by package name"]
    C -->|Version lookup throws| X["Report inability to run and exit 2"]
    C -->|Lookup completes| R["runDoctor"]
    R --> D["Open the read snapshot and check the table and required columns"]
    R -->|Check throws| X
    D -->|Missing table or column| F["checkAccountKitVersion compares installed and declared versions exactly"]
    D -->|Present| I["Inspect unique pair and restrictive parent foreign keys"]
    I --> E["Resolve optional scope; scan memberships for value, key, timestamp, owner and parent findings"]
    E -->|Bad scope or query fails| X
    E --> K["Check live scoped invitation roles and parents; check the Kit reset-token user reference"]
    K --> F
    F --> G["Render JSON or named counts/sample IDs"]
    G --> H["Set exit 0 if clean or 1 if findings"]
```

**Code references:** [AccessControlDoctor flags and run](../commands/doctor.ts), [runDoctor and readAccountKitVersions](../src/doctor.ts), [declared peer](../package.json), [setup guide](../docs/guide/setup.md#check-the-installation), [adoption limits](../docs/guide/adopting.md).
