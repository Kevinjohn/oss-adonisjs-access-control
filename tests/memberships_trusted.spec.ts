import { rejects } from 'node:assert/strict'
import { test } from '@japa/runner'
import { testEngine } from './helpers/database.ts'
import { codeOf, membershipFixture, type MembershipFixture } from './helpers/fixture.ts'
import type { Trx } from '../src/types.ts'

const actor = (id: number | string) => ({ id })

test.group('memberships: trusted operations (spec 5.3 to 5.6)', (group) => {
  let f: MembershipFixture
  group.each.setup(async () => {
    f = await membershipFixture()
    return () => f.cleanup()
  })

  test('createFirstMember: owner role set, role input and SCOPE_NOT_EMPTY', async ({ assert }) => {
    const scope = await f.createScope()
    const [a, b] = await Promise.all([f.createUser(), f.createUser()])
    assert.equal(
      await codeOf(f.memberships.createFirstMember({ scopeId: scope, userId: a, role: 'admin' })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    const first = await f.memberships.createFirstMember({ scopeId: scope, userId: a })
    assert.deepInclude(first, { role: 'owner', status: 'active' })
    assert.deepEqual(f.changes, [
      { type: 'membership.first_member', scopeId: scope, userId: a, role: 'owner' },
    ])
    assert.equal(
      await codeOf(f.memberships.createFirstMember({ scopeId: scope, userId: b })),
      'E_ACCESS_CONTROL_SCOPE_NOT_EMPTY'
    )
    assert.equal(
      await codeOf(f.memberships.createFirstMember({ scopeId: 999_999, userId: b })),
      'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
    )
  })

  test('createFirstMember: without an owner role the role must manage members', async ({
    assert,
  }) => {
    const g = await membershipFixture({ owner: false })
    try {
      const scope = await g.createScope()
      const a = await g.createUser()
      assert.equal(
        await codeOf(g.memberships.createFirstMember({ scopeId: scope, userId: a })),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
      assert.equal(
        await codeOf(
          g.memberships.createFirstMember({ scopeId: scope, userId: a, role: 'editor' })
        ),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
      assert.equal(
        await codeOf(g.memberships.createFirstMember({ scopeId: scope, userId: a, role: 'ceo' })),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
      assert.deepInclude(
        await g.memberships.createFirstMember({ scopeId: scope, userId: a, role: 'admin' }),
        { role: 'admin' }
      )
    } finally {
      await g.cleanup()
    }
  })

  test('acceptInvitation: requires trx, a known non-owner role and no membership', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const [o, u] = await Promise.all([f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: scope, userId: o })
    f.changes.length = 0
    await rejects(
      f.memberships.acceptInvitation({
        scopeId: scope,
        userId: u,
        role: 'editor',
        invitationId: 1,
      } as never),
      { name: 'InvalidArgumentsException', message: /acceptInvitation requires a transaction/ }
    )
    const accepted = await f.runner.transaction(f.db, (trx) =>
      f.memberships.acceptInvitation({
        scopeId: scope,
        userId: u,
        role: 'editor',
        invitationId: 7,
        trx,
      })
    )
    assert.deepInclude(accepted, { userId: u, role: 'editor', status: 'active' })
    assert.deepEqual(f.changes, [
      {
        type: 'membership.invitation_accepted',
        scopeId: scope,
        userId: u,
        role: 'editor',
        invitationId: 7,
      },
    ])
    const inTrx = (input: Record<string, unknown>) =>
      codeOf(
        f.runner.transaction(f.db, (trx) =>
          f.memberships.acceptInvitation({ ...input, trx } as never)
        )
      )
    assert.equal(
      await inTrx({ scopeId: scope, userId: u, role: 'editor', invitationId: 8 }),
      'E_ACCESS_CONTROL_ALREADY_MEMBER'
    )
    assert.equal(
      await inTrx({ scopeId: scope, userId: o, role: 'owner', invitationId: 9 }),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    const v = await f.createUser()
    assert.equal(
      await inTrx({ scopeId: scope, userId: v, role: 'owner', invitationId: 9 }),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await inTrx({ scopeId: scope, userId: v, role: 'ceo', invitationId: 9 }),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await inTrx({ scopeId: 999_999, userId: v, role: 'editor', invitationId: 9 }),
      'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
    )
  })

  test('grant: requires trx, a known non-owner role, an existing user and scope, and no membership', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const [o, u] = await Promise.all([f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: scope, userId: o })
    f.changes.length = 0
    await rejects(f.memberships.grant({ scopeId: scope, userId: u, role: 'editor' } as never), {
      name: 'InvalidArgumentsException',
      message: /grant requires a transaction/,
    })
    const inTrx = (input: Record<string, unknown>) =>
      codeOf(f.runner.transaction(f.db, (trx) => f.memberships.grant({ ...input, trx } as never)))
    assert.equal(
      await inTrx({ scopeId: scope, userId: u, role: 'owner' }),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await inTrx({ scopeId: scope, userId: u, role: 'ceo' }),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await inTrx({ scopeId: scope, userId: 999_999, role: 'editor' }),
      'E_ACCESS_CONTROL_USER_NOT_FOUND'
    )
    assert.equal(
      await inTrx({ scopeId: 999_999, userId: u, role: 'editor' }),
      'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
    )
    assert.deepEqual(f.changes, [])
    const granted = await f.runner.transaction(f.db, (trx) =>
      f.memberships.grant({ scopeId: scope, userId: u, role: 'editor', trx })
    )
    assert.deepInclude(granted, { scopeId: scope, userId: u, role: 'editor', status: 'active' })
    assert.deepEqual(f.changes.at(-1), {
      type: 'membership.granted',
      scopeId: scope,
      userId: u,
      role: 'editor',
    })
    assert.equal(
      await inTrx({ scopeId: scope, userId: u, role: 'viewer' }),
      'E_ACCESS_CONTROL_ALREADY_MEMBER'
    )
  })

  test('grant: an outer rollback and a throwing hook leave no row', async ({ assert }) => {
    const scope = await f.createScope()
    const u = await f.createUser()
    await f.memberships.createFirstMember({ scopeId: scope, userId: await f.createUser() })
    await assert.rejects(
      () =>
        f.runner.transaction(f.db, async (trx) => {
          await f.memberships.grant({ scopeId: scope, userId: u, role: 'editor', trx })
          throw new Error('outer')
        }),
      'outer'
    )
    assert.isNull(await f.memberships.find(scope, u))
    const callbackError = new Error('hook')
    let callerTrx: unknown
    const g = await membershipFixture({
      onMembershipChanged: async (change, trx) => {
        if (change.type === 'membership.first_member') return
        assert.equal(change.type, 'membership.granted')
        assert.strictEqual(trx, callerTrx)
        throw callbackError
      },
    })
    try {
      const hookScope = await g.createScope()
      const hookUser = await g.createUser()
      await g.memberships.createFirstMember({ scopeId: hookScope, userId: await g.createUser() })
      await assert.rejects(
        () =>
          g.runner.transaction(g.db, async (trx) => {
            callerTrx = trx
            try {
              await g.memberships.grant({
                scopeId: hookScope,
                userId: hookUser,
                role: 'editor',
                trx,
              })
            } catch (error) {
              assert.strictEqual(error, callbackError)
              // The callback received the caller's live transaction. It is the caller that rolls back.
              const membership = await g.memberships.getMembership(hookScope, hookUser, trx)
              assert.equal(membership?.role, 'editor')
              throw error
            }
            assert.fail('expected callback rejection')
          }),
        'hook'
      )
      assert.isNull(await g.memberships.find(hookScope, hookUser))
    } finally {
      await g.cleanup()
    }
  })

  test('identityRoles: actor map is active only, target map includes suspended', async ({
    assert,
  }) => {
    // One at a time, so the ids ascend s1 < s2 < s3 like the maps; parallel inserts may not.
    const s1 = await f.createScope()
    const s2 = await f.createScope()
    const s3 = await f.createScope()
    const [a, t] = await Promise.all([f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: s1, userId: a })
    await f.memberships.createFirstMember({ scopeId: s2, userId: a })
    await f.memberships.createFirstMember({ scopeId: s3, userId: t })
    await f.memberships.add({ actor: actor(a), scopeId: s1, userId: t, role: 'viewer' })
    await f.memberships.add({ actor: actor(a), scopeId: s2, userId: t, role: 'editor' })
    await f.memberships.setStatus({ actor: actor(a), scopeId: s2, userId: t, status: 'suspended' })
    await f.memberships.add({ actor: actor(t), scopeId: s3, userId: a, role: 'admin' })
    await f.memberships.setStatus({ actor: actor(t), scopeId: s3, userId: a, status: 'suspended' })

    const { actorRoles, targetRoles } = await f.memberships.identityRoles({
      actorId: a,
      targetId: t,
    })
    assert.deepEqual(
      [...actorRoles.entries()],
      [
        [s1, 'owner'],
        [s2, 'owner'],
      ]
    )
    assert.deepEqual(
      [...targetRoles.entries()],
      [
        [s1, 'viewer'],
        [s2, 'editor'],
        [s3, 'owner'],
      ]
    )
    assert.equal(
      await codeOf(f.memberships.assertCanAdministerIdentity({ actorId: a, targetId: t })),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
    await f.memberships.leave({ scopeId: s3, userId: a })
    // The owner row cannot leave through the service; drop it directly to shape the next case.
    await f.db.from(f.names.memberships).where({ scope_id: s3, user_id: t }).delete()
    await f.memberships.assertCanAdministerIdentity({ actorId: a, targetId: t })
    const self = await f.memberships.identityRoles({ actorId: a, targetId: a })
    assert.deepEqual([...self.targetRoles.keys()], [s1, s2])
    await f.memberships.assertCanAdministerIdentity({ actorId: a, targetId: a })
    const nobody = await f.createUser('Kamala Khan')
    await f.memberships.assertCanAdministerIdentity({ actorId: nobody, targetId: nobody })
    assert.equal(
      await codeOf(f.memberships.assertCanAdministerIdentity({ actorId: a, targetId: nobody })),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
    assert.equal(
      await codeOf(f.memberships.identityRoles({ actorId: a, targetId: 'nope' })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
  })

  test('identityRoles preserves code-unit scope order across many unordered rows, with suspended targets', async ({
    assert,
  }) => {
    const [actorId, targetId] = await Promise.all([f.createUser(), f.createUser()])
    const scopes: (number | string)[] = []
    for (let index = 0; index < 30; index++) scopes.push(await f.createScope())
    const now = f.runner.sqlTimestamp(f.db)
    const rows = scopes
      .slice()
      .reverse()
      .flatMap((scopeId, index) => [
        {
          scope_id: scopeId,
          user_id: actorId,
          role: 'admin',
          status: index % 2 === 0 ? 'active' : 'suspended',
          created_at: now,
          updated_at: now,
        },
        {
          scope_id: scopeId,
          user_id: targetId,
          role: 'historical_role',
          status: 'suspended',
          created_at: now,
          updated_at: now,
        },
      ])
    await f.db.table(f.names.memberships).insert(rows)
    const roles = await f.memberships.identityRoles({ actorId, targetId })
    const sorted = (keys: (string | number)[]) =>
      keys.sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))
    assert.deepEqual(
      [...roles.actorRoles],
      sorted(
        rows
          .filter((row) => row.user_id === actorId && row.status === 'active')
          .map((row) => row.scope_id)
      ).map((id) => [id, 'admin'])
    )
    assert.deepEqual(
      [...roles.targetRoles],
      sorted(scopes).map((id) => [id, 'historical_role'])
    )
  })

  test('prepareAccountDeletion: refuses an active owner, else removes every membership', async ({
    assert,
  }) => {
    const [s1, s2] = await Promise.all([f.createScope(), f.createScope()])
    const [o, u] = await Promise.all([f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: s1, userId: o })
    await f.memberships.createFirstMember({ scopeId: s2, userId: u })
    await f.memberships.add({ actor: actor(o), scopeId: s1, userId: u, role: 'editor' })
    f.changes.length = 0
    assert.equal(
      await codeOf(
        f.runner.transaction(f.db, (trx) =>
          f.memberships.prepareAccountDeletion({ userId: u, trx })
        )
      ),
      'E_ACCESS_CONTROL_LAST_OWNER'
    )
    assert.lengthOf(await f.memberships.listForUser(u), 2)
    await f.db.from(f.names.memberships).where({ scope_id: s2, user_id: u }).delete()
    f.changes.length = 0
    await f.runner.transaction(f.db, async (trx) => {
      await f.memberships.prepareAccountDeletion({ userId: u, trx })
      await trx.from(f.names.users).where('id', u).delete()
    })
    assert.deepEqual(await f.memberships.listForUser(u), [])
    assert.deepEqual(f.changes, [
      {
        type: 'membership.removed',
        scopeId: s1,
        userId: u,
        actorId: null,
        role: 'editor',
        reason: 'account_deleted',
      },
    ])
    assert.isNotOk(await f.db.from(f.names.users).where('id', u).first())
    await rejects(f.memberships.prepareAccountDeletion({ userId: o } as never), {
      name: 'InvalidArgumentsException',
      message: /prepareAccountDeletion requires a transaction/,
    })
    const nobody = await f.createUser()
    await f.runner.transaction(f.db, (trx) =>
      f.memberships.prepareAccountDeletion({ userId: nobody, trx })
    )
    assert.lengthOf(f.changes, 1)
  })

  test('prepareAccountDeletion checks ownership using the membership read after locking its scope', async ({
    assert,
  }) => {
    const scopeId = await f.createScope()
    const userId = await f.createUser('Carol Danvers')
    const owner = await f.createUser('Wanda Maximoff')
    await f.memberships.createFirstMember({ scopeId, userId: owner })
    await f.memberships.add({ scopeId, actor: actor(owner), userId, role: 'editor' })
    f.changes.length = 0
    const memberships = f.membershipsWithRunner({
      ...f.runner,
      async lockRow(trx, table, id) {
        if (table === f.names.scope) {
          await trx
            .from(f.names.memberships)
            .where({ scope_id: scopeId, user_id: owner })
            .update({ role: 'admin' })
          await trx
            .from(f.names.memberships)
            .where({ scope_id: scopeId, user_id: userId })
            .update({ role: 'owner' })
        }
        await f.runner.lockRow(trx, table, id)
      },
    })
    const result = await codeOf(
      f.runner.transaction(f.db, async (trx) => {
        await f.runner.lockRow(trx, f.names.users, userId)
        await memberships.prepareAccountDeletion({ userId, trx })
      })
    )
    assert.equal(result, 'E_ACCESS_CONTROL_LAST_OWNER')
    const member = await f.memberships.find(scopeId, userId)
    assert.equal(member?.role, 'editor')
    assert.deepEqual(f.changes, [])
  })

  test('prepareAccountDeletion requires the SQLite writer lock even without memberships', async ({
    assert,
  }) => {
    const userId = await f.createUser('Kamala Khan')
    await assert.rejects(
      () => f.db.transaction((trx) => f.memberships.prepareAccountDeletion({ userId, trx })),
      /requires a transaction from TransactionManager.run/
    )
    await f.runner.transaction(f.db, (trx) => f.memberships.prepareAccountDeletion({ userId, trx }))
    assert.deepEqual(f.changes, [])
  }).skip(testEngine !== 'sqlite', 'SQLite writer lock')

  test('prepareAccountDeletion locks the user row without memberships on every driver', async ({
    assert,
  }) => {
    const userId = await f.createUser('Kamala Khan')
    const locked: unknown[][] = []
    const memberships = f.membershipsWithRunner({
      ...f.runner,
      async lockRow(_trx, table, id) {
        locked.push([table, id])
      },
    })
    // Only our code reads the spoofed name; Lucid's own methods run on the real transaction.
    const withDialectName = (trx: Trx, name: string): Trx =>
      new Proxy(trx, {
        get(target, key) {
          if (key === 'dialect') return { ...target.dialect, name }
          const value = Reflect.get(target, key, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    const names = testEngine === 'sqlite' ? ['better-sqlite3', 'sqlite3', 'libsql'] : [null]
    for (const name of names)
      await f.runner.transaction(f.db, (trx) =>
        memberships.prepareAccountDeletion({
          userId,
          trx: name === null ? trx : withDialectName(trx, name),
        })
      )
    assert.deepEqual(
      locked,
      names.map(() => [f.names.users, userId])
    )
  })

  test('deleting a scope or user row with memberships present fails on the RESTRICT key', async ({
    assert,
  }) => {
    const s = await f.createScope()
    const o = await f.createUser()
    await f.memberships.createFirstMember({ scopeId: s, userId: o })
    const violation = {
      sqlite: { code: 'SQLITE_CONSTRAINT_TRIGGER', message: /FOREIGN KEY constraint failed/i },
      pg: { code: '23503' },
      mysql: { code: 'ER_ROW_IS_REFERENCED_2' },
    }[f.engine]
    await rejects(async () => f.db.from(f.names.scope).where('id', s).delete(), violation)
    await rejects(async () => f.db.from(f.names.users).where('id', o).delete(), violation)
    assert.deepInclude(await f.memberships.find(s, o), { role: 'owner', status: 'active' })
  })

  test('removeAllForScope: one scope_deleted event per membership, then the scope row deletes', async ({
    assert,
  }) => {
    const s = await f.createScope()
    const [o, a, b] = await Promise.all([f.createUser(), f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: s, userId: o })
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: a, role: 'admin' })
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: b, role: 'viewer' })
    f.changes.length = 0
    await f.runner.transaction(f.db, async (trx) => {
      await f.memberships.removeAllForScope({ scopeId: s, actor: actor(o), trx })
      await trx.from(f.names.scope).where('id', s).delete()
    })
    assert.isNotOk(await f.db.from(f.names.scope).where('id', s).first())
    assert.deepEqual(
      f.changes.map((e) => [
        e.type,
        'userId' in e ? e.userId : null,
        'reason' in e ? e.reason : null,
        'actorId' in e ? e.actorId : null,
      ]),
      [
        ['membership.removed', o, 'scope_deleted', o],
        ['membership.removed', a, 'scope_deleted', o],
        ['membership.removed', b, 'scope_deleted', o],
      ]
    )
    await rejects(f.memberships.removeAllForScope({ scopeId: s } as never), {
      name: 'InvalidArgumentsException',
      message: /removeAllForScope requires a transaction/,
    })
    assert.equal(
      await codeOf(
        f.runner.transaction(f.db, (trx) => f.memberships.removeAllForScope({ scopeId: s, trx }))
      ),
      'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
    )
    const empty = await f.createScope()
    await f.runner.transaction(f.db, (trx) =>
      f.memberships.removeAllForScope({ scopeId: empty, trx })
    )
    assert.lengthOf(f.changes, 3)
  })

  test('removeAllForScope: a member set that changes before the lock is a CONFLICT', async ({
    assert,
  }) => {
    const s = await f.createScope()
    const [o, a] = await Promise.all([f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: s, userId: o })
    const spy = { ...f.runner, lockRow: f.runner.lockRow }
    let armed = true
    spy.lockRow = async (trx, table, id) => {
      if (armed && table === f.names.users) {
        armed = false
        // Through the same transaction: on SQLite the runner's writer lock would block another connection.
        await trx.table(f.names.memberships).insert({
          scope_id: s,
          user_id: a,
          role: 'viewer',
          status: 'active',
          created_at: f.runner.sqlTimestamp(trx),
          updated_at: f.runner.sqlTimestamp(trx),
        })
      }
      return f.runner.lockRow(trx, table, id)
    }
    const memberships = f.membershipsWithRunner(spy)
    assert.equal(
      await codeOf(
        f.runner.transaction(f.db, (trx) => memberships.removeAllForScope({ scopeId: s, trx }))
      ),
      'E_ACCESS_CONTROL_CONFLICT'
    )
    assert.lengthOf(await f.rows(s), 1)
  })

  test('exportFor returns ISO timestamps', async ({ assert }) => {
    const s = await f.createScope()
    const o = await f.createUser()
    await f.memberships.createFirstMember({ scopeId: s, userId: o })
    const exported = await f.memberships.exportFor({ userId: o })
    assert.lengthOf(exported.memberships, 1)
    assert.deepInclude(exported.memberships[0], { scopeId: s, role: 'owner', status: 'active' })
    assert.match(exported.memberships[0].createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)
    assert.equal(exported.memberships[0].createdAt, exported.memberships[0].updatedAt)
    await f.runner.transaction(f.db, async (trx) => {
      const inTrx = await f.memberships.exportFor({ userId: o, trx })
      assert.lengthOf(inTrx.memberships, 1)
    })
  })
})
