# US-ACCESS-15 — Adopt existing membership data

As an application operator, I want to adopt existing membership data so that access data is reconciled before the application changes over.

**Status:** Operator
**Access:** Migration owner has access to application membership table and follows the documented staged adoption procedure.
**Entry:** Follow adoption guide to map, copy and reconcile existing membership rows before switching services.
**Documentation:** [adopting.md](../docs/guide/adopting.md)
**Source:** [configure](../configure.ts), [published schema](../src/migration_schema.ts), [doctor command](../commands/doctor.ts), [runDoctor](../src/doctor.ts)
**Coverage:** [Published migration stub/schema tests](../tests/migration_stubs.spec.ts), [example copy and pagination test](../tests/adoption_copy.spec.ts); the example does not validate a production host's data copy.

## Acceptance criteria

- Existing table shape and key types are compared with configured membership schema before cutover.
- The application copies into a separate configured table in an app-owned migration after the released table migration. It reconciles counts, keys and roles, and runs the [installation diagnostics](US-ACCESS-22-diagnose-installation.md) before switching reads and writes to the package service.
- The host keeps the original table until reads and writes have moved. If the destination has received new writes after cutover, the host reconciles them before any rollback that deletes destination rows.

## User flow

```mermaid
flowchart TD
    A["Operator inventories existing membership table"] --> B["Map columns and key types to package schema"]
    B --> C{"Rows and roles reconcile?"}
    C -->|No| D["Correct data mapping before cutover"]
    C -->|Yes| F{"Installation diagnostics pass?"}
    F -->|No| G["Investigate findings or failed checks before cutover"]
    F -->|Yes| E["Switch app operations to package service"]
```

## Code flow

Scope: package configuration/schema publication and doctor diagnostics surround a host-written data migration. The package never reads the old membership table.

```mermaid
flowchart TD
    A["Configure publishes the released membership-table migration"] --> B["Host writes a later application migration mapping existing rows"]
    B --> C["Host runs node ace migration:run"]
    C --> H["Host reconciles copied counts, keys and role mappings against old table"]
    H --> I{"Host copy reconciliation clean?"}
    I -->|No| F["Host corrects migration/data before cutover"]
    I -->|Yes| D["AccessControlDoctor.run checks new schema, rows and the declared Account Kit version"]
    D -->|Findings or unable to run| J["Host resolves diagnostic findings or startup/check errors"]
    D -->|Clean report| G["Host routes through scope/abilities and stops old-table writes"]
```

**Code references:** [Adoption guide](../docs/guide/adopting.md), [configureWith](../configure.ts), [published schema](../src/migration_schema.ts), [doctor flow](US-ACCESS-22-diagnose-installation.md#code-flow).
