import { test } from '@japa/runner'
import { locksRows, testEngine } from './helpers/database.ts'
import { codeOf, membershipFixture, type MembershipFixture } from './helpers/fixture.ts'
import type { ScopeKey, Trx, UserKey } from '../src/types.ts'

const actor = (id: number | string) => ({ id })

test.group('memberships: concurrent operations serialise on the locks (spec 4.2)', (group) => {
  let f: MembershipFixture
  group.each.setup(async () => {
    f = await membershipFixture()
    return () => f.cleanup()
  })

  test('concurrent createFirstMember on an empty scope: exactly one succeeds', async ({
    assert,
  }) => {
    const s = await f.createScope()
    const [a, b] = await Promise.all([f.createUser(), f.createUser()])
    const results = await Promise.all([
      codeOf(f.memberships.createFirstMember({ scopeId: s, userId: a })),
      codeOf(f.memberships.createFirstMember({ scopeId: s, userId: b })),
    ])
    assert.sameMembers(results, ['resolved', 'E_ACCESS_CONTROL_SCOPE_NOT_EMPTY'])
    assert.lengthOf(await f.rows(s), 1)
    assert.lengthOf(f.changes, 1)
  })

  test('concurrent remove of two admins by each other: at most one succeeds', async ({
    assert,
  }) => {
    const s = await f.createScope()
    const [o, a, b] = await Promise.all([f.createUser(), f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: s, userId: o })
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: a, role: 'admin' })
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: b, role: 'admin' })
    const results = await Promise.all([
      codeOf(f.memberships.remove({ actor: actor(a), scopeId: s, userId: b })),
      codeOf(f.memberships.remove({ actor: actor(b), scopeId: s, userId: a })),
    ])
    assert.lengthOf(
      results.filter((result) => result === 'resolved'),
      1
    )
    assert.include(results, 'E_ACCESS_CONTROL_FORBIDDEN')
    assert.lengthOf(await f.rows(s), 2)
  })

  test('concurrent transferOwnership twice, and transfer versus remove: one active owner remains', async ({
    assert,
  }) => {
    const s = await f.createScope()
    const [o, a, b] = await Promise.all([f.createUser(), f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: s, userId: o })
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: a, role: 'admin' })
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: b, role: 'admin' })
    const twice = await Promise.all([
      codeOf(f.memberships.transferOwnership({ actor: actor(o), scopeId: s, toUserId: a })),
      codeOf(f.memberships.transferOwnership({ actor: actor(o), scopeId: s, toUserId: b })),
    ])
    assert.sameMembers(twice, ['resolved', 'E_ACCESS_CONTROL_FORBIDDEN'])
    const owners = async () => f.rows(s).where({ role: 'owner', status: 'active' })
    assert.lengthOf(await owners(), 1)
    const [ownerRow] = await owners()
    const newOwner = ownerRow.user_id
    const other = newOwner === a ? b : a
    const versus = await Promise.all([
      codeOf(
        f.memberships.transferOwnership({ actor: actor(newOwner), scopeId: s, toUserId: other })
      ),
      codeOf(f.memberships.remove({ actor: actor(newOwner), scopeId: s, userId: other })),
    ])
    assert.include(versus, 'resolved')
    assert.lengthOf(await owners(), 1)
    const rows = await f.rows(s)
    assert.isTrue(rows.every((row) => ['owner', 'admin'].includes(row.role)))
  })

  test('barrier-synchronized transfer, demotion, and removal preserve exactly one active owner', async ({
    assert,
  }) => {
    const s = await f.createScope()
    const [owner, target] = await Promise.all([f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: s, userId: owner })
    const input = { actor: actor(owner), scopeId: s, userId: target }
    await f.memberships.add({ ...input, role: 'admin' })
    const operations = [
      () => f.memberships.transferOwnership({ actor: actor(owner), scopeId: s, toUserId: target }),
      () => f.memberships.changeRole({ ...input, role: 'viewer' }),
      () => f.memberships.remove(input),
    ]
    const actual: string[] = []
    if (testEngine === 'pg') {
      const blocker = await f.db.transaction()
      const attempts: Promise<string>[] = []
      try {
        await f.runner.lockRow(blocker, f.names.scope, s)
        attempts.push(...operations.map((operation) => codeOf(operation())))
        const deadline = Date.now() + 5_000
        while (true) {
          const result = await blocker.rawQuery(
            `with recursive blocked(pid) as (
               select pg_backend_pid()
               union
               select waiting.pid
                 from pg_locks as waiting
                 join blocked as blocker on blocker.pid = any(pg_blocking_pids(waiting.pid))
                where not waiting.granted
             )
             select count(*)::int as count from blocked where pid <> pg_backend_pid()`
          )
          const waiting = Number(result.rows[0]?.count ?? 0)
          if (waiting === operations.length) break
          if (Date.now() >= deadline)
            throw new Error(
              `Expected ${operations.length} operations queued on ${f.names.scope}; saw ${waiting}`
            )
          await new Promise<void>((resolve) => setImmediate(resolve))
        }
        await blocker.commit()
      } finally {
        if (!blocker.isCompleted) await blocker.rollback()
        actual.push(...(await Promise.all(attempts)))
      }
    } else {
      const start = Promise.withResolvers<void>()
      const attempts = operations.map(async (operation) => {
        await start.promise
        return codeOf(operation())
      })
      start.resolve()
      actual.push(...(await Promise.all(attempts)))
    }
    const protectedOwner = 'E_ACCESS_CONTROL_OWNER_PROTECTED'
    const missing = 'E_ACCESS_CONTROL_NOT_A_MEMBER'
    const serialHistories = [
      ['resolved', protectedOwner, protectedOwner],
      ['resolved', 'resolved', protectedOwner],
      [missing, 'resolved', 'resolved'],
      [missing, missing, 'resolved'],
    ]
    assert.deepInclude(serialHistories, actual)
    const rows = await f.rows(s)
    const owners = rows.filter((row) => row.role === 'owner' && row.status === 'active')
    assert.lengthOf(owners, 1)
    const transferred = actual[0] === 'resolved'
    assert.equal(owners[0].user_id, transferred ? target : owner)
    assert.lengthOf(rows, transferred ? 2 : 1)
    if (transferred) assert.equal(rows.find((row) => row.user_id === owner)?.role, 'admin')
  })

  test(
    'fixed-seed role, status, removal, and ownership transitions preserve their invariants (seed {$self})'
  )
    .with([0x5eed1234, 0x1badb002, 0xdecafbad])
    .run(async ({ assert }, seed) => {
      let state = seed
      const next = () => {
        state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0
        return state
      }
      const families: Array<'changeRole' | 'setStatus' | 'transferOwnership' | 'remove'> = [
        'changeRole',
        'setStatus',
        'transferOwnership',
        'remove',
      ]
      for (let index = families.length - 1; index > 0; index -= 1) {
        const target = next() >>> 16
        const swapIndex = target % (index + 1)
        ;[families[index], families[swapIndex]] = [families[swapIndex], families[index]]
      }
      const familyCounts = new Map<(typeof families)[number], number>(
        families.map((name) => [name, 0])
      )
      const s = await f.createScope()
      const users = await Promise.all(Array.from({ length: 5 }, () => f.createUser()))
      await f.memberships.createFirstMember({ scopeId: s, userId: users[0] })
      for (const userId of users.slice(1))
        await f.memberships.add({ actor: actor(users[0]), scopeId: s, userId, role: 'admin' })

      let activeOwnerId = users[0]
      for (let step = 0; step < 24; step += 1) {
        const rows = await f.rows(s)
        const owner = rows.find((row) => row.user_id === activeOwnerId)
        assert.deepInclude(owner, { role: 'owner', status: 'active' }, `seed ${seed}, step ${step}`)
        const family = families[step % families.length]
        familyCounts.set(family, (familyCounts.get(family) ?? 0) + 1)
        const eligible = rows.filter(
          (row) =>
            row.user_id !== activeOwnerId && (family === 'setStatus' || row.status === 'active')
        )
        const target = eligible[(next() >>> 16) % eligible.length]
        assert.isDefined(target, `seed ${seed}, step ${step}: eligible target exists for ${family}`)

        if (family === 'changeRole') {
          const nextRole = target.role === 'viewer' ? 'admin' : 'viewer'
          await f.memberships.changeRole({
            actor: actor(activeOwnerId),
            scopeId: s,
            userId: target.user_id,
            role: nextRole,
          })
          const changed = await f.memberships.find(s, target.user_id)
          assert.equal(changed?.role, nextRole)
        } else if (family === 'setStatus') {
          const nextStatus = target.status === 'active' ? 'suspended' : 'active'
          await f.memberships.setStatus({
            actor: actor(activeOwnerId),
            scopeId: s,
            userId: target.user_id,
            status: nextStatus,
          })
          const changed = await f.memberships.find(s, target.user_id)
          assert.equal(changed?.status, nextStatus)
        } else if (family === 'transferOwnership') {
          const previousOwnerId = activeOwnerId
          await f.memberships.transferOwnership({
            actor: actor(previousOwnerId),
            scopeId: s,
            toUserId: target.user_id,
          })
          activeOwnerId = target.user_id
          const promoted = await f.memberships.find(s, activeOwnerId)
          assert.deepInclude(promoted, {
            role: 'owner',
            status: 'active',
          })
          const demoted = await f.memberships.find(s, previousOwnerId)
          assert.equal(demoted?.role, 'admin')
        } else {
          await f.memberships.remove({
            actor: actor(activeOwnerId),
            scopeId: s,
            userId: target.user_id,
          })
          assert.isNull(await f.memberships.find(s, target.user_id))
          await f.memberships.add({
            actor: actor(activeOwnerId),
            scopeId: s,
            userId: target.user_id,
            role: 'admin',
          })
          assert.deepInclude(await f.memberships.find(s, target.user_id), {
            role: 'admin',
            status: 'active',
          })
        }

        const after = await f.rows(s)
        const owners = after.filter((row) => row.role === 'owner' && row.status === 'active')
        assert.lengthOf(owners, 1, `seed ${seed}, step ${step}: exactly one active owner remains`)
        assert.equal(owners[0].user_id, activeOwnerId, `seed ${seed}, step ${step}: owner identity`)
      }

      for (const family of families)
        assert.equal(familyCounts.get(family), 6, `seed ${seed}: ${family}`)
    })
})

