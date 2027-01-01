import { test } from '@japa/runner'
import { defineAccessControl } from '../index.ts'
import { isCanonicalKey } from '../src/keys.ts'
import { haveSameKeys, sortUniqueKeys } from '../src/locks.ts'
import { codeOf, membershipFixture, type MembershipFixture } from './helpers/fixture.ts'

const actor = (id: number | string) => ({ id })

/** Creates a service whose runner records every lockRow call. */
function recordLocks(f: MembershipFixture) {
  const calls: Array<[string, number | string]> = []
  const memberships = f.membershipsWithRunner({
    ...f.runner,
    async lockRow(trx, table, id) {
      calls.push([table, id])
      return f.runner.lockRow(trx, table, id)
    },
  })
  return { calls, memberships }
}

test.group('locks: order and scope existence (spec 4.2)', (group) => {
  let f: MembershipFixture
  group.each.setup(async () => {
    f = await membershipFixture()
    return () => f.cleanup()
  })

  test('user rows lock in String(key) order, then the scope row', async ({ assert }) => {
    const s = await f.createScope()
    const users: Array<number | string> = []
    for (let i = 0; i < 10; i++) users.push(await f.createUser())
    const nine = users[8]
    const ten = users[9]
    assert.equal(nine, 9)
    assert.equal(ten, 10)
    await f.memberships.createFirstMember({ scopeId: s, userId: nine })
    const { calls, memberships } = recordLocks(f)
    await memberships.add({ actor: actor(nine), scopeId: s, userId: ten, role: 'viewer' })
    assert.deepEqual(calls, [
      [f.names.users, 10],
      [f.names.users, 9],
      [f.names.scope, s],
    ])
    calls.length = 0
    await memberships.remove({ actor: actor(nine), scopeId: s, userId: ten })
    assert.deepEqual(calls, [
      [f.names.users, 10],
      [f.names.users, 9],
      [f.names.scope, s],
    ])
    calls.length = 0
    await memberships.leave({ scopeId: s, userId: nine }).catch(() => {})
    assert.deepEqual(calls, [
      [f.names.users, 9],
      [f.names.scope, s],
    ])
  })

  test('identity checks lock both users, then the union of scopes, ascending', async ({
    assert,
  }) => {
    const scopes: Array<number | string> = []
    for (let i = 0; i < 10; i++) scopes.push(await f.createScope())
    const [a, t] = await Promise.all([f.createUser(), f.createUser()])
    await f.memberships.createFirstMember({ scopeId: scopes[9], userId: a })
    await f.memberships.createFirstMember({ scopeId: scopes[8], userId: t })
    await f.memberships.createFirstMember({ scopeId: scopes[1], userId: a })
    await f.memberships.add({ actor: actor(a), scopeId: scopes[1], userId: t, role: 'viewer' })
    const { calls, memberships } = recordLocks(f)
    await memberships.identityRoles({ actorId: t, targetId: a })
    assert.deepEqual(calls, [
      [f.names.users, a],
      [f.names.users, t],
      [f.names.scope, 10],
      [f.names.scope, 2],
      [f.names.scope, 9],
    ])
    calls.length = 0
    await f.runner
      .transaction(f.db, (trx) => memberships.prepareAccountDeletion({ userId: t, trx }))
      .catch(() => {})
    assert.deepEqual(calls, [
      [f.names.scope, 2],
      [f.names.scope, 9],
    ])
  })

  test('assertCanAdministerIdentity locks both users, then only the target scopes', async ({
    assert,
  }) => {
    const scopes: Array<number | string> = []
    for (let i = 0; i < 3; i++) scopes.push(await f.createScope())
    const [s1, s2, s3] = scopes
    const a = await f.createUser()
    const t = await f.createUser()
    const nobody = await f.createUser()
    for (const scopeId of scopes) await f.memberships.createFirstMember({ scopeId, userId: a })
    await f.memberships.add({ actor: actor(a), scopeId: s2, userId: t, role: 'viewer' })
    const users = (...ids: Array<number | string>) =>
      sortUniqueKeys(ids).map((id) => [f.names.users, id])
    const { calls, memberships } = recordLocks(f)
    await memberships.assertCanAdministerIdentity({ actorId: a, targetId: t })
    assert.deepEqual(calls, [...users(a, t), [f.names.scope, s2]])
    // A suspended target is still administered; the actor-only scopes s1 and s3 stay unlocked.
    await f.memberships.setStatus({ actor: actor(a), scopeId: s2, userId: t, status: 'suspended' })
    calls.length = 0
    await memberships.assertCanAdministerIdentity({ actorId: a, targetId: t })
    assert.deepEqual(calls, [...users(a, t), [f.names.scope, s2]])
    calls.length = 0
    assert.equal(
      await codeOf(memberships.assertCanAdministerIdentity({ actorId: a, targetId: nobody })),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
    assert.deepEqual(calls, users(a, nobody))
    calls.length = 0
    await memberships.assertCanAdministerIdentity({ actorId: t, targetId: t })
    assert.deepEqual(calls, [...users(t), [f.names.scope, s2]])
    calls.length = 0
    assert.equal(
      await codeOf(memberships.assertCanAdministerIdentity({ actorId: t, targetId: a })),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
    assert.deepEqual(calls, [
      ...users(a, t),
      ...sortUniqueKeys([s1, s2, s3]).map((s) => [f.names.scope, s]),
    ])
  })

  test('removeAllForScope locks the member users ascending before the scope', async ({
    assert,
  }) => {
    const s = await f.createScope()
    const users: Array<number | string> = []
    for (let i = 0; i < 10; i++) users.push(await f.createUser())
    await f.memberships.createFirstMember({ scopeId: s, userId: users[8] })
    await f.memberships.add({
      actor: actor(users[8]),
      scopeId: s,
      userId: users[9],
      role: 'viewer',
    })
    await f.memberships.add({
      actor: actor(users[8]),
      scopeId: s,
      userId: users[0],
      role: 'viewer',
    })
    const { calls, memberships } = recordLocks(f)
    await f.runner.transaction(f.db, (trx) => memberships.removeAllForScope({ scopeId: s, trx }))
    assert.deepEqual(calls, [
      [f.names.users, 1],
      [f.names.users, 10],
      [f.names.users, 9],
      [f.names.scope, s],
    ])
  })

  test('a missing scope row is reported to trusted calls and concealed from listing actors', async ({
    assert,
  }) => {
    const u = await f.createUser()
    assert.equal(
      await codeOf(f.memberships.createFirstMember({ scopeId: 404, userId: u })),
      'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
    )
    assert.equal(
      await codeOf(f.memberships.listForScope({ actor: actor(u), scopeId: 404 })),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
  })

  test('outsiders get the same refusal for existing and missing scopes in every managed write', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const missing = await f.createScope()
    const owner = await f.createUser('Diana Prince')
    const outsider = await f.createUser('Bruce Wayne')
    await f.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.db.from(f.names.scope).where('id', missing).delete()
    f.changes.length = 0

    const operations = {
      add: (scopeId: number | string) =>
        f.memberships.add({ scopeId, actor: actor(outsider), userId: owner, role: 'editor' }),
      changeRole: (scopeId: number | string) =>
        f.memberships.changeRole({
          scopeId,
          actor: actor(outsider),
          userId: owner,
          role: 'editor',
        }),
      setStatus: (scopeId: number | string) =>
        f.memberships.setStatus({
          scopeId,
          actor: actor(outsider),
          userId: owner,
          status: 'suspended',
        }),
      remove: (scopeId: number | string) =>
        f.memberships.remove({ scopeId, actor: actor(outsider), userId: owner }),
      transferOwnership: (scopeId: number | string) =>
        f.memberships.transferOwnership({ scopeId, actor: actor(outsider), toUserId: owner }),
    }

    const refusals = 'E_ACCESS_CONTROL_FORBIDDEN'
    const results: Record<string, string[]> = {}
    for (const [operation, run] of Object.entries(operations))
      results[operation] = [await codeOf(run(scope)), await codeOf(run(missing))]
    assert.deepEqual(results, {
      add: [refusals, refusals],
      changeRole: [refusals, refusals],
      setStatus: [refusals, refusals],
      remove: [refusals, refusals],
      transferOwnership: [refusals, refusals],
    })
    assert.deepEqual(f.changes, [])
  })

  test('listForScope locks the actor and scope in caller and package transactions', async ({
    assert,
  }) => {
    const scopeId = await f.createScope()
    const otherScopeId = await f.createScope()
    const owner = await f.createUser()
    const admin = await f.createUser()
    await f.memberships.createFirstMember({ scopeId, userId: owner })
    await f.memberships.createFirstMember({ scopeId: otherScopeId, userId: owner })
    const { calls, memberships } = recordLocks(f)
    const expectedLocks = [
      [f.names.users, admin],
      [f.names.scope, scopeId],
    ]
    await f.runner.transaction(f.db, async (trx) => {
      await memberships.add({
        actor: actor(owner),
        scopeId,
        userId: admin,
        role: 'admin',
        trx,
      })
      calls.length = 0
      const membershipReads: number[] = []
      const capture = ({ sql }: { sql: string }) => {
        if (sql.includes(f.names.memberships)) membershipReads.push(calls.length)
      }
      const client = trx.getReadClient()
      client.on('query', capture)
      try {
        const page = await memberships.listForScope({ actor: actor(admin), scopeId, trx })
        assert.deepEqual(calls, expectedLocks)
        assert.deepEqual(membershipReads, [2, 2])
        assert.sameMembers(
          page.items.map(({ userId }) => userId),
          [owner, admin]
        )
      } finally {
        client.off('query', capture)
      }
    })
    calls.length = 0
    const page = await memberships.listForScope({ actor: actor(admin), scopeId })
    assert.deepEqual(calls, expectedLocks)
    assert.sameMembers(
      page.items.map(({ userId }) => userId),
      [owner, admin]
    )
  })

  test('lockRow holds the row on engines that lock rows', async ({ assert }) => {
    const s = await f.createScope()
    const u = await f.createUser()
    await f.memberships.createFirstMember({ scopeId: s, userId: u })
    let release!: () => void
    const released = new Promise<void>((resolve) => (release = resolve))
    const holder = f.runner.transaction(f.db, async (trx) => {
      await f.runner.lockRow(trx, f.names.scope, s)
      await released
    })
    await new Promise((resolve) => setTimeout(resolve, 50))
    const probe = f.db.transaction(async (trx) => {
      const sql =
        f.engine === 'pg'
          ? 'select id from ?? where id = ? for update nowait'
          : 'select id from ?? where id = ? for update nowait'
      await trx.rawQuery(sql, [f.names.scope, s]).exec()
    })
    const code = await probe.then(
      () => 'free',
      (error: { code?: string }) => error.code
    )
    release()
    await holder
    assert.equal(code, f.engine === 'pg' ? '55P03' : 'ER_LOCK_NOWAIT')
  }).tags(['@row-locks'])
})

test.group('locks: key types and custom tables', () => {
  test('uuid keys normalise to lower case and reject malformed values', async ({ assert }) => {
    const f = await membershipFixture({ keyType: 'uuid' })
    try {
      const s = await f.createScope()
      const [o, u] = await Promise.all([f.createUser(), f.createUser()])
      await f.memberships.createFirstMember({ scopeId: s, userId: o })
      const upper = await f.memberships.add({
        actor: actor(o),
        scopeId: String(s).toUpperCase(),
        userId: String(u).toUpperCase(),
        role: 'viewer',
      })
      assert.equal(upper.userId, u)
      assert.equal(upper.scopeId, s)
      const spelled = String(u).toUpperCase()
      const lists = await f.memberships.listForUsers([spelled, u])
      assert.deepEqual([...lists.keys()], [spelled, u])
      assert.lengthOf(lists.get(spelled)!, 1)
      assert.deepEqual(lists.get(spelled), await f.memberships.listForUser(u))
      assert.deepEqual(lists.get(u), lists.get(spelled))
      assert.equal(
        await codeOf(f.memberships.find(s, 'not-a-uuid')),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
      assert.equal(await codeOf(f.memberships.find(s, 12)), 'E_ACCESS_CONTROL_INVALID_INPUT')
    } finally {
      await f.cleanup()
    }
  })

  test('string keys accept 1 to 254 characters and a different scope key type', async ({
    assert,
  }) => {
    const f = await membershipFixture({ keyType: 'string', scopeKeyType: 'integer' })
    try {
      const s = await f.createScope()
      const [o, u] = await Promise.all([f.createUser(), f.createUser()])
      assert.isNumber(s)
      assert.isString(o)
      await f.memberships.createFirstMember({ scopeId: s, userId: o })
      await f.memberships.add({ actor: actor(o), scopeId: s, userId: u, role: 'viewer' })
      assert.equal(await codeOf(f.memberships.find(s, '')), 'E_ACCESS_CONTROL_INVALID_INPUT')
      assert.equal(
        await codeOf(f.memberships.find(s, 'x'.repeat(255))),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
      assert.equal(await codeOf(f.memberships.find(s, 3)), 'E_ACCESS_CONTROL_INVALID_INPUT')
      assert.equal(await codeOf(f.memberships.find('1', o)), 'resolved')
      assert.equal(await codeOf(f.memberships.find('1.5', o)), 'E_ACCESS_CONTROL_INVALID_INPUT')
      assert.equal(
        await codeOf(f.memberships.find(Number.MAX_SAFE_INTEGER + 2, o)),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
      assert.equal(await codeOf(f.memberships.find(0, o)), 'E_ACCESS_CONTROL_INVALID_INPUT')
    } finally {
      await f.cleanup()
    }
  })

  test('a custom membershipsTable is used for every query', async ({ assert }) => {
    const f = await membershipFixture({
      membershipsTable: `team_members_${Date.now().toString(36)}`,
    })
    try {
      const s = await f.createScope()
      const o = await f.createUser()
      await f.memberships.createFirstMember({ scopeId: s, userId: o })
      assert.lengthOf(await f.db.from(f.names.memberships), 1)
      assert.isNotNull(await f.memberships.find(s, o))
    } finally {
      await f.cleanup()
    }
  })

  test('the unique (scope_id, user_id) key rejects a duplicate row', async ({ assert }) => {
    const f = await membershipFixture()
    try {
      const s = await f.createScope()
      const o = await f.createUser()
      await f.memberships.createFirstMember({ scopeId: s, userId: o })
      const now = f.runner.sqlTimestamp(f.db.connection())
      const violation = {
        sqlite: 'SQLITE_CONSTRAINT_UNIQUE',
        pg: '23505',
        mysql: 'ER_DUP_ENTRY',
      }[f.engine]
      const duplicate = f.db.table(f.names.memberships).insert({
        scope_id: s,
        user_id: o,
        role: 'viewer',
        status: 'active',
        created_at: now,
        updated_at: now,
      })
      assert.equal(await codeOf(duplicate), violation)
      assert.lengthOf(await f.rows(s), 1)
      assert.deepInclude(await f.memberships.find(s, o), { role: 'owner', status: 'active' })
    } finally {
      await f.cleanup()
    }
  })

  test('memberships is unavailable until a database is attached', ({ assert }) => {
    const config = defineAccessControl({
      roles: ['viewer', 'owner'],
      ownerRole: 'owner',
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      permissions: {
        members: { list: 'viewer', manage: 'viewer' },
        invitations: { manage: 'viewer' },
      },
    })
    assert.throws(() => config.memberships, /attach/)
  })
})

test.group('keys: pure helpers', () => {
  test('haveSameKeys compares the sorted key sets element by element', ({ assert }) => {
    assert.isTrue(haveSameKeys([2, 1], [1, 2]))
    assert.isTrue(haveSameKeys(['b', 'a'], ['a', 'b']))
    assert.isFalse(haveSameKeys(['a\nb'], ['a', 'b']))
    assert.isFalse(haveSameKeys([1], [1, 2]))
    assert.isFalse(haveSameKeys([], [1]))
  })

  test('isCanonicalKey accepts only the normalised spelling of a key', ({ assert }) => {
    assert.isTrue(isCanonicalKey('integer', '7'))
    assert.isFalse(isCanonicalKey('integer', '07'))
    assert.isFalse(isCanonicalKey('integer', 'x'))
    assert.isTrue(isCanonicalKey('uuid', '0f7b3f1e-3f5c-4f6a-9d2e-1c2b3a4d5e6f'))
    assert.isFalse(isCanonicalKey('uuid', '0F7B3F1E-3F5C-4F6A-9D2E-1C2B3A4D5E6F'))
    assert.isTrue(isCanonicalKey('string', 'Team A'))
    assert.isFalse(isCanonicalKey('string', ''))
  })
})

/** Runs `work` and returns its result with the number of queries it sent outside a transaction. */
async function countQueries<T>(f: MembershipFixture, work: () => Promise<T>) {
  let queries = 0
  const capture = () => void queries++
  const client = f.db.connection().getReadClient()
  client.on('query', capture)
  try {
    return { result: await work(), queries }
  } finally {
    client.off('query', capture)
  }
}

/** An app-owned memberships table on SQLite whose user column ignores case, as on MySQL. */
async function caseInsensitiveMemberships(f: MembershipFixture, userIds: string[]) {
  const table = `${f.names.memberships}_app`
  await f.db.rawQuery(
    `create table ${table} (id integer primary key, scope_id text, user_id text collate nocase, role text, status text, created_at text, updated_at text)`
  )
  const at = '2026-01-01T10:00:00.000Z'
  await f.db.table(table).insert(
    userIds.map((userId, index) => ({
      scope_id: `team_${index}`,
      user_id: userId,
      role: 'viewer',
      status: 'active',
      created_at: at,
      updated_at: at,
    }))
  )
  const config = defineAccessControl({ ...f.config.config, membershipsTable: table })
  return {
    memberships: config.attach(f.db, f.runner).memberships,
    drop: () => f.db.rawQuery(`drop table ${table}`),
  }
}

test.group('keys: case-insensitive string keys (MySQL default collation)', () => {
  test('listForUsers matches listForUser for every spelling of a string key', async ({
    assert,
  }) => {
    const f = await membershipFixture({ keyType: 'string', caseInsensitiveKeys: true })
    try {
      const scope = await f.createScope()
      const [owner, other] = [String(await f.createUser()), String(await f.createUser())]
      await f.memberships.createFirstMember({ scopeId: scope, userId: owner })
      const users = [owner, owner.toUpperCase(), other, other.toUpperCase(), 'absent']
      const lists = await f.memberships.listForUsers(users)
      assert.deepEqual([...lists.keys()], users)
      for (const userId of users)
        assert.deepEqual(lists.get(userId), await f.memberships.listForUser(userId))
      assert.lengthOf(lists.get(owner)!, 1)
      assert.lengthOf(lists.get(owner.toUpperCase())!, f.caseInsensitiveKeys ? 1 : 0)
      const count = async (userIds: string[]) => {
        const { queries } = await countQueries(f, () => f.memberships.listForUsers(userIds))
        return queries
      }
      // One read of the users and one of the memberships, plus one for each other spelling.
      assert.equal(await count([owner, other]), 2)
      assert.equal(await count([owner.toUpperCase()]), 3)
      assert.equal(await count([owner, owner.toUpperCase(), 'absent']), 4)
      assert.equal(await count([]), 0)
    } finally {
      await f.cleanup()
    }
  })

  test('listForUsers resolves the spelling of historical rows once', async ({ assert }) => {
    const f = await membershipFixture({ keyType: 'string', caseInsensitiveKeys: true })
    try {
      const user = String(await f.createUser())
      const spelled = user.toUpperCase()
      const { memberships, drop } = await caseInsensitiveMemberships(f, [spelled, spelled, user])
      try {
        for (const users of [[user], [spelled], [user, spelled]]) {
          const { result, queries } = await countQueries(f, () => memberships.listForUsers(users))
          assert.equal(queries, 3)
          for (const userId of users) {
            assert.lengthOf(result.get(userId)!, 3)
            assert.deepEqual(result.get(userId), await memberships.listForUser(userId))
          }
        }
      } finally {
        await drop()
      }
    } finally {
      await f.cleanup()
    }
  }).tags(['@sqlite'])

  test('listForUsers does not repeat a row that two batches match', async ({ assert }) => {
    // Case-sensitive users under a case-insensitive membership column.
    const f = await membershipFixture({ keyType: 'string' })
    try {
      const { memberships, drop } = await caseInsensitiveMemberships(f, ['ALEX'])
      try {
        const users = [
          'ALEX',
          ...Array.from({ length: 999 }, (_, index) => `user_${index}`),
          'alex',
        ]
        for (const id of users) await f.db.table(f.names.users).insert({ id, name: id })
        const { result, queries } = await countQueries(f, () => memberships.listForUsers(users))
        assert.equal(queries, 4)
        assert.lengthOf(result.get('ALEX')!, 1)
      } finally {
        await drop()
      }
    } finally {
      await f.cleanup()
    }
  }).tags(['@sqlite'])

  test('listForUsers reads an uncommitted user and membership by another spelling', async ({
    assert,
  }) => {
    const f = await membershipFixture({ keyType: 'string', caseInsensitiveKeys: true })
    try {
      const scope = await f.createScope()
      const spelled = f.caseInsensitiveKeys ? 'NEW_USER' : 'new_user'
      await assert.rejects(
        () =>
          f.runner.transaction(f.db, async (trx) => {
            await trx.table(f.names.users).insert({ id: 'new_user', name: 'new' })
            await f.memberships.createFirstMember({ scopeId: scope, userId: 'new_user', trx })
            const lists = await f.memberships.listForUsers([spelled], { trx })
            assert.deepEqual(
              lists.get(spelled)!.map((m) => [m.scopeId, m.userId]),
              [[scope, 'new_user']]
            )
            throw new Error('rollback')
          }),
        /rollback/
      )
      assert.deepEqual([...(await f.memberships.listForUsers([spelled]))], [[spelled, []]])
    } finally {
      await f.cleanup()
    }
  })

  test('string keys are locked, stored and compared by the spelling the parent row holds', async ({
    assert,
  }) => {
    const f = await membershipFixture({ keyType: 'string', caseInsensitiveKeys: true })
    try {
      const upper = (key: number | string) => String(key).toUpperCase()
      const scope = await f.createScope()
      const [owner, other, third] = await Promise.all([
        f.createUser(),
        f.createUser(),
        f.createUser(),
      ])
      const { calls, memberships } = recordLocks(f)
      const first = await memberships.createFirstMember({
        scopeId: upper(scope),
        userId: upper(owner),
      })
      assert.deepEqual([first.scopeId, first.userId], [scope, owner])
      const added = await memberships.add({
        actor: actor(upper(owner)),
        scopeId: upper(scope),
        userId: upper(other),
        role: 'admin',
      })
      assert.deepEqual([added.scopeId, added.userId], [scope, other])
      const rows = await f.rows(scope)
      assert.deepEqual(
        rows.map((row) => [row.scope_id, row.user_id]),
        [
          [scope, owner],
          [scope, other],
        ]
      )
      calls.length = 0
      const found = await memberships.find(upper(scope), upper(other))
      assert.equal(found?.userId, other)
      const listed = await memberships.listForUser(upper(other))
      assert.deepEqual(
        listed.map((m) => [m.scopeId, m.userId]),
        [[scope, other]]
      )
      const exported = await memberships.exportFor({ userId: upper(other) })
      assert.deepEqual(
        exported.memberships.map((m) => [m.scopeId, m.role]),
        [[scope, 'admin']]
      )
      assert.deepEqual(calls, [])
      const page = await memberships.listForScope({
        actor: actor(upper(owner)),
        scopeId: upper(scope),
      })
      assert.deepEqual(
        page.items.map((m) => [m.scopeId, m.userId]),
        [
          [scope, owner],
          [scope, other],
        ]
      )
      assert.deepEqual(calls, [
        [f.names.users, owner],
        [f.names.scope, scope],
      ])
      calls.length = 0
      await f.runner.transaction(f.db, async (trx) => {
        const member = await memberships.authorize({
          scopeId: upper(scope),
          userId: upper(other),
          permission: 'members:list',
          trx,
        })
        assert.deepEqual([member.scopeId, member.userId], [scope, other])
      })
      assert.deepEqual(calls, [])
      assert.deepEqual(
        f.changes.map((change) => ('userId' in change ? [change.scopeId, change.userId] : null)),
        [
          [scope, owner],
          [scope, other],
        ]
      )
      // The actor targeting an alias of their own key is self-management, not a role change.
      assert.equal(
        await codeOf(
          memberships.changeRole({
            actor: actor(owner),
            scopeId: scope,
            userId: upper(owner),
            role: 'admin',
          })
        ),
        'E_ACCESS_CONTROL_SELF_MANAGEMENT'
      )
      // Locks follow the stored spellings, whatever the caller wrote.
      calls.length = 0
      await memberships.add({
        actor: actor(upper(other)),
        scopeId: upper(scope),
        userId: upper(third),
        role: 'viewer',
      })
      assert.deepEqual(calls, [
        [f.names.users, other],
        [f.names.users, third],
        [f.names.scope, scope],
      ])
    } finally {
      await f.cleanup()
    }
  }).tags(['@not-pg'])
})

test('case-sensitive string parents keep distinct spellings and historical roles readable', async ({
  assert,
}) => {
  const f = await membershipFixture({ keyType: 'string' })
  try {
    const scope = await f.createScope()
    const owner = await f.createUser()
    await f.memberships.createFirstMember({ scopeId: scope, userId: owner })
    assert.isNull(await f.memberships.find(String(scope).toUpperCase(), owner))
    assert.isNull(await f.memberships.find(scope, String(owner).toUpperCase()))
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: scope, user_id: owner })
      .update({ role: 'legacy' })
    const found = await f.memberships.find(scope, owner)
    assert.equal(found?.role, 'legacy')
  } finally {
    await f.cleanup()
  }
}).tags(['@not-mysql'])
