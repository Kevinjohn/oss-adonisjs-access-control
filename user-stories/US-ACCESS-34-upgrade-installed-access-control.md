# US-ACCESS-34 — Upgrade an installed Access Control package

As an application operator, I want to apply an Access Control release to an existing installation so that the package and schema stay compatible while preserving host customizations.

**Status:** Operator
**Access:** Operator controls installed packages, application configuration and database migrations.
**Entry:** Review release instructions, install the release and its exact Account Kit peer, then rerun `node ace configure @kevinjohn/adonisjs-access-control --scope-table=<table>` as needed to publish released migration successors.
**Documentation:** [Upgrading the package](../docs/guide/changing-roles.md#upgrading-the-package), [migration setup](../docs/guide/setup.md)
**Source:** [Configure hook](../configure.ts), [migration planning](../src/migration_order.ts)
**Coverage:** [Configure reruns and migration ordering](../tests/configure.spec.ts)

## Acceptance criteria

- Use the existing scope table and key choices and point `--migration-directory` at the intended migration history if it differs from the app default. `--scope-table` is still required for unattended reruns. See the [configure story](US-ACCESS-14-configure-access-control.md) for all flags and prompt text.
- Configure verifies released stub checksums and plans migration order before writing. It preserves existing configuration and migration files and publishes only missing released successors after the existing Access Control migration, including within a nested directory. If a fresh application baseline absorbed the released migration and removed its filename, rerunning configure can republish that migration. Follow the [adoption guide](../docs/guide/adopting.md#replacing-a-home-grown-access-layer) before running migrations on that baseline. With no pending successor, configure still applies registration codemods and prints integration steps.
- Invalid flags, checksum failures and unsafe history stop the run before codemods. Resolve the reported history or directory problem before retrying while retaining applied migration filenames.
- Apply release-specific host edits and run `node ace migration:run`. Run the [doctor](US-ACCESS-22-diagnose-installation.md) against the updated application and correct any schema or peer-version finding before relying on the upgrade.

## User flow

```mermaid
flowchart TD
    A["Review release notes and align the package and its Account Kit peer"] --> B["Rerun configure with the installed scope and migration paths"]
    B -->|Refused| C["Correct flags, release files or migration history"]
    C --> B
    B -->|Safe plan| D["Keep existing files; receive missing migration successors, if any"]
    D --> E["Apply host edits and run migrations"]
    E --> F["Run doctor against the upgraded installation"]
    F -->|Findings| G["Correct installation or data and rerun checks"]
    G --> F
    F -->|Clean| H["Use upgraded installation"]
```

## Code flow

Scope: package configuration through the migration publication handoff. The host owns dependency installation, host edits and migration execution.

```mermaid
flowchart TD
    A["configure calls configureWith using stubsRoot"] --> B["Check Kit config, resolve required scope and validate flags"]
    B --> C["Read existing files, verify released stubs and call planMigrations"]
    B -->|Invalid prerequisites or flags| E["Log failure and set exit code 1 before codemods"]
    C -->|Unsafe plan, checksum mismatch or filename collision| E
    C -->|Accepted| D["Create non-overwriting codemods; skip present config and released migrations"]
    D --> F["Publish missing successors in planned order"]
    F --> G["Register provider, doctor and named scope middleware; print host integration steps"]
    G --> H["Host runs migration:run, then AccessControlDoctor.run"]
```

**Code references:** [Configure and codemods](../configure.ts), [migration filename planning](../src/migration_order.ts), [Doctor command](../commands/doctor.ts)