test.group('memberships: locked reads see later commits (spec 4.2)', (group) => {
  let f: MembershipFixture
  let trx: Trx | undefined
  group.each.setup(async () => {
    f = await membershipFixture()
    return async () => {
      if (trx && !trx.isCompleted) await trx.rollback()
      trx = undefined
      await f.cleanup()
    }
  })

  /** A plain Lucid transaction, repeatable read on MySQL, whose snapshot a first read fixes. */
  async function snapshotTransaction(scopeId: ScopeKey, userId: UserKey): Promise<Trx> {
    trx = await f.db.transaction()
    await f.memberships.find(scopeId, userId, trx)
    return trx
  }

  async function scopeWithOwner(): Promise<{ s: ScopeKey; o: UserKey }> {
    const s = await f.createScope()
    const o = await f.createUser()
    await f.memberships.createFirstMember({ scopeId: s, userId: o })
    return { s, o }
  }

  const owners = (s: ScopeKey) => f.rows(s).where({ role: 'owner', status: 'active' })

  test('transferOwnership reads the transfer another transaction committed', async ({ assert }) => {
    const { s, o } = await scopeWithOwner()
    const [b, c] = await Promise.all([f.createUser(), f.createUser()])
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: b, role: 'admin' })
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: c, role: 'admin' })
    const stale = await snapshotTransaction(s, o)
    await f.memberships.transferOwnership({ actor: actor(o), scopeId: s, toUserId: b })
    const code = await codeOf(
      f.memberships.transferOwnership({ actor: actor(o), scopeId: s, toUserId: c, trx: stale })
    )
    await stale.commit()
    assert.equal(code, 'E_ACCESS_CONTROL_FORBIDDEN')
    assert.lengthOf(await owners(s), 1)
  }).skip(!locksRows, 'Row-locking engines')

  test('a scope deleted after the snapshot is missing under the scope lock', async ({ assert }) => {
    const { s, o } = await scopeWithOwner()
    const [empty, u] = await Promise.all([f.createScope(), f.createUser()])
    const stale = await snapshotTransaction(s, o)
    await f.db.from(f.names.scope).where('id', empty).delete()
    assert.equal(
      await codeOf(f.memberships.createFirstMember({ scopeId: empty, userId: u, trx: stale })),
      'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
    )
  }).skip(!locksRows, 'Row-locking engines')

  test('identityRoles: a membership committed after the snapshot is a CONFLICT', async ({
    assert,
  }) => {
    const { s, o } = await scopeWithOwner()
    const t = await f.createUser()
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: t, role: 'viewer' })
    const elsewhere = await f.createScope()
    const stale = await snapshotTransaction(s, o)
    await f.memberships.createFirstMember({ scopeId: elsewhere, userId: t })
    assert.equal(
      await codeOf(f.memberships.identityRoles({ actorId: o, targetId: t, trx: stale })),
      'E_ACCESS_CONTROL_CONFLICT'
    )
  }).skip(testEngine !== 'mysql', 'Only MySQL keeps the older snapshot')

  test('assertCanAdministerIdentity: a target membership committed after the snapshot is a CONFLICT', async ({
    assert,
  }) => {
    const { s, o } = await scopeWithOwner()
    const t = await f.createUser()
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: t, role: 'viewer' })
    const elsewhere = await f.createScope()
    const stale = await snapshotTransaction(s, o)
    await f.memberships.createFirstMember({ scopeId: elsewhere, userId: t })
    assert.equal(
      await codeOf(
        f.memberships.assertCanAdministerIdentity({ actorId: o, targetId: t, trx: stale })
      ),
      'E_ACCESS_CONTROL_CONFLICT'
    )
  }).skip(testEngine !== 'mysql', 'Only MySQL keeps the older snapshot')

  test('assertCanAdministerIdentity reads an actor suspension another transaction committed', async ({
    assert,
  }) => {
    const { s, o } = await scopeWithOwner()
    const [a, t] = await Promise.all([f.createUser(), f.createUser()])
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: a, role: 'admin' })
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: t, role: 'viewer' })
    const stale = await snapshotTransaction(s, o)
    await f.memberships.setStatus({ actor: actor(o), scopeId: s, userId: a, status: 'suspended' })
    assert.equal(
      await codeOf(
        f.memberships.assertCanAdministerIdentity({ actorId: a, targetId: t, trx: stale })
      ),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
  }).skip(!locksRows, 'Row-locking engines')

  test('prepareAccountDeletion reads ownership another transaction committed', async ({
    assert,
  }) => {
    const { s, o } = await scopeWithOwner()
    const u = await f.createUser()
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: u, role: 'admin' })
    const stale = await snapshotTransaction(s, u)
    await f.memberships.transferOwnership({ actor: actor(o), scopeId: s, toUserId: u })
    await f.runner.lockRow(stale, f.names.users, u)
    assert.equal(
      await codeOf(f.memberships.prepareAccountDeletion({ userId: u, trx: stale })),
      'E_ACCESS_CONTROL_LAST_OWNER'
    )
  }).skip(!locksRows, 'Row-locking engines')

  test('add reads a user deleted after the snapshot as missing', async ({ assert }) => {
    const { s, o } = await scopeWithOwner()
    const u = await f.createUser()
    const stale = await snapshotTransaction(s, o)
    await f.db.from(f.names.users).where('id', u).delete()
    assert.equal(
      await codeOf(
        f.memberships.add({ actor: actor(o), scopeId: s, userId: u, role: 'viewer', trx: stale })
      ),
      'E_ACCESS_CONTROL_USER_NOT_FOUND'
    )
  }).skip(!locksRows, 'Row-locking engines')

  /** Deletes a scope, with its memberships, outside the stale transaction. */
  async function deleteScope(scopeId: ScopeKey): Promise<void> {
    await f.runner.transaction(f.db, async (client) => {
      await f.memberships.removeAllForScope({ scopeId, trx: client })
      await client.from(f.names.scope).where('id', scopeId).delete()
    })
  }

  test('identityRoles: a scope deleted after the snapshot is a CONFLICT', async ({ assert }) => {
    const { s, o } = await scopeWithOwner()
    const t = await f.createUser()
    const elsewhere = await f.createScope()
    await f.memberships.createFirstMember({ scopeId: elsewhere, userId: t })
    const stale = await snapshotTransaction(s, o)
    await deleteScope(elsewhere)
    assert.equal(
      await codeOf(f.memberships.identityRoles({ actorId: o, targetId: t, trx: stale })),
      'E_ACCESS_CONTROL_CONFLICT'
    )
  }).skip(testEngine !== 'mysql', 'Only MySQL keeps the older snapshot')

  test('prepareAccountDeletion: a scope deleted after the snapshot is a CONFLICT', async ({
    assert,
  }) => {
    const { s, o } = await scopeWithOwner()
    const u = await f.createUser()
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: u, role: 'viewer' })
    const stale = await snapshotTransaction(s, u)
    await deleteScope(s)
    await f.runner.lockRow(stale, f.names.users, u)
    assert.equal(
      await codeOf(f.memberships.prepareAccountDeletion({ userId: u, trx: stale })),
      'E_ACCESS_CONTROL_CONFLICT'
    )
  }).skip(testEngine !== 'mysql', 'Only MySQL keeps the older snapshot')

  test('removeAllForScope: a member committed after the snapshot is a CONFLICT', async ({
    assert,
  }) => {
    const { s, o } = await scopeWithOwner()
    const u = await f.createUser()
    const stale = await snapshotTransaction(s, o)
    await f.memberships.add({ actor: actor(o), scopeId: s, userId: u, role: 'viewer' })
    f.changes.length = 0
    assert.equal(
      await codeOf(f.memberships.removeAllForScope({ scopeId: s, trx: stale })),
      'E_ACCESS_CONTROL_CONFLICT'
    )
    await stale.rollback()
    assert.lengthOf(await f.rows(s), 2)
    assert.deepEqual(f.changes, [])
  }).skip(testEngine !== 'mysql', 'Only MySQL keeps the older snapshot')

  test('new teams and members in neighbouring scopes do not deadlock on index gaps', async ({
    assert,
  }) => {
    const results: string[] = []
    for (let round = 0; round < 6; round++) {
      // Each new member's index entry falls in the gap between the two scopes' owner rows.
      const [s1, s2] = [await f.createScope(), await f.createScope()]
      const o1 = await f.createUser()
      const u2 = await f.createUser()
      const u1 = await f.createUser()
      const o2 = await f.createUser()
      await f.memberships.createFirstMember({ scopeId: s1, userId: o1 })
      await f.memberships.createFirstMember({ scopeId: s2, userId: o2 })
      const [a, b] = await Promise.all([f.createUser(), f.createUser()])
      const createTeam = (userId: UserKey) =>
        f.db.transaction(async (client) => {
          const scopeId = await f.createScope()
          await f.memberships.createFirstMember({ scopeId, userId, trx: client })
        })
      const addMember = (scopeId: ScopeKey, o: UserKey, userId: UserKey) =>
        f.db.transaction((client) =>
          f.memberships.add({ actor: actor(o), scopeId, userId, role: 'viewer', trx: client })
        )
      results.push(
        ...(await Promise.all([codeOf(createTeam(a)), codeOf(createTeam(b))])),
        ...(await Promise.all([codeOf(addMember(s1, o1, u1)), codeOf(addMember(s2, o2, u2))]))
      )
    }
    assert.deepEqual([...new Set(results)], ['resolved'])
  }).skip(!locksRows, 'Row-locking engines')
})
