# US-ACCESS-14 — Configure Access Control

As an application operator, I want to configure Access Control so that the application can use the package with its actual scope schema.

**Status:** Operator
**Access:** Operator configures roles, schema and provider after Account Kit v0.15.0 is installed.
**Entry:** After Account Kit has created `account_kit.ts` in the app config directory, run `node ace configure @kevinjohn/adonisjs-access-control --scope-table=<table>`.
**Documentation:** [setup.md](../docs/guide/setup.md)
**Source:** [configure.ts](../configure.ts)
**Coverage:** [`tests/configure.spec.ts`](../tests/configure.spec.ts)

## Acceptance criteria

- In an interactive terminal, omitting `--scope-table` prompts “Which table holds the scope rows?” Unattended runs must supply it. Optional flags are `--scope-id-type` (`integer`, default), `--users-table` (`users`), `--user-id-type` (`integer`) and `--memberships-table` (`memberships`). Key types are `integer`, `string` or `uuid`; table names must be plain SQL identifiers.
- Configure refuses when Account Kit config is missing. Invalid flag values and unsafe migration histories fail before codemods write files. For v0.6.0, replace `--migration-path` with `--migration-directory` in configure commands. The flag selects the destination, defaulting to the app migrations path. New migrations follow existing parent migrations in filename order. A rerun preserves existing files and publishes only missing released successors beside the last installed Access Control migration, including nested paths. Unsafe histories name the file and reason. Keep applied filenames and reconcile the order or select a suitable migration directory before rerunning.
- Before writing any files, configure verifies the body checksum of every released migration stub. Each newly planned migration must sort after its predecessor.
- Configure writes the `defineConfig` configuration and released migration(s), registers provider, doctor command and named `scope` middleware, and prints the Bouncer and Account Kit edits using the host’s config and middleware paths. Apply the edits, then run migrations and Doctor.

## User flow

```mermaid
flowchart TD
    A["Operator installs Account Kit and chooses a scope table"] --> B["Run Access Control configure with flag or interactive answer"]
    B --> C{"Account Kit config and valid scope table available?"}
    C -->|No| D["Configure reports setup error"]
    C -->|Yes| F{"Released stubs verify and migrations can publish in order?"}
    F -->|No| G["Read the reported cause and correct the stub or migration order"]
    F -->|Yes| E["Apply printed integration steps, run migrations and run Doctor"]
```

## Code flow

Scope: configure publishes package files and integration steps; the operator applies the host-owned code printed by the command.

```mermaid
flowchart TD
    A["configure(command)"] --> B["require Account Kit config and resolve table from flag or prompt"]
    B --> C{"Prerequisites present?"}
    C -->|No| D["log error and set exit code"]
    C -->|Yes| H["Validate flags and schema, verify released stub bodies and plan migrations"]
    H -->|Invalid flags or schema| D
    H -->|Verification or order failure| X["Log the reason and exit 1 before codemods"]
    H -->|Valid| E["write config and released migrations if absent"]
    E --> F["register provider, command and named scope middleware"]
    F --> G["print manual Bouncer and Account Kit integration steps"]
```

**Code references:** [configureWith and formatManualSteps](../configure.ts), [planMigrations](../src/migration_order.ts), [setup guide](../docs/guide/setup.md)
