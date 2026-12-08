import app from '@adonisjs/core/services/app'
import router from '@adonisjs/core/services/router'
import { AccountKit } from '@kevinjohn/adonisjs-account-kit'
import { createManagedGuard } from '@kevinjohn/adonisjs-account-kit/http'
import ManagedAccountMiddleware from '@kevinjohn/adonisjs-account-kit/middleware/managed_account'
import accessControl from '#config/access_control'
import { middleware } from '#start/kernel'
import User from '#models/user'

router.get('/', async () => {
  return { status: 'ok' }
})

/**
 * Account Kit's route protection runs before `scope`: it authenticates through the session guard
 * and refuses a session whose credential revision is stale, so a password change or sign-out
 * everywhere ends access at once. It leaves `ctx.auth.user` set, which is all the scope middleware
 * and the Bouncer initializer need; `middleware.auth()` alone would skip the revision check.
 * Pass `active: true` to also require an active, verified account. Apps using Account Admission
 * can run its admission middleware before `scope`.
 */
const kitAccount = new ManagedAccountMiddleware({
  kit: () => app.container.make(AccountKit),
  guard: createManagedGuard({
    strategy: 'session',
    name: 'web',
    loadUser: async () => User,
  }),
  active: false,
})

router
  .group(() => {
    router.get('/teams/:scopeId/project', async ({ bouncer, membership }) => {
      return {
        membership: accessControl.buildClientMembership(membership),
        canWrite: await bouncer.allows('project:write'),
        canArchive: await bouncer.allows('project:archive'),
        canManageBilling: await bouncer.allows('billing:manage'),
        canViewDashboard: await bouncer.allows('viewDashboard'),
      }
    })
    router.post('/teams/:scopeId/archive', async ({ bouncer }) => {
      await bouncer.authorize('project:archive')
      return { archived: true }
    })
    router.post('/teams/:scopeId/billing', async ({ bouncer }) => {
      await bouncer.authorize('billing:manage')
      return { billed: true }
    })
  })
  .use([kitAccount.handle.bind(kitAccount), middleware.scope()])
