import { test } from '@japa/runner'
import { codeOf, membershipFixture } from './helpers/fixture.ts'
import { testEngine } from './helpers/database.ts'
import type { Trx } from '../src/types.ts'

for (const operation of ['add', 'changeRole', 'setStatus', 'grant', 'acceptInvitation'] as const) {
  test(`${operation} keeps validated input and change values after input reuse`, async ({
    assert,
  }) => {
    const f = await membershipFixture()
    try {
      const scopeId = await f.createScope()
      const owner = await f.createUser()
      const target = await f.createUser()
      await f.memberships.createFirstMember({ scopeId, userId: owner })
      if (operation === 'changeRole' || operation === 'setStatus') {
        await f.memberships.add({ actor: { id: owner }, scopeId, userId: target, role: 'viewer' })
      }
      f.changes.length = 0
      const entered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      let gated = false
      f.config.attach(f.db, {
        ...f.runner,
        async lockRow(trx, table, id) {
          if (!gated && table === f.names.scope) {
            gated = true
            entered.resolve()
            await release.promise
          }
          return f.runner.lockRow(trx, table, id)
        },
      })
      const input = {
        actor: { id: owner },
        scopeId,
        userId: target,
        role: 'editor',
        status: 'suspended' as 'active' | 'suspended',
        invitationId: 77,
        trx: undefined as Trx | undefined,
      }
      const write =
        operation === 'add'
          ? f.config.memberships.add(input)
          : operation === 'changeRole'
            ? f.config.memberships.changeRole(input)
            : operation === 'setStatus'
              ? f.config.memberships.setStatus(input)
              : f.runner.transaction(f.db, (trx) => {
                  input.trx = trx
                  return operation === 'grant'
                    ? f.config.memberships.grant(input as typeof input & { trx: Trx })
                    : f.config.memberships.acceptInvitation(input as typeof input & { trx: Trx })
                })
      await entered.promise
      input.role = 'owner'
      input.status = 'unknown' as never
      input.invitationId = 88
      release.resolve()
      const membership = await write
      assert.equal(membership.role, operation === 'setStatus' ? 'viewer' : 'editor', operation)
      assert.equal(membership.status, operation === 'setStatus' ? 'suspended' : 'active', operation)
      const stored = await f.config.memberships.find(scopeId, target)
      assert.equal(stored?.role, membership.role, operation)
      assert.equal(stored?.status, membership.status, operation)
      const [change] = f.changes
      assert.isDefined(change, operation)
      if ('role' in change) assert.equal(change.role, membership.role, operation)
      if ('to' in change)
        assert.equal(
          change.to,
          operation === 'setStatus' ? membership.status : membership.role,
          operation
        )
      if ('invitationId' in change) assert.equal(change.invitationId, 77)
    } finally {
      await f.cleanup()
    }
  })
}

test('acceptInvitation captures the recipient before its first parent lookup', async ({
  assert,
}) => {
  const f = await membershipFixture({ scopeKeyType: 'string' })
  try {
    const scopeId = await f.createScope()
    const original = await f.createUser()
    const replacement = await f.createUser()
    await f.memberships.createFirstMember({ scopeId, userId: await f.createUser() })
    f.changes.length = 0
    await f.runner.transaction(f.db, async (trx) => {
      const input = { scopeId, userId: original, role: 'editor', invitationId: 55, trx }
      const pending = f.memberships.acceptInvitation(input)
      input.userId = replacement
      const membership = await pending
      assert.equal(membership.userId, original)
    })
    const storedOriginal = await f.memberships.find(scopeId, original)
    assert.equal(storedOriginal?.role, 'editor')
    assert.isNull(await f.memberships.find(scopeId, replacement))
    assert.deepInclude(f.changes[0], {
      type: 'membership.invitation_accepted',
      scopeId,
      userId: original,
      role: 'editor',
      invitationId: 55,
    })
  } finally {
    await f.cleanup()
  }
})

test.group('membership transaction retries', () => {
  test('managed membership writes resolve original key spellings on each transaction attempt', async ({
    assert,
  }) => {
    const f = await membershipFixture({ keyType: 'string', caseInsensitiveKeys: true })
    try {
      const scope = await f.createScope()
      const owner = 'tchalla'
      const target = 'shuri'
      await f.db.table(f.names.users).insert([
        { id: owner, name: "T'Challa" },
        { id: target, name: 'Shuri' },
      ])
      await f.memberships.createFirstMember({ scopeId: scope, userId: owner })
      f.changes.length = 0

      const retry = new Error('retry transaction')
      const locks: Array<[string, number | string]> = []
      let first = true
      f.config.attach(f.db, {
        ...f.runner,
        async transaction(database, callback) {
          try {
            return await f.runner.transaction(database, callback)
          } catch (error) {
            if (error !== retry) throw error
            first = false
          }
          // The parent rows disappear between attempts, so fall back to the original input spelling.
          await f.db.from(f.names.memberships).where('scope_id', scope).delete()
          await f.db.from(f.names.scope).where('id', scope).delete()
          await f.db.from(f.names.users).whereIn('id', [owner, target]).delete()
          return f.runner.transaction(database, callback)
        },
        async lockRow(trx, table, id) {
          locks.push([table, id])
          if (first && table === f.names.scope) throw retry
          await f.runner.lockRow(trx, table, id)
        },
      })

      const scopeId = String(scope).toUpperCase()
      const actorId = String(owner).toUpperCase()
      const userId = String(target).toUpperCase()
      const result = await codeOf(
        f.config.memberships.add({ scopeId, actor: { id: actorId }, userId, role: 'editor' })
      )
      assert.deepEqual(locks, [
        [f.names.users, target],
        [f.names.users, owner],
        [f.names.scope, scope],
        [f.names.users, userId],
        [f.names.users, actorId],
        [f.names.scope, scopeId],
      ])
      assert.equal(result, 'E_ACCESS_CONTROL_FORBIDDEN')
      assert.deepEqual(f.changes, [])
    } finally {
      await f.cleanup()
    }
  }).skip(testEngine === 'pg', 'Case-insensitive fixture keys')
})
