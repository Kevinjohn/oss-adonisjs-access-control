import { test } from '@japa/runner'
import { Bouncer } from '@adonisjs/bouncer'
import { HttpContextFactory } from '@adonisjs/core/factories/http'
import type { HttpContext } from '@adonisjs/core/http'
import type { AccessControl } from '../index.ts'
import ScopeMiddleware, { scopeMiddleware } from '../src/middleware/main.ts'
import { runWithNodeDebug } from './helpers/child_process.ts'
import { membershipFixture, type MembershipFixture } from './helpers/fixture.ts'

/** A request context with the package bound, an optional user and the route's `scopeId`. */
function context(
  f: MembershipFixture,
  user: { id: unknown } | null,
  scopeId: unknown
): HttpContext {
  const ctx = new HttpContextFactory().create()
  ctx.containerResolver.bindValue('access_control.manager', f.config as unknown as AccessControl)
  ;(ctx as { auth?: unknown }).auth = { user }
  ctx.params = { scopeId }
  return ctx
}

async function run(
  handler: (ctx: HttpContext, next: () => Promise<unknown>) => Promise<unknown>,
  ctx: HttpContext
): Promise<{ next: boolean; code?: string; status?: number }> {
  let next = false
  try {
    await handler(ctx, async () => {
      next = true
      return 'handled'
    })
    return { next }
  } catch (error) {
    return {
      next,
      code: (error as { code?: string }).code,
      status: (error as { status?: number }).status,
    }
  }
}

const named = (ctx: HttpContext, next: () => Promise<unknown>) =>
  new ScopeMiddleware().handle(ctx, next)

test.group('scope middleware (spec 7)', (group) => {
  let f: MembershipFixture
  let scope: number | string
  let owner: number | string
  let suspended: number | string
  let outsider: number | string
  group.each.setup(async () => {
    f = await membershipFixture()
    scope = await f.createScope()
    ;[owner, suspended, outsider] = await Promise.all([
      f.createUser(),
      f.createUser(),
      f.createUser(),
    ])
    await f.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: suspended,
      role: 'editor',
    })
    await f.memberships.setStatus({
      actor: { id: owner },
      scopeId: scope,
      userId: suspended,
      status: 'suspended',
    })
    return () => f.cleanup()
  })

  test('a member passes and ctx.membership is set', async ({ assert }) => {
    const ctx = context(f, { id: owner }, String(scope))
    const result = await run(named, ctx)
    assert.deepEqual(result, { next: true })
    assert.deepInclude(ctx.membership, {
      scopeId: scope,
      userId: owner,
      role: 'owner',
      status: 'active',
    })
  })

  test('non-member, suspended, malformed scope, unknown scope and no user are all 403', async ({
    assert,
  }) => {
    const forbidden = { next: false, code: 'E_ACCESS_CONTROL_FORBIDDEN', status: 403 }
    assert.deepEqual(await run(named, context(f, { id: outsider }, scope)), forbidden)
    assert.deepEqual(await run(named, context(f, { id: suspended }, scope)), forbidden)
    assert.deepEqual(await run(named, context(f, { id: owner }, 'abc')), forbidden)
    assert.deepEqual(await run(named, context(f, { id: owner }, undefined)), forbidden)
    assert.deepEqual(await run(named, context(f, { id: owner }, 999_999)), forbidden)
    assert.deepEqual(await run(named, context(f, null, scope)), forbidden)
    assert.deepEqual(await run(named, context(f, { id: 'nope' }, scope)), forbidden)
    const noAuth = context(f, null, scope)
    delete (noAuth as { auth?: unknown }).auth
    assert.deepEqual(await run(named, noAuth), forbidden)
  })

  test('a stored role outside the tuple is 403', async ({ assert }) => {
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: scope, user_id: owner })
      .update({ role: 'ghost' })
    assert.deepEqual(await run(named, context(f, { id: owner }, scope)), {
      next: false,
      code: 'E_ACCESS_CONTROL_FORBIDDEN',
      status: 403,
    })
  })

  test('a failed scope change clears the previous membership before resolving the new scope', async ({
    assert,
  }) => {
    const clark = await f.createUser('Clark Kent')
    const watchtower = await f.createScope()
    await f.memberships.createFirstMember({ scopeId: watchtower, userId: clark })
    const ctx = context(f, { id: clark }, watchtower)
    const bouncer = new Bouncer(
      () => ({ id: clark }),
      f.config.abilities(() => ctx.membership)
    )
    assert.deepEqual(await run(named, ctx), { next: true })
    assert.isTrue(await bouncer.allows('project:archive'))

    const resolveScope = () => {
      assert.isUndefined(ctx.membership, 'Clear membership before resolving the new scope')
      return scope
    }
    assert.deepEqual(await run(scopeMiddleware({ resolveScope }), ctx), {
      next: false,
      code: 'E_ACCESS_CONTROL_FORBIDDEN',
      status: 403,
    })
    assert.isUndefined(ctx.membership)
    assert.isFalse(await bouncer.allows('project:archive'))
  })

  test('a membership read failure propagates without reaching the handler', async ({ assert }) => {
    const failure = new Error('Membership storage unavailable')
    const ctx = context(f, { id: owner }, scope)
    assert.deepEqual(await run(named, ctx), { next: true })
    f.config.memberships.findActive = async () => {
      throw failure
    }

    const received = await named(ctx, async () => assert.fail('The handler ran')).catch(
      (error: unknown) => error
    )
    assert.strictEqual(received, failure)
    assert.isUndefined(ctx.membership)
  })

  test('the named class and scopeMiddleware() behave the same, including resolveScope', async ({
    assert,
  }) => {
    const functional = scopeMiddleware()
    const member = context(f, { id: owner }, scope)
    assert.deepEqual(await run(functional, member), { next: true })
    assert.equal(member.membership?.role, 'owner')
    assert.deepEqual(await run(functional, context(f, { id: outsider }, scope)), {
      next: false,
      code: 'E_ACCESS_CONTROL_FORBIDDEN',
      status: 403,
    })
    const fromHeader = context(f, { id: owner }, 'ignored')
    fromHeader.params = { teamId: scope }
    const custom = scopeMiddleware({ resolveScope: (ctx) => ctx.params.teamId })
    assert.deepEqual(await run(custom, fromHeader), { next: true })
    assert.equal(fromHeader.membership?.scopeId, scope)
    const viaClass = context(f, { id: owner }, 'ignored')
    viaClass.params = { teamId: scope }
    assert.deepEqual(
      await run(
        (ctx, next) =>
          new ScopeMiddleware().handle(ctx, next, { resolveScope: (c) => c.params.teamId }),
        viaClass
      ),
      { next: true }
    )
  })

  test('a route without the middleware has no membership', async ({ assert }) => {
    const ctx = context(f, { id: owner }, scope)
    assert.isUndefined(ctx.membership)
    assert.isUndefined(new HttpContextFactory().create().membership)
  })

  test('the user the kit middleware leaves on ctx.auth is enough: no auth middleware needed', async ({
    assert,
  }) => {
    // Account Kit #770 makes its middleware set ctx.auth.user; the scope middleware reads only that.
    const ctx = context(f, { id: owner }, scope)
    const bouncer = new Bouncer(
      () => ({ id: owner }),
      f.config.abilities(() => ctx.membership)
    )
    assert.isFalse(await bouncer.allows('project:write'))
    assert.deepEqual(await run(named, ctx), { next: true })
    assert.isTrue(await bouncer.allows('project:write'))
    assert.deepEqual(f.config.buildClientMembership(ctx.membership), {
      scopeId: String(scope),
      role: 'owner',
      permissions: [...f.config.permissionKeys],
      assignableRoles: ['viewer', 'editor', 'admin'],
    })
  })

  test('concurrent requests in different scopes are isolated', async ({ assert }) => {
    const other = await f.createScope()
    await f.memberships.createFirstMember({ scopeId: other, userId: outsider })
    await f.memberships.add({
      actor: { id: outsider },
      scopeId: other,
      userId: owner,
      role: 'viewer',
    })
    const first = context(f, { id: owner }, scope)
    const second = context(f, { id: owner }, other)
    const bouncers = [first, second].map(
      (ctx) =>
        new Bouncer(
          () => ({ id: owner }),
          f.config.abilities(() => ctx.membership)
        )
    )
    await Promise.all([run(named, first), run(named, second)])
    assert.deepEqual(await Promise.all(bouncers.map((b) => b.allows('project:archive'))), [
      true,
      false,
    ])
    assert.equal(first.membership?.role, 'owner')
    assert.equal(second.membership?.role, 'viewer')
  })
})

