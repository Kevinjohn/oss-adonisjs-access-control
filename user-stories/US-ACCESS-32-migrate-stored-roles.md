# US-ACCESS-32 — Migrate stored roles

As an application operator, I want to migrate stored roles so that existing members and invitees keep the intended access when the application's role names or ownership policy change.

**Status:** Operator
**Access:** Operator controls the Access Control configuration and the application's data migrations.
**Entry:** Deploy a coordinated change to `config/access_control.ts` and an application-owned migration, then run `node ace access-control:doctor`.
**Documentation:** [Changing roles](../docs/guide/changing-roles.md)
**Source:** [Role matrix](../src/define.ts), [role diagnostics](../src/doctor.ts), [invitation acceptance](../src/memberships.ts)

## Acceptance criteria

- Before renaming or retiring a role, map affected memberships and pending invitations to configured replacement roles. If the role is the owner, update `ownerRole` and any `ownerDemotedTo` reference in the same deployment. The package does not rewrite stored names when configuration changes.
- When enabling ownership, use the new configuration to diagnose populated scopes and assign one active owner per scope under an application migration. Empty scopes still use [first-member setup](US-ACCESS-21-bootstrap-first-member.md). When disabling ownership, remove `ownerRole` and `ownerDemotedTo` and keep any stored owner name configured or migrate it.
- Moving a role between tiers or changing which roles hold a permission leaves the stored names intact. Update any client that uses a renamed permission key in the same deployment.
- After deployment, the [doctor](US-ACCESS-22-diagnose-installation.md) reports unresolved stored role names and owner-state findings. A retired role still in memberships grants no access. An active owner may reassign, suspend or remove a historical membership. An invitation with a historical role fails scoped acceptance and remains unconsumed when the Kit rolls back.

## User flow

```mermaid
flowchart TD
    A["Plan a role or ownership change"] --> B{"Stored names or owner assignments change?"}
    B -->|Yes| C["Prepare application migration and coordinate it with the configuration deployment"]
    B -->|No| D["Deploy changed ranks or grants and coordinate any client key rename"]
    C --> E["Run doctor with the deployed configuration"]
    D --> E
    E -->|Findings| F["Repair stored roles, invitations or owner assignments"]
    F --> E
    E -->|Clean| G["Use the updated access rules"]
```

## Code flow

Scope: the host owns row mapping, migration ordering and deployment. The package validates the resulting configuration and reads existing rows under the new matrix.

```mermaid
flowchart TD
    A["Host migration updates membership roles, pending invitation roles or ownership"] --> C["defineConfig builds new matrix; provider resolves it at boot"]
    B["Host deploys an in-place tier or grant change"] --> C
    C -->|Invalid config| F["InvalidArgumentsException prevents boot"]
    C -->|Valid| D["AccessControlDoctor.run calls runDoctor with the deployed configuration"]
    D -->|Findings| E["Report historical role, invitation and ownership inconsistencies for host repair"]
    D -->|Clean| H["Report no role or owner findings"]
    C -->|Subsequent membership or invitation call| G["Package checks stored roles against the updated matrix"]
```

**Code references:** [Matrix](../src/define.ts), [diagnostics](../src/doctor.ts), [historical membership and invitation handling](../src/memberships.ts)
