import { test } from '@japa/runner'
import { codeOf, membershipFixture, type MembershipFixture } from './helpers/fixture.ts'

test.group('scope ownership', (group) => {
  let f: MembershipFixture
  group.each.setup(async () => {
    f = await membershipFixture()
    return () => f.cleanup()
  })

  for (const operation of ['grant', 'acceptInvitation'] as const) {
    test(`${operation} cannot create the first membership when ownership is enabled`, async ({
      assert,
    }) => {
      const scopeId = await f.createScope()
      const ownerId = await f.createUser('Diana Prince')
      const userId = await f.createUser('Dinah Lance')
      const admit = () =>
        f.runner.transaction(f.db, (trx) =>
          f.memberships[operation]({ scopeId, userId, role: 'viewer', invitationId: 7, trx })
        )

      assert.equal(await codeOf(admit()), 'E_ACCESS_CONTROL_INVALID_INPUT')
      assert.isEmpty(await f.rows(scopeId))
      assert.isEmpty(f.changes)
      await f.memberships.createFirstMember({ scopeId, userId: ownerId })

      assert.deepInclude(await admit(), { role: 'viewer', status: 'active', userId })
      assert.lengthOf(await f.rows(scopeId), 2)

      // A host can have historical membership data even after this guard ships.
      await f.db
        .from(f.names.memberships)
        .where({ scope_id: scopeId, user_id: ownerId })
        .update({ role: 'retired' })
      await f.memberships.leave({ scopeId, userId })
      assert.deepInclude(await admit(), { role: 'viewer', status: 'active', userId })
    })
  }

  test('grant and invitation acceptance can start scopes when ownership is disabled', async ({
    assert,
  }) => {
    const g = await membershipFixture({ owner: false })
    try {
      const grantScope = await g.createScope()
      const invitationScope = await g.createScope()
      const userId = await g.createUser('Jean Grey')
      const grant = await g.runner.transaction(g.db, (trx) =>
        g.memberships.grant({ scopeId: grantScope, userId, role: 'viewer', trx })
      )
      const accepted = await g.runner.transaction(g.db, (trx) =>
        g.memberships.acceptInvitation({
          scopeId: invitationScope,
          userId,
          role: 'viewer',
          invitationId: 23,
          trx,
        })
      )
      assert.deepInclude(grant, { scopeId: grantScope, userId, role: 'viewer' })
      assert.deepInclude(accepted, { scopeId: invitationScope, userId, role: 'viewer' })
    } finally {
      await g.cleanup()
    }
  })

  test('a suspended owner can neither leave nor delete their account', async ({ assert }) => {
    const scopeId = await f.createScope()
    const ownerId = await f.createUser('Ororo Munroe')
    const userId = await f.createUser('Kitty Pryde')
    await f.memberships.createFirstMember({ scopeId, userId: ownerId })
    await f.memberships.add({ actor: { id: ownerId }, scopeId, userId, role: 'viewer' })
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: scopeId, user_id: ownerId })
      .update({ status: 'suspended' })
    const before = await f.rows(scopeId)
    f.changes.length = 0

    assert.equal(
      await codeOf(f.memberships.leave({ scopeId, userId: ownerId })),
      'E_ACCESS_CONTROL_OWNER_PROTECTED'
    )
    const deleteAccount = f.runner.transaction(f.db, async (trx) => {
      await f.runner.lockRow(trx, f.names.users, ownerId)
      await f.memberships.prepareAccountDeletion({ userId: ownerId, trx })
      await trx.from(f.names.users).where('id', ownerId).delete()
    })
    assert.equal(await codeOf(deleteAccount), 'E_ACCESS_CONTROL_LAST_OWNER')
    assert.deepEqual(await f.rows(scopeId), before)
    assert.isEmpty(f.changes)
    assert.isOk(await f.db.from(f.names.users).where('id', ownerId).first())
  })

  test('createFirstMember rejects a missing user with the package error', async ({ assert }) => {
    const scopeId = await f.createScope()
    assert.equal(
      await codeOf(f.memberships.createFirstMember({ scopeId, userId: 999_999 })),
      'E_ACCESS_CONTROL_USER_NOT_FOUND'
    )
    assert.isEmpty(await f.rows(scopeId))
    assert.isEmpty(f.changes)
    assert.deepInclude(
      await f.memberships.createFirstMember({
        scopeId,
        userId: await f.createUser('Miles Morales'),
      }),
      { role: 'owner', status: 'active' }
    )
  })
})

