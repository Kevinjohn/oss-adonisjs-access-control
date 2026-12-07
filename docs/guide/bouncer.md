# Scope middleware and Bouncer

A scoped route resolves the current member once, in the `scope` middleware, and then asks Bouncer
about permission keys. Both read the same membership.

## The scope middleware

Each invocation clears `ctx.membership` before looking up the current scope. A successful
lookup sets it before the handler runs.

`configure` registers `scope` as named middleware. Apply it per route or group after Account
Kit's own middleware, never globally:

```ts
import app from '@adonisjs/core/services/app'
import { AccountKit } from '@kevinjohn/adonisjs-account-kit'
import { createManagedGuard } from '@kevinjohn/adonisjs-account-kit/http'
import ManagedAccountMiddleware from '@kevinjohn/adonisjs-account-kit/middleware/managed_account'

const kitAccount = new ManagedAccountMiddleware({
  kit: () => app.container.make(AccountKit),
  guard: createManagedGuard({ strategy: 'session', name: 'web', loadUser: async () => User }),
  active: true,
})

router
  .group(() => {
    router.get('/teams/:scopeId/projects', [ProjectsController, 'index'])
  })
  .use([kitAccount.handle.bind(kitAccount), middleware.scope()])
```

Account Kit's `ManagedAccountMiddleware` authenticates through your guard and refuses a session
whose credential revision is stale. A password change or a sign-out everywhere ends access at once.
Set `active: true` to require an active, verified account. If your app uses Account Admission,
put its middleware before `scope` to check admission as well. Register it from
`@kevinjohn/adonisjs-account-admission/middleware/admission`.

The middleware reads the user from `ctx.auth.user`, takes the scope from `ctx.params.scopeId` and
loads an active membership with `memberships.findActive`, without locking. It sets
`ctx.membership` for the rest of the request. It is a snapshot from that moment: a membership write
later in the same request does not change it. After a write that can change the signed-in user's
own membership in the scope, read it again with the same call, `ctx.membership = await
memberships.findActive(scopeId, ctx.auth.user.id)`, before checking abilities. Do not assign the
membership a write returns: it may be another member's. The
request is refused with `E_ACCESS_CONTROL_FORBIDDEN` (403) when there is no user, the scope key is
malformed or unknown, the user is not a member, the membership is suspended, or the stored role is
no longer in the configuration. The response never says which of these applied.

To take the scope from somewhere else, pass a resolver:

```ts
import { scopeMiddleware } from '@kevinjohn/adonisjs-access-control/middleware'

router
  .get('/dashboard', handler)
  .use(scopeMiddleware({ resolveScope: (ctx) => ctx.request.header('x-team') }))
```

The `scope_middleware` subpath exports the same class and factory. The existing `middleware`
subpath remains supported.

The kit middleware leaves the authenticated user on `ctx.auth.user`, which is all the scope
middleware and the Bouncer initializer read; the example consumer's scoped routes run that way.
Under Masquerade the effective guard is the business guard, so the user, the membership and the
Bouncer subject are the same customer.

## Permission-read consistency

Membership reads follow the application's Lucid read-connection configuration. With asynchronous read
replicas, a default read can still see an active membership after its primary has revoked it.
The middleware reads once for the request; Bouncer then uses that loaded membership. No package
cache does not mean primary freshness or protection from a revocation after the check.

