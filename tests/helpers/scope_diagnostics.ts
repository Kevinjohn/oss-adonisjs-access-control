// Child-process entry for the `NODE_DEBUG=access-control:scope` specs: each mode triggers the
// refusals the parent expects a diagnostic for and asserts the public outcome is unchanged.
import { deepStrictEqual, strictEqual } from 'node:assert/strict'
import { HttpContextFactory } from '@adonisjs/core/factories/http'
import type { AccountUser } from '@kevinjohn/adonisjs-account-kit'
import { accessControlKitCallbacks } from '../../src/account_kit/main.ts'
import ScopeMiddleware from '../../src/middleware/main.ts'
import { bootTestApp } from './app.ts'

// The parent passes a malformed key and checks it never reaches the output.
const [mode, malformedKey] = process.argv.slice(2)
const callbacks = accessControlKitCallbacks()
const booted = await bootTestApp()
try {
  const access = await booted.app.container.make('access_control.manager')
  const [scope] = await booted.db.table(booted.names.scope).returning('id').insert({ name: 's' })
  const scopeId = String(typeof scope === 'object' ? scope.id : scope)
  if (mode === 'middleware') {
    for (const params of [{}, { scopeId: malformedKey }]) {
      const ctx = new HttpContextFactory().create()
      ctx.containerResolver.bindValue('access_control.manager', access)
      ;(ctx as { auth?: unknown }).auth = { user: { id: 1 } }
      ctx.params = params
      const refusal = await new ScopeMiddleware()
        .handle(ctx, async () => 'handled')
        .then(
          () => null,
          (error: { code?: string; status?: number }) => ({
            code: error.code,
            status: error.status,
          })
        )
      deepStrictEqual(refusal, { code: 'E_ACCESS_CONTROL_FORBIDDEN', status: 403 })
    }
  } else if (mode === 'callback') {
    const actor = { id: malformedKey, email: 'actor@example.com' } as unknown as AccountUser
    strictEqual(await callbacks.authorize.invite(actor, 'viewer', { scope: scopeId }), false)
  } else {
    throw new Error(`unknown mode ${mode}`)
  }
} finally {
  await booted.close()
}