test('manager self-management leaves an unchanged role and status alone', async ({ assert }) => {
  const f = await membershipFixture()
  try {
    const scopeId = await f.createScope()
    const userId = await f.createUser('Jessica Jones')
    const membership = await f.memberships.createFirstMember({ scopeId, userId })
    const self = { actor: { id: userId }, scopeId, userId }
    const before = await f.rows(scopeId)
    f.changes.length = 0

    assert.equal(
      await codeOf(f.memberships.add({ ...self, role: 'owner' })),
      'E_ACCESS_CONTROL_ALREADY_MEMBER'
    )
    assert.deepEqual(await f.memberships.changeRole({ ...self, role: 'owner' }), membership)
    assert.deepEqual(await f.memberships.setStatus({ ...self, status: 'active' }), membership)
    assert.equal(
      await codeOf(f.memberships.changeRole({ ...self, role: 'viewer' })),
      'E_ACCESS_CONTROL_SELF_MANAGEMENT'
    )
    assert.equal(
      await codeOf(f.memberships.setStatus({ ...self, status: 'suspended' })),
      'E_ACCESS_CONTROL_SELF_MANAGEMENT'
    )
    assert.deepEqual(await f.rows(scopeId), before)
    assert.isEmpty(f.changes)
  } finally {
    await f.cleanup()
  }
})

test.group('scope ownership: ownerDemotedTo (#265)', () => {
  const peerGrants = {
    project: { read: 'viewer', write: { only: ['editor', 'admin', 'owner'] } },
    members: {
      list: { only: ['admin', 'auditor', 'owner'] },
      manage: { only: ['admin', 'owner'] },
    },
    invitations: { manage: { only: ['admin', 'owner'] } },
  } as const

  for (const [label, options, demotedTo] of [
    ['an explicit role among peers below the owner', { ownerDemotedTo: 'auditor' }, 'auditor'],
    [
      'the only role below the owner by default',
      { roles: { viewer: 0, editor: 1, auditor: 1, admin: 2, owner: 3 } },
      'admin',
    ],
    [
      'an explicit lower role in a tuple config',
      { roles: undefined, permissions: undefined, ownerDemotedTo: 'viewer' },
      'viewer',
    ],
  ] as const) {
    test(`transferOwnership demotes the previous owner to ${label}`, async ({ assert }) => {
      const f = await membershipFixture({
        roles: { viewer: 0, editor: 1, admin: 2, auditor: 2, owner: 3 },
        permissions: peerGrants,
        ...options,
      })
      try {
        const scopeId = await f.createScope()
        const [ownerId, editorId] = await Promise.all([f.createUser(), f.createUser()])
        await f.memberships.createFirstMember({ scopeId, userId: ownerId })
        await f.memberships.add({
          actor: { id: ownerId },
          scopeId,
          userId: editorId,
          role: 'editor',
        })
        f.changes.length = 0
        await f.memberships.transferOwnership({
          actor: { id: ownerId },
          scopeId,
          toUserId: editorId,
        })
        assert.equal((await f.memberships.find(scopeId, ownerId))!.role, demotedTo)
        assert.equal((await f.memberships.find(scopeId, editorId))!.role, 'owner')
        assert.deepEqual(f.changes, [
          {
            type: 'membership.ownership_transferred',
            scopeId,
            fromUserId: ownerId,
            toUserId: editorId,
            demotedTo: demotedTo as never,
          },
        ])
      } finally {
        await f.cleanup()
      }
    })
  }
})

test('a historical role under a tiered map is managed by the owner only (#265)', async ({
  assert,
}) => {
  const f = await membershipFixture({
    roles: { viewer: 0, editor: 1, billing: 1, admin: 2, owner: 3 },
    permissions: {
      members: { list: 'admin', manage: { only: ['billing', 'admin', 'owner'] } },
      invitations: { manage: 'admin' },
    },
  })
  try {
    const scopeId = await f.createScope()
    const [ownerId, adminId, billingId, retiredId] = await Promise.all([
      f.createUser(),
      f.createUser(),
      f.createUser(),
      f.createUser(),
    ])
    await f.memberships.createFirstMember({ scopeId, userId: ownerId })
    for (const [userId, role] of [
      [adminId, 'admin'],
      [billingId, 'billing'],
      [retiredId, 'editor'],
    ] as const)
      await f.memberships.add({ actor: { id: ownerId }, scopeId, userId, role })
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: scopeId, user_id: retiredId })
      .update({ role: 'retired' })
    const migrate = (actorId: number | string) =>
      f.memberships.changeRole({
        actor: { id: actorId },
        scopeId,
        userId: retiredId,
        role: 'viewer',
      })
    assert.equal(await codeOf(migrate(adminId)), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.equal(await codeOf(migrate(billingId)), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.deepInclude(await migrate(ownerId), { role: 'viewer' })
  } finally {
    await f.cleanup()
  }
})
