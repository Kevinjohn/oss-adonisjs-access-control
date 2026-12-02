// Each invocation is a fresh ESM graph; failed modules cannot be re-evaluated in that graph.
import { rejects, strictEqual } from 'node:assert/strict'
import { IgnitorFactory } from '@adonisjs/core/factories'
import AccessControlProvider from '../../providers/access_control_provider.ts'
import { type AccessControl, defineAccessControl } from '../../index.ts'

const mode = process.argv[2]
const load = () => import('../../services/main.js')
const diagnostic = {
  name: 'RuntimeException',
  message: /services\/main requires an AdonisJS application/,
}
if (mode === 'pre-app') await rejects(load, diagnostic)

const config = defineAccessControl({
  roles: ['viewer'],
  users: { table: 'users', keyType: 'integer' },
  scope: { table: 'teams', keyType: 'integer' },
  permissions: { members: { list: 'viewer', manage: 'viewer' }, invitations: { manage: 'viewer' } },
})
const ignitor = new IgnitorFactory()
  .withCoreProviders()
  .withCoreConfig()
  .create(new URL('../../', import.meta.url))
const app = ignitor.createApp('console')
try {
  await app.init()
  if (mode === 'missing-config') {
    // Boot core only to exercise the service's own resolution of the same provider binding.
    await app.boot()
    new AccessControlProvider(app).register()
    await rejects(load, {
      name: 'InvalidArgumentsException',
      message: 'access-control: config/access_control.ts must export the result of defineConfig()',
    })
  } else if (mode === 'pre-boot') {
    app.container.bindValue('access_control.manager', config as unknown as AccessControl)
    const service = await load()
    await app.boot()
    strictEqual(service.default, config)
  } else {
    await app.boot()
    await rejects(load, diagnostic)
  }
} finally {
  await ignitor.terminate()
}
