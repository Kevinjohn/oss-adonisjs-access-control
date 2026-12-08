import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import app from '@adonisjs/core/services/app'
import db from '@adonisjs/lucid/services/db'
import accessControl from '@kevinjohn/adonisjs-access-control/services/main'
import type User from '#models/user'
import { createUser } from '#tests/helpers/users'

test.group('Scoped routes with the package middleware and Bouncer abilities', (group) => {
  /** A session the kit established: the user plus the credential revision it stamps at sign-in. */
  function signedIn<T extends { loginAs(user: User): T; withSession(data: object): T }>(
    request: T,
    user: User
  ): T {
    return request.loginAs(user).withSession({ accountKitRevision: '' })
  }

  let scopeId: number
  let owner: User
  let editor: User
  let billing: User
  let admin: User
  let suspended: User
  let outsider: User

  group.setup(async () => {
    const [team] = await db
      .table('teams')
      .returning('id')
      .insert({ name: 'Team', created_at: new Date() })
    scopeId = Number(typeof team === 'object' ? team.id : team)
    ;[owner, editor, billing, admin, suspended, outsider] = await Promise.all([
      createUser('owner@example.com'),
      createUser('editor@example.com'),
      createUser('billing@example.com'),
      createUser('admin@example.com'),
      createUser('suspended@example.com'),
      createUser('outsider@example.com'),
    ])
    await accessControl.memberships.createFirstMember({ scopeId, userId: owner.id })
    await accessControl.memberships.add({
      actor: { id: owner.id },
      scopeId,
      userId: editor.id,
      role: 'editor',
    })
    for (const [user, role] of [
      [billing, 'billing'],
      [admin, 'admin'],
    ] as const)
      await accessControl.memberships.add({
        actor: { id: owner.id },
        scopeId,
        userId: user.id,
        role,
      })
    await accessControl.memberships.add({
      actor: { id: owner.id },
      scopeId,
      userId: suspended.id,
      role: 'admin',
    })
    await accessControl.memberships.setStatus({
      actor: { id: owner.id },
      scopeId,
      userId: suspended.id,
      status: 'suspended',
    })
  })

  test('an editor sees its payload and Bouncer answers per key', async ({ client }) => {
    const response = await signedIn(client.get(`/teams/${scopeId}/project`), editor)
    response.assertStatus(200)
    response.assertBodyContains({
      membership: {
        scopeId: String(scopeId),
        role: 'editor',
        permissions: ['project:read', 'project:write'],
        assignableRoles: [],
      },
      canWrite: true,
      canArchive: false,
      canManageBilling: false,
      canViewDashboard: true,
    })
  })

  test('tiers and only grants hold through the installed app: a peer and a higher role are refused', async ({
    client,
  }) => {
    // billing shares editor's tier but is not in project:write's `only` list.
    const peer = await signedIn(client.get(`/teams/${scopeId}/project`), billing)
    peer.assertStatus(200)
    peer.assertBodyContains({
      membership: { role: 'billing', permissions: ['project:read', 'billing:manage'] },
      canWrite: false,
      canManageBilling: true,
    })
    // admin outranks billing but is not in billing:manage's `only` list.
    const higher = await signedIn(client.get(`/teams/${scopeId}/project`), admin)
    higher.assertBodyContains({
      membership: { role: 'admin' },
      canWrite: true,
      canManageBilling: false,
    })
    const refused = await signedIn(client.post(`/teams/${scopeId}/billing`), admin)
    refused.assertStatus(403)
    const allowed = await signedIn(client.post(`/teams/${scopeId}/billing`), billing)
    allowed.assertStatus(200)
    allowed.assertBodyContains({ billed: true })
  })

  test('the kit middleware refuses a guest and a stale session before the scope middleware', async ({
    client,
  }) => {
    const guest = await client.get(`/teams/${scopeId}/project`)
    guest.assertStatus(401)
    // A session without the kit's revision stamp was not established by the kit.
    const unstamped = await client.get(`/teams/${scopeId}/project`).loginAs(editor)
    unstamped.assertStatus(401)
    // A credential change after sign-in moves the revision; the old session is refused.
    editor.credentialsChangedAt = DateTime.now()
    await editor.save()
    try {
      const stale = await signedIn(client.get(`/teams/${scopeId}/project`), editor)
      stale.assertStatus(401)
    } finally {
      editor.credentialsChangedAt = null
      await editor.save()
    }
  })

  test('authorize refuses an editor with 403 and allows the owner', async ({ client }) => {
    const refused = await signedIn(client.post(`/teams/${scopeId}/archive`), editor)
    refused.assertStatus(403)
    const allowed = await signedIn(client.post(`/teams/${scopeId}/archive`), owner)
    allowed.assertStatus(200)
    allowed.assertBodyContains({ archived: true })
  })

  test('a non-member, a suspended member and an unknown team are refused with the package error shape', async ({
    client,
  }) => {
    for (const [user, path] of [
      [outsider, `/teams/${scopeId}/project`],
      [suspended, `/teams/${scopeId}/project`],
      [owner, '/teams/999999/project'],
      [owner, '/teams/not-a-team/project'],
    ] as const) {
      const response = await signedIn(client.get(path), user)
      response.assertStatus(403)
      response.assertHeader('cache-control', 'no-store')
      response.assertBodyContains({
        errors: [
          { code: 'E_ACCESS_CONTROL_FORBIDDEN', message: 'You do not have permission to do that.' },
        ],
      })
    }
  })

  test('a guest never reaches the scope middleware', async ({ client }) => {
    const response = await client.get(`/teams/${scopeId}/project`)
    response.assertStatus(401)
  })
})

