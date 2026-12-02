import { test } from '@japa/runner'
import type { MembershipStatus, ScopeKey, UserKey } from '../src/types.ts'
import { codeOf, membershipFixture, type MembershipFixture } from './helpers/fixture.ts'

test('cleanup hooks receive historical stored role strings', async ({ assert }) => {
  const seen: string[] = []
  const fixture = await membershipFixture({
    async onMembershipChanged(change) {
      if (change.type === 'membership.left' || change.type === 'membership.removed') {
        seen.push(change.role)
      }
    },
  })
  try {
    const scopeId = await fixture.createScope()
    const ownerId = await fixture.createUser()
    const memberId = await fixture.createUser()
    await fixture.memberships.createFirstMember({ scopeId, userId: ownerId })
    await fixture.memberships.add({
      actor: { id: ownerId },
      scopeId,
      userId: memberId,
      role: 'viewer',
    })
    await fixture.db
      .from(fixture.names.memberships)
      .where({ scope_id: scopeId, user_id: memberId })
      .update({ role: 'retired' })
    await fixture.memberships.leave({ scopeId, userId: memberId })
    assert.deepEqual(seen, ['retired'])
    assert.isNull(await fixture.memberships.find(scopeId, memberId))
  } finally {
    await fixture.cleanup()
  }
})

test.group('managing historical roles', (group) => {
  let f: MembershipFixture
  let scopeId: ScopeKey
  let ownerId: UserKey
  let adminId: UserKey
  let memberId: UserKey
  group.each.setup(async () => {
    f = await membershipFixture()
    scopeId = await f.createScope()
    ownerId = await f.createUser('Carol Danvers')
    adminId = await f.createUser('Monica Rambeau')
    memberId = await f.createUser('Kamala Khan')
    await f.memberships.createFirstMember({ scopeId, userId: ownerId })
    await f.memberships.add({ actor: { id: ownerId }, scopeId, userId: adminId, role: 'admin' })
    await f.memberships.add({ actor: { id: ownerId }, scopeId, userId: memberId, role: 'viewer' })
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: scopeId, user_id: memberId })
      .update({ role: 'retired' })
    f.changes.length = 0
    return () => f.cleanup()
  })

  test('an owner can migrate a historical role to a configured non-owner role', async ({
    assert,
  }) => {
    const change = (id: UserKey, role: string) =>
      f.memberships.changeRole({ actor: { id }, scopeId, userId: memberId, role })
    assert.equal(await codeOf(change(adminId, 'editor')), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.equal(await codeOf(change(ownerId, 'retired')), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.equal(await codeOf(change(ownerId, 'owner')), 'E_ACCESS_CONTROL_OWNER_PROTECTED')
    assert.isEmpty(f.changes)
    assert.deepInclude(await change(ownerId, 'editor'), { role: 'editor', status: 'active' })
    assert.deepEqual(f.changes, [
      {
        type: 'membership.role_changed',
        scopeId,
        userId: memberId,
        actorId: ownerId,
        from: 'retired',
        to: 'editor',
      },
    ])
    const active = await f.memberships.findActive(scopeId, memberId)
    assert.equal(active?.role, 'editor')
  })

  test('an owner can suspend a historical role and must migrate it before reactivation', async ({
    assert,
  }) => {
    const set = (id: UserKey, status: MembershipStatus) =>
      f.memberships.setStatus({ actor: { id }, scopeId, userId: memberId, status })
    assert.equal(await codeOf(set(adminId, 'suspended')), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.deepInclude(await set(ownerId, 'suspended'), { role: 'retired', status: 'suspended' })
    assert.isNull(await f.memberships.findActive(scopeId, memberId))
    assert.equal(await codeOf(set(ownerId, 'active')), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.lengthOf(f.changes, 1)
    await f.memberships.changeRole({
      actor: { id: ownerId },
      scopeId,
      userId: memberId,
      role: 'viewer',
    })
    assert.deepInclude(await set(ownerId, 'active'), { role: 'viewer', status: 'active' })
  })

  test('an owner can remove a historical role', async ({ assert }) => {
    const remove = (id: UserKey) =>
      f.memberships.remove({ actor: { id }, scopeId, userId: memberId })
    assert.equal(await codeOf(remove(adminId)), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    await remove(ownerId)
    assert.isNull(await f.memberships.find(scopeId, memberId))
    assert.deepEqual(f.changes, [
      {
        type: 'membership.removed',
        scopeId,
        userId: memberId,
        actorId: ownerId,
        role: 'retired',
        reason: 'removed',
      },
    ])
  })

  test('ownership cannot be transferred to a member with a historical role', async ({ assert }) => {
    const before = await f.rows(scopeId)
    const transfer = () =>
      f.memberships.transferOwnership({ actor: { id: ownerId }, scopeId, toUserId: memberId })
    assert.equal(await codeOf(transfer()), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.deepEqual(await f.rows(scopeId), before)
    assert.isEmpty(f.changes)
    await f.memberships.changeRole({
      actor: { id: ownerId },
      scopeId,
      userId: memberId,
      role: 'viewer',
    })
    await transfer()
    const newOwner = await f.memberships.findActive(scopeId, memberId)
    const previousOwner = await f.memberships.findActive(scopeId, ownerId)
    assert.equal(newOwner?.role, 'owner')
    assert.equal(previousOwner?.role, 'admin')
  })
})