If the application needs primary-backed permission checks, use a primary-only Lucid connection
for the database attached to Access Control. The built-in scope middleware does not accept a
transaction or a per-request primary-read option. For an application-owned transactional path,
pass the Account Kit runner's `trx` to `find`, `listForScope` or `authorize` and perform the
protected database work through that same transaction. `authorize` requires `trx`; see
[membership transactions](memberships.md#transactions-and-locks). Package mutations recheck their
own rules inside the write transaction. Choose and test the host's freshness requirements before
configuring replicas; a read alone cannot guarantee access remains valid for the rest of a request.

In an HTTP controller, use the request's Bouncer (`await bouncer.authorize('project:write')`)
for permission checks and any application-owned Bouncer policies. If a protected database write
also needs the permission checked in its own transaction, call
`await accessControl.memberships.authorize({ scopeId, userId, permission: 'project:write', trx })`
inside that transaction. Both checks have a distinct boundary: the controller authorises HTTP
access, and the membership service checks the write's transaction state.

## Generated abilities

`accessControl.abilities(resolve)` returns one Bouncer ability per permission key, named by the
key. Merge them into the request's Bouncer in `app/middleware/initialize_bouncer_middleware.ts`,
importing the instance from `config/access_control.ts` so the key union is typed (the container
singleton from `services/main` is the same instance, but typed as a bare `AccessControl`, under
which `bouncer.authorize('project:typo')` compiles and throws at runtime):

<!-- source: ../../examples/consumer/app/middleware/initialize_bouncer_middleware.ts#initialize_bouncer -->

```ts
import { Bouncer } from '@adonisjs/bouncer'
import type { HttpContext } from '@adonisjs/core/http'
import type { NextFn } from '@adonisjs/core/types/http'
import accessControl from '#config/access_control'
import * as abilities from '#abilities/main'
import { policies } from '#policies/main'

/**
 * Builds the per-request Bouncer from the authenticated user and the scope membership. The
 * abilities come from `config/access_control.ts` so their key union is typed; the container
 * singleton from `services/main` is the same instance, typed only as `AccessControl`.
 */
export default class InitializeBouncerMiddleware {
  async handle(ctx: HttpContext, next: NextFn) {
    ctx.bouncer = new Bouncer(
      () => ctx.auth.user || null,
      { ...abilities, ...accessControl.abilities(() => ctx.membership) },
      policies
    ).setContainerResolver(ctx.containerResolver)
    return next()
  }
}

declare module '@adonisjs/core/http' {
  export interface HttpContext {
    bouncer: Bouncer<
      Exclude<HttpContext['auth']['user'], undefined>,
      typeof abilities & ReturnType<typeof accessControl.abilities>,
      typeof policies
    >
  }
}
```

A custom authenticator must expose the exact stored user primary-key value in `ctx.auth.user.id`,
including its spelling for string keys. The initializer passes that user to Bouncer. With a
case-insensitive database collation, scope middleware can resolve an alias to the stored
membership. Generated abilities compare the Bouncer subject with the membership's stored user ID
using a case-sensitive comparison for `string` keys, so the same alias fails authorization there.
`uuid` keys compare without case, so an upper-case UUID subject matches its lower-case membership.

Each ability resolves the membership when it runs, not when the Bouncer is built, so a membership
set later in the request is seen. It returns false for no membership, a suspended membership, a
membership that belongs to another user than the Bouncer's subject, or a stored role outside the
configuration; otherwise it answers `can(role, key)`. Guests are refused by Bouncer before the
ability runs.

```ts
await bouncer.authorize('project:write') // throws E_AUTHORIZATION_FAILURE (403)
if (await bouncer.allows('members:manage')) {
  /* ... */
}
```

Keys use a colon, so in Edge templates write `@can('project:write')`; the dot form is not
available because Edge reads it as a path.

With a [tiered roles map](roles.md#roles) and explicit permission lists, an ability holds for
exactly the roles its key grants, whatever their rank. With `billing: { manage: ['billing',
'owner'] }`, an `admin` member is refused `billing:manage` even though it outranks `billing`:

```ts
await bouncer.allows('billing:manage') // true for billing and owner members, false for admin
```

## Record-level rules

The abilities answer "may this member do this kind of thing in this scope". Whether the member
may touch one particular record stays in your Bouncer policies, which can read `ctx.membership`
for the role and compare the record's `scopeId` with `membership.scopeId`.