test.group('Account Kit callbacks wired in config/account_kit.ts', () => {
  test('the kit config carries the package callbacks and they answer from the memberships table', async ({
    assert,
  }) => {
    const { default: config } = await import('#config/account_kit')
    const kitConfig = await config.resolver(app)
    const [team] = await db
      .table('teams')
      .returning('id')
      .insert({ name: 'Kit team', created_at: new Date() })
    const scopeId = Number(typeof team === 'object' ? team.id : team)
    const owner = await createUser('kit-owner@example.com')
    await accessControl.memberships.createFirstMember({ scopeId, userId: owner.id })
    const actor = { id: owner.id, email: owner.email } as never
    assert.isTrue(
      await kitConfig.authorize.invite(actor, 'editor', { scope: String(scopeId) } as never)
    )
    assert.isFalse(
      await kitConfig.authorize.invite(actor, 'owner', { scope: String(scopeId) } as never)
    )
    assert.isFalse(await kitConfig.authorize.invite(actor, 'editor'))
    const exported = await db.transaction((trx) => kitConfig.exportAccountData!(actor, trx))
    assert.deepInclude((exported as { memberships: unknown[] }).memberships[0], {
      scopeId,
      role: 'owner',
    })
  })
})

test.group('Scoped invitations through Account Kit', () => {
  /** The consumer's kit with deliveries captured instead of thrown, and no credential policy. */
  async function kitCapturingLinks(options: { failAfterMembership?: boolean } = {}) {
    const { AccountKit, defineConfig } = await import('@kevinjohn/adonisjs-account-kit')
    const { createAccountKitConfig } = await import('#config/account_kit')
    const kitConfig = createAccountKitConfig()
    const links: string[] = []
    const capture = async (_target: unknown, link: string) => {
      links.push(link)
    }
    const config = defineConfig({
      ...kitConfig,
      enabled: [...kitConfig.enabled!, 'invitations'],
      notify: {
        ...kitConfig.notify,
        invitationProvision: capture,
        accountActivationProvision: capture,
      },
      onCredentialsChangedTransaction: async () => {},
      onInvitationAccepted: options.failAfterMembership
        ? async (user, invitation, trx) => {
            await kitConfig.onInvitationAccepted!(user, invitation, trx)
            const createdMemberships = await accessControl.memberships.listForUser(user.id, trx)
            if (
              !createdMemberships.some(
                (membership) =>
                  String(membership.scopeId) === invitation.scope &&
                  membership.role === invitation.role
              )
            )
              throw new Error(
                'consumer test expected the invited membership before callback failure'
              )
            throw new Error('consumer test failure after membership creation')
          }
        : kitConfig.onInvitationAccepted,
    })
    const kit = new AccountKit({
      config: await config.resolver(app),
      db,
      limiter: await app.container.make('limiter.manager'),
    })
    const lastToken = () => decodeURIComponent(new URL(links.at(-1)!).pathname.split('/').at(-1)!)
    return { kit, lastToken }
  }

  async function createTeam(name: string) {
    const [team] = await db.table('teams').returning('id').insert({ name, created_at: new Date() })
    return Number(typeof team === 'object' ? team.id : team)
  }

  test('the sample mounts no managed invitation route, so acceptance stays on the kit service', async ({
    assert,
  }) => {
    // Mounting Account Kit's managed invitations would move acceptance to
    // POST <prefix>/auth/invitations/accept with the token in the body; this sample calls
    // kit.invitations directly instead.
    const { default: router } = await import('@adonisjs/core/services/router')
    const routes = Object.values(router.toJSON()).flat()
    assert.isNotEmpty(routes)
    assert.deepEqual(
      routes
        .filter(
          (route) =>
            /(^|\.)auth\.invitation\./.test(route.name ?? '') ||
            /\/auth\/invitations\//.test(route.pattern)
        )
        .map((route) => route.name ?? route.pattern),
      []
    )
  })

  test('one address invited to two teams gets both memberships on acceptance, in scope order', async ({
    assert,
  }) => {
    const { kit, lastToken } = await kitCapturingLinks()
    const owner = await createUser('inviter@example.com')
    const scopes = [await createTeam('Invite A'), await createTeam('Invite B')]
    for (const scopeId of scopes)
      await accessControl.memberships.createFirstMember({ scopeId, userId: owner.id })
    const email = 'twice-invited@example.com'
    const tokens: string[] = []
    // Sent in reverse scope order; acceptance still grants in ascending String(scope) order.
    for (const scopeId of [...scopes].reverse()) {
      await kit.invitations.send({
        actorId: owner.id,
        email,
        role: 'editor',
        scope: String(scopeId),
      })
      tokens.push(lastToken())
    }
    const user = await kit.invitations.accept({ token: tokens[0], password: 'accepted-password-1' })
    const memberships = await accessControl.memberships.listForUser(user.id)
    assert.deepEqual(
      memberships.map((m) => [String(m.scopeId), m.role, m.status]),
      scopes
        .map(String)
        .sort()
        .map((scopeId) => [scopeId, 'editor', 'active'])
    )
    // The second invitation was consumed by the same acceptance.
    assert.isNull(await kit.invitations.inspect({ token: tokens[1] }))
  })

  test('a callback failure after membership creation rolls back acceptance and allows retry', async ({
    assert,
  }) => {
    const { kit: failingKit, lastToken } = await kitCapturingLinks({ failAfterMembership: true })
    const owner = await createUser('rollback-inviter@example.com')
    const scopeId = await createTeam('Invitation rollback')
    await accessControl.memberships.createFirstMember({ scopeId, userId: owner.id })
    await failingKit.invitations.send({
      actorId: owner.id,
      email: 'rollback-invitee@example.com',
      role: 'editor',
      scope: String(scopeId),
    })
    const token = lastToken()

    await assert.rejects(
      () => failingKit.invitations.accept({ token, password: 'rollback-password-1' }),
      /consumer test failure after membership creation/
    )
    assert.isNull(await db.from('users').where('email', 'rollback-invitee@example.com').first())
    const membershipsAfterFailure = await db.from('memberships').where('scope_id', scopeId)
    assert.deepEqual(
      membershipsAfterFailure.map((membership) => [
        String(membership.user_id),
        membership.role,
        membership.status,
      ]),
      [[String(owner.id), 'owner', 'active']]
    )
    const pendingInvitation = await failingKit.invitations.inspect({ token })
    assert.isNotNull(pendingInvitation)

    const { kit } = await kitCapturingLinks()
    const user = await kit.invitations.accept({ token, password: 'rollback-password-1' })
    const retriedMemberships = await accessControl.memberships.listForUser(user.id)
    assert.deepEqual(
      retriedMemberships.map((membership) => [
        String(membership.scopeId),
        membership.role,
        membership.status,
      ]),
      [[String(scopeId), 'editor', 'active']]
    )
    const consumedInvitation = await kit.invitations.inspect({ token })
    assert.isNull(consumedInvitation)
  })

  test('a self-registered user with a pending scoped invitation joins the team on activation', async ({
    assert,
  }) => {
    const { kit, lastToken } = await kitCapturingLinks()
    const owner = await createUser('matcher@example.com')
    const scopeId = await createTeam('Invite match')
    await accessControl.memberships.createFirstMember({ scopeId, userId: owner.id })
    const email = 'registered-later@example.com'
    await kit.invitations.send({ actorId: owner.id, email, role: 'editor', scope: String(scopeId) })
    const user = await kit.registration.register({ email, password: 'registered-password-1' })
    assert.deepEqual(await accessControl.memberships.listForUser(user.id), [])
    await kit.emailVerification.complete({ token: lastToken(), password: 'registered-password-1' })
    const joined = await accessControl.memberships.listForUser(user.id)
    assert.deepEqual(
      joined.map((m) => [String(m.scopeId), m.role]),
      [[String(scopeId), 'editor']]
    )
  })
})

test.group('access-control:doctor in the consumer', () => {
  test('the doctor runs through ace against the migrated database and exits 0', async ({
    assert,
  }) => {
    const { default: ace } = await import('@adonisjs/core/services/ace')
    ace.ui.switchMode('raw')
    const command = await ace.exec('access-control:doctor', ['--json'])
    const logs = (ace.ui.logger.getLogs() as Array<{ message: string }>).map((l) => l.message)
    const report = JSON.parse(logs.find((line) => line.startsWith('{'))!) as {
      checks: Array<{ name: string; ok: boolean }>
    }
    assert.equal(command.exitCode, 0, logs.join('\n'))
    assert.include(
      report.checks.map((c) => c.name),
      'account_kit_version'
    )
    assert.isTrue(report.checks.every((c) => c.ok))
  })
})
