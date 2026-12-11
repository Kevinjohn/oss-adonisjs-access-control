# US-ACCESS-31 — Resolve the application service

As an application developer, I want to obtain the configured Access Control singleton after boot so that controllers and jobs share its database integration.

**Status:** Current
**Access:** AdonisJS application with provider registered.
**Entry:** Resolve `access_control.manager` or the default `./services/main` export.
**Documentation:** [Guide](../docs/guide/setup.md)
**Source:** [providers/access_control_provider.ts](../providers/access_control_provider.ts), [services/main.ts](../services/main.ts)
**Coverage:** [provider.spec.ts](../tests/provider.spec.ts), [package_exports.spec.ts](../tests/package_exports.spec.ts)

## Acceptance criteria

- The provider registers the lazy `access_control.manager` singleton. With a configured instance, boot resolves it, attaches lucid.db and the Account Kit runner, and returns the same instance to subsequent callers.
- Provider boot and service resolution require the same configuration. A missing config or a config of the wrong type raises `InvalidArgumentsException` directing the host to export the result of `defineConfig()` from `config/access_control.ts`.
- Import the service after app creation and use it after boot. Import without an AdonisJS app raises `RuntimeException`. On shutdown the provider releases the attachment it created, so the same config instance can be attached by a new application boot. For manual attachment see [US-ACCESS-28](US-ACCESS-28-attach-without-provider.md).

## User flow

```mermaid
flowchart TD
    A["Host registers provider"] --> C{"Valid config and database integration load at boot?"}
    C -->|Yes| Y["Controllers and jobs use the same attached service"]
    C -->|No| X["Boot fails with a configuration or integration error"]
```

## Code flow

```mermaid
flowchart TD
    A["Provider.register installs access_control.manager singleton"] --> B["Provider.boot resolves the singleton"]
    B --> C["container.make(access_control.manager)"]
    D["Host resolves access_control.manager"] --> C
    S["Host imports services/main"] --> T{"AdonisJS application exists?"}
    T -->|No| Q["Raise RuntimeException"]
    T -->|Yes| U["app.booted callback resolves access_control.manager"]
    U --> C
    C --> V{"Singleton already resolved?"}
    V -->|Yes| Y["Return the configured instance"]
    V -->|No| E{"Configured value is an AccessControl instance?"}
    E -->|No| N["Raise InvalidArgumentsException naming defineConfig"]
    E -->|Yes| F["Resolve lucid.db and createKitRunner, then config.attach(db, runner)"]
    F --> Y
    Y -->|Application shutdown| Z["Provider.shutdown releases only its attached service"]
    Z --> R["The same config instance can attach on a new app boot"]
```

**Code references:** [Provider registration and boot](../providers/access_control_provider.ts), [service module](../services/main.ts), [attach](../src/define.ts), [createKitRunner](../src/kit_transaction.ts).
