# US-ACCESS-10 — Accept a scoped invitation

As an invitee, I want to accept a scoped invitation so that acceptance creates the access promised by the invitation.

**Status:** Current when Account Kit invitations are enabled and the relevant Access Control callback is wired
**Access:** Invitation token/recipient validation is owned by Account Kit; acceptance creates the account and is refused for an already registered email. Scoped membership is created only for a canonical configured scope.
**Entry:** Account Kit `invitations.accept` looks up the token, checks the email, creates the account, consumes the token and other matching invitations, confirms the email, then calls `onInvitationAccepted` for each. Direct acceptance uses `{ token, password, contextWords?, registrationData? }` and the address stored on the invitation. The callback also runs for each pending invitation matched to a newly confirmed address: social sign-up with a provider-verified email, account activation, and a password reset that confirms a never-confirmed account.
**Documentation:** [account-kit.md](../docs/guide/account-kit.md)
**Source:** [src/account_kit_callbacks.ts](../src/account_kit_callbacks.ts)
**Coverage:** [`tests/account_kit.spec.ts`](../tests/account_kit.spec.ts), [consumer acceptance and rollback](../examples/consumer/tests/functional/access_control.spec.ts)

## Acceptance criteria

- The host can call `invitations.inspect({ token })` to display the intended email, role and scope before acceptance. An invalid or expired token yields null. Preview leaves a valid invitation available.
- Direct acceptance uses Account Kit’s password policy. The host can supply trusted `contextWords` for password screening when configured. A failed password check prevents acceptance.
- Accepting by token creates the account; a token for an already registered email is refused and no account is created. Matched invitations (social sign-up, activation, confirming password reset) run the same callback after the user row exists, including the new row created by social sign-up.
- For a scoped invitation, scope must use canonical configured key spelling and, for string keys, match the stored parent spelling exactly; invalid scope is refused. Kit locks inviter rows before direct account creation. Access Control honors the stored grant without rechecking inviter permissions or admission.
- For scoped invitations, trusted `acceptInvitation` refuses unknown/owner roles, a deleted scope (`E_ACCESS_CONTROL_SCOPE_NOT_FOUND`), existing membership, and an empty scope when an owner role is configured, otherwise creates membership inside the Account Kit transaction. Any refusal rolls back the whole acceptance: token acceptance and social sign-up leave no new account behind, while activation and a confirming password reset roll back only that step and the existing account stays. A callback failure after membership creation also rolls back the membership, the caller's account transaction changes and invitation-token consumption; after resolving the callback failure, direct acceptance can retry the same link. The rollback restores matched invitations, so every retry of that activation or reset fails the same way while the invalid invitation remains pending. Expiry or operator cleanup can clear that condition. Revocation through [US-ACCESS-24](US-ACCESS-24-revoke-invitation.md) requires authorization while the scope and role still qualify. The optional host callback runs for both scoped and global invitations in that transaction.
- Global invitation (`scope: null`) does not create team membership. Direct token acceptance returns the account after commit; an acceptance lifecycle follow-up failure can be reported after the account and memberships have committed.

- When Account Kit accepts a batch, it calls the integration in stored scope order. A later scope with a non-canonical spelling rolls back earlier membership and transactional event writes. See [batch acceptance integration](../tests/invitation_batch.spec.ts).

## User flow

```mermaid
flowchart TD
    A["Invitee submits invitation acceptance"] --> B{"Password accepted, token valid and email available?"}
    B -->|No| C["Acceptance is refused; no account is created"]
    B -->|Yes| B2["Kit creates the account"]
    B2 --> D{"Invitation is scoped?"}
    M["Confirmed address matches pending invitations: social sign-up, activation, password reset"] --> D
    D -->|No| I["Run optional host acceptance callback"]
    D -->|Yes| F{"Scope key canonical?"}
    F -->|No| G["Acceptance is rolled back"]
    F -->|Yes| H{"Known non-owner role, scope exists, no duplicate and owner-enabled scope is not empty?"}
    H -->|No| G
    H -->|Yes| J["Membership is created with invitation role"]
    J --> I
    I --> N{"Any more matched invitations?"}
    N -->|Yes| D
    N -->|No| K["Transaction commits: account and any membership exist"]
    I -->|Callback throws| X["Transaction rolls back: no new account or membership, and the invitation link stays pending"]
    X -->|Direct token acceptance| R["Resolve the callback failure and retry the same invitation link"]
    X -->|Matched invitation flow| S["The new social account or the current activation or reset step is rolled back"]
    R --> A
```