test('scope middleware resolves a route alias through the stored string scope', async ({
  assert,
}) => {
  const f = await membershipFixture({ keyType: 'string', caseInsensitiveKeys: true })
  try {
    if (!f.caseInsensitiveKeys) return
    const scope = await f.createScope()
    const owner = await f.createUser()
    await f.memberships.createFirstMember({ scopeId: scope, userId: owner })
    const ctx = context(f, { id: owner }, String(scope).toUpperCase())
    assert.deepEqual(await run(named, ctx), { next: true })
    assert.deepInclude(ctx.membership, { scopeId: scope, userId: owner })
  } finally {
    await f.cleanup()
  }
})

test('generated Bouncer abilities require the stored user ID after scope lookup', async ({
  assert,
}) => {
  const f = await membershipFixture({ keyType: 'string', caseInsensitiveKeys: true })
  try {
    if (!f.caseInsensitiveKeys) return
    const scope = await f.createScope()
    const owner = await f.createUser()
    const other = await f.createUser()
    const alias = String(owner).toUpperCase()
    assert.notEqual(alias, owner)
    await f.memberships.createFirstMember({ scopeId: scope, userId: owner })

    for (const [id, allowed] of [
      [owner, true],
      [alias, false],
    ] as const) {
      const user = { id }
      const ctx = context(f, user, scope)
      assert.deepEqual(await run(named, ctx), { next: true })
      assert.deepInclude(ctx.membership, { userId: owner, status: 'active' })
      const bouncer = new Bouncer(
        () => user,
        f.config.abilities(() => ctx.membership)
      )
      assert.equal(await bouncer.allows('project:write'), allowed)

      const otherUserBouncer = new Bouncer(
        () => ({ id: other }),
        f.config.abilities(() => ctx.membership)
      )
      assert.isFalse(await otherUserBouncer.allows('project:write'))
    }
  } finally {
    await f.cleanup()
  }
})

test('NODE_DEBUG=access-control:scope names the cause of a key refusal without the key', async ({
  assert,
}) => {
  const script = new URL('./helpers/scope_diagnostics.ts', import.meta.url)
  const result = await runWithNodeDebug(
    script,
    ['middleware', 'scope-key-zz7'],
    'access-control:scope'
  )
  assert.equal(result.code, 0, result.text)
  assert.include(
    result.text,
    'scope middleware answered 403: no scope key: the route has no :scopeId parameter'
  )
  assert.include(result.text, 'scope middleware answered 403: access-control: scopeId must be')
  assert.notInclude(result.text, 'scope-key-zz7')
}).timeout(30_000)