## Code flow

Scope: package behaviour, entered from Account Kit acceptance and matched-invitation paths; the host owns team records, page rendering, route placement, record-level policy, and trusted operations outside the package callback.

```mermaid
flowchart TD
    P["Optional Kit invitations.inspect reads valid token and returns email, role and scope or null"] -.-> K1
    K1["Kit invitations.accept: validate password and token shape; check recipient, lockInviters, create account, consume invitations and verify email in one transaction"] -->|Accepted| A
    K1 -->|Validation or earlier transaction step fails| K3["Kit refuses acceptance before the integration callback"]
    K3 -->|Recipient already registered or email uniqueness collision| R["Kit re-inspects token after rollback and throws EMAIL_ALREADY_REGISTERED if live, INVALID_TOKEN otherwise"]
    S1["Social createAccount creates the user and links the provider"] -->|Provider verified the address| M{"matchInvitation enabled with pending matches?"}
    S2["Activation activateClaim marks the existing address verified"] --> M
    S3["completePasswordReset stores the password"] -->|First confirmation| S4["Mark the address verified"]
    S4 --> M
    S3 -->|Already confirmed| L
    M -->|No| L["Kit continues without calling the hook"]
    M -->|Yes| P2["consumeRows removes live matches and reloads user for applyInvitations"]
    P2 --> A
    A["onInvitationAccepted(user, invitation, trx)"] --> B{"Non-null invitation scope?"}
    B -->|No| C["skip membership creation"]
    C --> F
    B -->|Yes| D["validate canonical scope key"]
    D --> E["memberships.acceptInvitation requires same trx; validate role and stored spelling, lock user then scope, refuse duplicate or empty owner-enabled scope, insert and emit membership.invitation_accepted"]
    D -->|Invalid key| X["Kit rolls back account changes, membership writes and invitation-token consumption"]
    E -->|Error| X
    E --> F["run optional host callback"]
    F -->|Callback throws| W["Kit rolls back account changes, membership writes and invitation-token consumption"]
    W -->|Direct acceptance after the cause is resolved| Q["The invitation token remains available to retry"]
    F --> N{"More invitations in stored scope order?"}
    N -->|Yes| A
    N -->|No| G["Return to calling Kit transaction"]
    G --> J{"Direct token acceptance?"}
    J -->|Yes| H["Kit commits then runs acceptance lifecycle follow-ups"]
    H -->|Follow-up fails| Y["Error propagates; acceptance remains committed"]
    J -->|No| Z["Return IDs to social signup, activation or reset for its own commit and follow-ups"]
```

**Code references:** [acceptance callback](../src/account_kit_callbacks.ts), [trusted method](../src/memberships.ts), [scope lock](../src/locks.ts), [Kit acceptance and inspection](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/4deb21c479db1ebfda636298443cd5f1203ee607/src/invitations.ts), [Kit invitation matching](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/4deb21c479db1ebfda636298443cd5f1203ee607/src/invitation_match.ts), [activation](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/4deb21c479db1ebfda636298443cd5f1203ee607/src/activation_claim.ts), [password reset](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/4deb21c479db1ebfda636298443cd5f1203ee607/src/password_reset.ts), [social account creation](https://github.com/Kevinjohn/oss-adonisjs-account-kit/blob/4deb21c479db1ebfda636298443cd5f1203ee607/src/social_account_creation.ts).
