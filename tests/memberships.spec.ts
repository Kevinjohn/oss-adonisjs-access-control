import { rejects } from 'node:assert/strict'
import { test } from '@japa/runner'
import { errors } from '../index.ts'
import { codeOf, membershipFixture, type MembershipFixture } from './helpers/fixture.ts'

test.group('memberships: ordinary operations (spec 5.2)', (group) => {
  let f: MembershipFixture
  let scope: number | string
  let owner: number | string
  let admin: number | string
  let editor: number | string
  let viewer: number | string
  let outsider: number | string
  const actor = (id: number | string) => ({ id })

  group.each.setup(async () => {
    f = await membershipFixture()
    scope = await f.createScope()
    ;[owner, admin, editor, viewer, outsider] = await Promise.all([
      f.createUser(),
      f.createUser(),
      f.createUser(),
      f.createUser(),
      f.createUser(),
    ])
    await f.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.memberships.add({ actor: actor(owner), scopeId: scope, userId: admin, role: 'admin' })
    await f.memberships.add({ actor: actor(owner), scopeId: scope, userId: editor, role: 'editor' })
    await f.memberships.add({ actor: actor(owner), scopeId: scope, userId: viewer, role: 'viewer' })
    f.changes.length = 0
    return () => f.cleanup()
  })

  test('findActive resolves stored keys, narrows the active role and uses the supplied transaction', async ({
    assert,
  }) => {
    const lookup = (userId: number | string) =>
      f.memberships.findActive(String(scope), String(userId))
    assert.isNull(await lookup(outsider))
    assert.deepInclude(await lookup(editor), {
      scopeId: scope,
      userId: editor,
      role: 'editor',
      status: 'active',
    })
    await f.runner.transaction(f.db, async (trx) => {
      await trx.from(f.names.memberships).where('user_id', editor).update({ role: 'admin' })
      const updated = await f.memberships.findActive(scope, editor, trx)
      assert.equal(updated?.role, 'admin')
    })
    await f.memberships.setStatus({
      actor: actor(owner),
      scopeId: scope,
      userId: viewer,
      status: 'suspended',
    })
    assert.isNull(await lookup(viewer))
    await f.db.from(f.names.memberships).where('user_id', editor).update({ role: 'historical' })
    assert.equal(await codeOf(lookup(editor)), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    const stored = await f.memberships.find(scope, editor)
    assert.equal(stored?.role, 'historical')
  })

  test('authorize: returns the active membership that holds the permission, in the caller transaction', async ({
    assert,
  }) => {
    const check = (userId: number | string, permission: string, scopeId = scope) =>
      f.runner.transaction(f.db, (trx) =>
        f.memberships.authorize({ scopeId, userId, permission, trx })
      )
    assert.deepInclude(await check(admin, 'members:manage'), {
      scopeId: scope,
      userId: admin,
      role: 'admin',
      status: 'active',
    })
    const asViewer = await check(viewer, 'project:read')
    assert.equal(asViewer.role, 'viewer')
    // A role below the permission, a non-member, an unknown key and another scope are refused.
    const otherScope = await f.createScope()
    for (const refused of [
      () => check(viewer, 'members:manage'),
      () => check(outsider, 'project:read'),
      () => check(owner, 'lexcorp:audit'),
      () => check(owner, 'project:read', otherScope),
    ])
      assert.equal(await codeOf(refused()), 'E_ACCESS_CONTROL_FORBIDDEN')
    // A suspended membership and a stored role outside the configured roles are refused.
    await f.memberships.setStatus({
      actor: actor(owner),
      scopeId: scope,
      userId: editor,
      status: 'suspended',
    })
    assert.equal(await codeOf(check(editor, 'project:read')), 'E_ACCESS_CONTROL_FORBIDDEN')
    await f.db.from(f.names.memberships).where('user_id', admin).update({ role: 'intern' })
    assert.equal(await codeOf(check(admin, 'project:read')), 'E_ACCESS_CONTROL_FORBIDDEN')
    // The check needs the transaction of the work it authorizes.
    await rejects(
      f.memberships.authorize({
        scopeId: scope,
        userId: owner,
        permission: 'project:read',
      } as never),
      { name: 'InvalidArgumentsException', message: /authorize requires a transaction/ }
    )
    assert.deepEqual(
      f.changes.map((change) => change.type),
      ['membership.status_changed']
    )
  })

  test('add: happy path returns the membership and emits membership.added', async ({ assert }) => {
    const membership = await f.memberships.add({
      actor: actor(admin),
      scopeId: scope,
      userId: outsider,
      role: 'editor',
    })
    assert.deepInclude(membership, {
      scopeId: scope,
      userId: outsider,
      role: 'editor',
      status: 'active',
    })
    assert.isTrue(membership.createdAt.isValid)
    assert.equal(membership.createdAt.toMillis(), membership.updatedAt.toMillis())
    assert.deepEqual(f.changes, [
      {
        type: 'membership.added',
        scopeId: scope,
        userId: outsider,
        actorId: admin,
        role: 'editor',
      },
    ])
    assert.deepInclude(await f.memberships.find(scope, outsider), {
      role: 'editor',
      status: 'active',
    })
  })

  test('add: each error code', async ({ assert }) => {
    const add = (who: number | string, userId: number | string, role: string) =>
      codeOf(f.memberships.add({ actor: actor(who), scopeId: scope, userId, role }))
    assert.equal(await add(outsider, viewer, 'viewer'), 'E_ACCESS_CONTROL_FORBIDDEN')
    assert.equal(await add(editor, outsider, 'viewer'), 'E_ACCESS_CONTROL_FORBIDDEN')
    assert.equal(await add(admin, 999_999, 'viewer'), 'E_ACCESS_CONTROL_USER_NOT_FOUND')
    assert.equal(await add(admin, viewer, 'viewer'), 'E_ACCESS_CONTROL_ALREADY_MEMBER')
    // Adding oneself is not self-management: the actor is a manager, so already a member.
    assert.equal(await add(admin, admin, 'viewer'), 'E_ACCESS_CONTROL_ALREADY_MEMBER')
    assert.equal(await add(admin, outsider, 'ceo'), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.equal(await add(admin, outsider, 'owner'), 'E_ACCESS_CONTROL_OWNER_PROTECTED')
    assert.equal(await add(owner, outsider, 'owner'), 'E_ACCESS_CONTROL_OWNER_PROTECTED')
    // Role rows come before the user lookup, so a missing user cannot be told apart by the role.
    assert.equal(await add(admin, 999_999, 'ceo'), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.equal(await add(admin, 999_999, 'owner'), 'E_ACCESS_CONTROL_OWNER_PROTECTED')
    assert.equal(await add(admin, viewer, 'owner'), 'E_ACCESS_CONTROL_OWNER_PROTECTED')
    assert.equal(
      await codeOf(
        f.memberships.add({
          actor: actor(admin),
          scopeId: 999_999,
          userId: outsider,
          role: 'viewer',
        })
      ),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
    assert.equal(
      await codeOf(
        f.memberships.add({ actor: actor(admin), scopeId: scope, userId: 'abc', role: 'viewer' })
      ),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await codeOf(
        f.memberships.add({ actor: actor(admin), scopeId: -1, userId: outsider, role: 'viewer' })
      ),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.lengthOf(f.changes, 0)
  })

  test('add: a suspended actor is FORBIDDEN', async ({ assert }) => {
    await f.memberships.setStatus({
      actor: actor(owner),
      scopeId: scope,
      userId: admin,
      status: 'suspended',
    })
    assert.equal(
      await codeOf(
        f.memberships.add({ actor: actor(admin), scopeId: scope, userId: outsider, role: 'viewer' })
      ),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
  })

  test('add and changeRole at equal rank are allowed; a target outside the scope is NOT_A_MEMBER', async ({
    assert,
  }) => {
    const lower = await membershipFixture({ owner: false })
    try {
      const s = await lower.createScope()
      const [a, b] = await Promise.all([lower.createUser(), lower.createUser()])
      await lower.memberships.createFirstMember({ scopeId: s, userId: a, role: 'admin' })
      await lower.memberships.add({ actor: actor(a), scopeId: s, userId: b, role: 'admin' })
      const c = await lower.createUser()
      assert.deepInclude(
        await lower.memberships.add({ actor: actor(b), scopeId: s, userId: c, role: 'admin' }),
        { role: 'admin' }
      )
    } finally {
      await lower.cleanup()
    }
    const manager = await membershipFixture()
    try {
      const s = await manager.createScope()
      const [o, a, b] = await Promise.all([
        manager.createUser(),
        manager.createUser(),
        manager.createUser(),
      ])
      await manager.memberships.createFirstMember({ scopeId: s, userId: o })
      await manager.memberships.add({ actor: actor(o), scopeId: s, userId: a, role: 'admin' })
      await manager.memberships.changeRole({
        actor: actor(o),
        scopeId: s,
        userId: a,
        role: 'admin',
      })
      assert.equal(
        await codeOf(
          manager.memberships.changeRole({ actor: actor(a), scopeId: s, userId: b, role: 'admin' })
        ),
        'E_ACCESS_CONTROL_NOT_A_MEMBER'
      )
    } finally {
      await manager.cleanup()
    }
  })

  test('changeRole: happy path, unchanged skip and errors', async ({ assert }) => {
    const changed = await f.memberships.changeRole({
      actor: actor(admin),
      scopeId: scope,
      userId: viewer,
      role: 'editor',
    })
    assert.deepInclude(changed, { userId: viewer, role: 'editor' })
    assert.deepEqual(f.changes, [
      {
        type: 'membership.role_changed',
        scopeId: scope,
        userId: viewer,
        actorId: admin,
        from: 'viewer',
        to: 'editor',
      },
    ])
    const before = await f.memberships.find(scope, viewer)
    const same = await f.memberships.changeRole({
      actor: actor(admin),
      scopeId: scope,
      userId: viewer,
      role: 'editor',
    })
    assert.equal(same.updatedAt.toMillis(), before!.updatedAt.toMillis())
    assert.lengthOf(f.changes, 1)

    const change = (who: number | string, userId: number | string, role: string) =>
      codeOf(f.memberships.changeRole({ actor: actor(who), scopeId: scope, userId, role }))
    assert.equal(await change(editor, viewer, 'viewer'), 'E_ACCESS_CONTROL_FORBIDDEN')
    assert.equal(await change(admin, outsider, 'viewer'), 'E_ACCESS_CONTROL_NOT_A_MEMBER')
    assert.equal(await change(admin, admin, 'viewer'), 'E_ACCESS_CONTROL_SELF_MANAGEMENT')
    assert.equal(await change(admin, owner, 'viewer'), 'E_ACCESS_CONTROL_OWNER_PROTECTED')
    assert.equal(await change(admin, viewer, 'owner'), 'E_ACCESS_CONTROL_OWNER_PROTECTED')
    assert.equal(await change(admin, viewer, 'ceo'), 'E_ACCESS_CONTROL_UNKNOWN_ROLE')
    assert.equal(await change(owner, viewer, 'admin'), 'resolved')
    assert.lengthOf(f.changes, 2)
  })

  test('refusals for missing authority, protected owners and self-management preserve rows and events', async ({
    assert,
  }) => {
    const before = await f.rows(scope)
    for (const { manager, target, code } of [
      { manager: editor, target: viewer, code: 'E_ACCESS_CONTROL_FORBIDDEN' },
      { manager: admin, target: owner, code: 'E_ACCESS_CONTROL_OWNER_PROTECTED' },
      { manager: admin, target: admin, code: 'E_ACCESS_CONTROL_SELF_MANAGEMENT' },
    ]) {
      const input = { actor: actor(manager), scopeId: scope, userId: target }
      for (const operation of [
        () => f.memberships.changeRole({ ...input, role: 'editor' }),
        () => f.memberships.setStatus({ ...input, status: 'suspended' }),
        () => f.memberships.remove(input),
      ]) {
        assert.equal(await codeOf(operation()), code)
        assert.deepEqual(await f.rows(scope), before)
        assert.isEmpty(f.changes)
      }
    }
  })

  test('changeRole: a stored role outside the tuple denies with UNKNOWN_ROLE', async ({
    assert,
  }) => {
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: scope, user_id: viewer })
      .update({ role: 'ghost' })
    assert.equal(
      await codeOf(
        f.memberships.changeRole({
          actor: actor(admin),
          scopeId: scope,
          userId: viewer,
          role: 'editor',
        })
      ),
      'E_ACCESS_CONTROL_UNKNOWN_ROLE'
    )
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: scope, user_id: admin })
      .update({ role: 'ghost' })
    assert.equal(
      await codeOf(
        f.memberships.add({ actor: actor(admin), scopeId: scope, userId: outsider, role: 'viewer' })
      ),
      'E_ACCESS_CONTROL_UNKNOWN_ROLE'
    )
    assert.isFalse(f.config.can('ghost', 'project:read'))
  })

  test('setStatus: happy path, unchanged skip and errors', async ({ assert }) => {
    const suspended = await f.memberships.setStatus({
      actor: actor(admin),
      scopeId: scope,
      userId: editor,
      status: 'suspended',
    })
    assert.equal(suspended.status, 'suspended')
    assert.deepEqual(f.changes, [
      {
        type: 'membership.status_changed',
        scopeId: scope,
        userId: editor,
        actorId: admin,
        from: 'active',
        to: 'suspended',
      },
    ])
    await f.memberships.setStatus({
      actor: actor(admin),
      scopeId: scope,
      userId: editor,
      status: 'suspended',
    })
    assert.lengthOf(f.changes, 1)
    const reactivated = await f.memberships.setStatus({
      actor: actor(admin),
      scopeId: scope,
      userId: editor,
      status: 'active',
    })
    assert.equal(reactivated.status, 'active')
    assert.lengthOf(f.changes, 2)

    const set = (who: number | string, userId: number | string, status: string) =>
      codeOf(
        f.memberships.setStatus({
          actor: actor(who),
          scopeId: scope,
          userId,
          status: status as 'active',
        })
      )
    assert.equal(await set(editor, viewer, 'suspended'), 'E_ACCESS_CONTROL_FORBIDDEN')
    assert.equal(await set(admin, outsider, 'suspended'), 'E_ACCESS_CONTROL_NOT_A_MEMBER')
    assert.equal(await set(admin, admin, 'suspended'), 'E_ACCESS_CONTROL_SELF_MANAGEMENT')
    assert.equal(await set(admin, owner, 'suspended'), 'E_ACCESS_CONTROL_OWNER_PROTECTED')
    assert.equal(await set(admin, viewer, 'banned'), 'E_ACCESS_CONTROL_INVALID_INPUT')
  })

  test('remove: happy path and errors', async ({ assert }) => {
    await f.memberships.remove({ actor: actor(admin), scopeId: scope, userId: viewer })
    assert.isNull(await f.memberships.find(scope, viewer))
    assert.deepEqual(f.changes, [
      {
        type: 'membership.removed',
        scopeId: scope,
        userId: viewer,
        actorId: admin,
        role: 'viewer',
        reason: 'removed',
      },
    ])
    const remove = (who: number | string, userId: number | string) =>
      codeOf(f.memberships.remove({ actor: actor(who), scopeId: scope, userId }))
    assert.equal(await remove(editor, viewer), 'E_ACCESS_CONTROL_FORBIDDEN')
    assert.equal(await remove(admin, viewer), 'E_ACCESS_CONTROL_NOT_A_MEMBER')
    assert.equal(await remove(admin, admin), 'E_ACCESS_CONTROL_SELF_MANAGEMENT')
    assert.equal(await remove(admin, owner), 'E_ACCESS_CONTROL_OWNER_PROTECTED')
    assert.equal(await remove(owner, admin), 'resolved')
  })

  test('a non-manager gets 403, not 404, for a missing target', async ({ assert }) => {
    for (const method of ['changeRole', 'setStatus', 'remove'] as const) {
      const input = {
        actor: actor(viewer),
        scopeId: scope,
        userId: outsider,
        role: 'viewer',
        status: 'active',
      } as const
      assert.equal(await codeOf(f.memberships[method](input)), 'E_ACCESS_CONTROL_FORBIDDEN', method)
    }
  })

  test('leave: a member leaves, a suspended member leaves, the owner cannot', async ({
    assert,
  }) => {
    await f.memberships.leave({ scopeId: scope, userId: viewer })
    assert.isNull(await f.memberships.find(scope, viewer))
    assert.deepEqual(f.changes, [
      { type: 'membership.left', scopeId: scope, userId: viewer, role: 'viewer' },
    ])
    await f.memberships.setStatus({
      actor: actor(owner),
      scopeId: scope,
      userId: editor,
      status: 'suspended',
    })
    await f.memberships.leave({ scopeId: scope, userId: editor })
    assert.isNull(await f.memberships.find(scope, editor))
    assert.equal(
      await codeOf(f.memberships.leave({ scopeId: scope, userId: owner })),
      'E_ACCESS_CONTROL_OWNER_PROTECTED'
    )
    assert.equal(
      await codeOf(f.memberships.leave({ scopeId: scope, userId: outsider })),
      'E_ACCESS_CONTROL_NOT_A_MEMBER'
    )
    assert.equal(
      await codeOf(f.memberships.leave({ scopeId: 999_999, userId: outsider })),
      'E_ACCESS_CONTROL_NOT_A_MEMBER',
      'a missing scope reads like a missing membership: leave is open to every signed-in user'
    )
  })

  test('transferOwnership: demotes the old owner to the highest non-owner role atomically', async ({
    assert,
  }) => {
    await f.memberships.transferOwnership({ actor: actor(owner), scopeId: scope, toUserId: editor })
    assert.equal((await f.memberships.find(scope, owner))!.role, 'admin')
    assert.equal((await f.memberships.find(scope, editor))!.role, 'owner')
    assert.deepEqual(f.changes, [
      {
        type: 'membership.ownership_transferred',
        scopeId: scope,
        fromUserId: owner,
        toUserId: editor,
        demotedTo: 'admin',
      },
    ])
    const owners = await f.db.from(f.names.memberships).where({ scope_id: scope, role: 'owner' })
    assert.lengthOf(owners, 1)
  })

  test('transferOwnership: a failure mid-way rolls back both role writes', async ({ assert }) => {
    const failing = await membershipFixture({
      async onMembershipChanged(change) {
        if (change.type === 'membership.ownership_transferred') throw new Error('audit log down')
      },
    })
    try {
      const s = await failing.createScope()
      const [o, e] = await Promise.all([failing.createUser(), failing.createUser()])
      await failing.memberships.createFirstMember({ scopeId: s, userId: o })
      await failing.memberships.add({ actor: actor(o), scopeId: s, userId: e, role: 'editor' })
      await assert.rejects(
        () => failing.memberships.transferOwnership({ actor: actor(o), scopeId: s, toUserId: e }),
        /audit log down/
      )
      assert.equal((await failing.memberships.find(s, o))!.role, 'owner')
      assert.equal((await failing.memberships.find(s, e))!.role, 'editor')
    } finally {
      await failing.cleanup()
    }
  })

  test('transferOwnership: each error code', async ({ assert }) => {
    const transfer = (who: number | string, toUserId: number | string) =>
      codeOf(f.memberships.transferOwnership({ actor: actor(who), scopeId: scope, toUserId }))
    assert.equal(await transfer(admin, editor), 'E_ACCESS_CONTROL_FORBIDDEN')
    assert.equal(await transfer(outsider, editor), 'E_ACCESS_CONTROL_FORBIDDEN')
    assert.equal(await transfer(owner, owner), 'E_ACCESS_CONTROL_SELF_MANAGEMENT')
    assert.equal(await transfer(owner, outsider), 'E_ACCESS_CONTROL_NOT_A_MEMBER')
    await f.memberships.setStatus({
      actor: actor(owner),
      scopeId: scope,
      userId: editor,
      status: 'suspended',
    })
    assert.equal(await transfer(owner, editor), 'E_ACCESS_CONTROL_INVALID_INPUT')
    const noOwner = await membershipFixture({ owner: false })
    try {
      const s = await noOwner.createScope()
      const [a, b] = await Promise.all([noOwner.createUser(), noOwner.createUser()])
      await noOwner.memberships.createFirstMember({ scopeId: s, userId: a, role: 'admin' })
      await noOwner.memberships.add({ actor: actor(a), scopeId: s, userId: b, role: 'viewer' })
      assert.equal(
        await codeOf(
          noOwner.memberships.transferOwnership({ actor: actor(a), scopeId: s, toUserId: b })
        ),
        'E_ACCESS_CONTROL_OWNER_DISABLED'
      )
    } finally {
      await noOwner.cleanup()
    }
  })

  test('onMembershipChanged throwing rolls back the write', async ({ assert }) => {
    const failing = await membershipFixture({
      async onMembershipChanged(change) {
        if (change.type === 'membership.added')
          throw new errors.E_ACCESS_CONTROL_INVALID_INPUT('nope')
      },
    })
    try {
      const s = await failing.createScope()
      const [o, u] = await Promise.all([failing.createUser(), failing.createUser()])
      await failing.memberships.createFirstMember({ scopeId: s, userId: o })
      assert.equal(
        await codeOf(
          failing.memberships.add({ actor: actor(o), scopeId: s, userId: u, role: 'viewer' })
        ),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
      assert.isNull(await failing.memberships.find(s, u))
    } finally {
      await failing.cleanup()
    }
  })

  test('find and listForUser read without an actor', async ({ assert }) => {
    const other = await f.createScope()
    await f.memberships.createFirstMember({ scopeId: other, userId: viewer })
    const list = await f.memberships.listForUser(viewer)
    assert.deepEqual(
      list.map((m) => [m.scopeId, m.role]),
      [
        [scope, 'viewer'],
        [other, 'owner'],
      ]
    )
    assert.isNull(await f.memberships.find(scope, outsider))
    assert.deepEqual(await f.memberships.listForUser(outsider), [])
    assert.equal(await codeOf(f.memberships.find(scope, 'x')), 'E_ACCESS_CONTROL_INVALID_INPUT')
  })

  test('listForUsers returns what listForUser returns for each requested ID', async ({
    assert,
  }) => {
    const other = await f.createScope()
    await f.memberships.createFirstMember({ scopeId: other, userId: viewer })
    await f.memberships.add({ actor: actor(viewer), scopeId: other, userId: owner, role: 'admin' })
    // The later row is the older membership, so the order comes from created_at.
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: other, user_id: viewer })
      .update({ created_at: '2020-01-01 00:00:00' })
    const users = [viewer, outsider, owner, editor]
    const lists = await f.memberships.listForUsers(users)
    assert.deepEqual([...lists.keys()], users)
    for (const userId of users)
      assert.deepEqual(lists.get(userId), await f.memberships.listForUser(userId))
    assert.deepEqual(
      lists.get(viewer)!.map((m) => [m.scopeId, m.role]),
      [
        [other, 'owner'],
        [scope, 'viewer'],
      ]
    )
    assert.deepEqual(lists.get(outsider), [])

    // Repeated IDs share an entry; another accepted spelling keeps its own.
    const spelled = await f.memberships.listForUsers([viewer, String(viewer), viewer])
    assert.deepEqual([...spelled.keys()], [viewer, String(viewer)])
    assert.lengthOf(spelled.get(viewer)!, 2)
    assert.deepEqual(spelled.get(String(viewer)), spelled.get(viewer))
  })

  test('listForUsers includes suspended memberships unless status is active', async ({
    assert,
  }) => {
    await f.memberships.setStatus({
      actor: actor(owner),
      scopeId: scope,
      userId: viewer,
      status: 'suspended',
    })
    // The editor is active in one scope and suspended in another.
    const other = await f.createScope()
    await f.memberships.createFirstMember({ scopeId: other, userId: owner })
    const inOther = { actor: actor(owner), scopeId: other, userId: editor }
    await f.memberships.add({ ...inOther, role: 'viewer' })
    await f.memberships.setStatus({ ...inOther, status: 'suspended' })
    const read = async (options?: { status?: 'active' | 'all' }) => {
      const lists = await f.memberships.listForUsers([viewer, editor, outsider], options)
      return [...lists.values()].map((list) => list.map((m) => [m.scopeId, m.status]))
    }
    const all = [
      [[scope, 'suspended']],
      [
        [scope, 'active'],
        [other, 'suspended'],
      ],
      [],
    ]
    assert.deepEqual(await read(), all)
    assert.deepEqual(await read({ status: 'all' }), all)
    assert.deepEqual(await read({ status: 'active' }), [[], [[scope, 'active']], []])
  })

  test('listForUsers refuses an invalid user ID or status', async ({ assert }) => {
    for (const userId of ['x', 0, -1, 1.5, null])
      assert.equal(
        await codeOf(f.memberships.listForUsers([viewer, userId as never])),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
    for (const status of ['suspended', 'deleted', null])
      assert.equal(
        await codeOf(f.memberships.listForUsers([], { status: status as never })),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
  })

  test('listForUsers runs one query per 1000 users and none for an empty list', async ({
    assert,
  }) => {
    const client = f.db.connection().getReadClient()
    const count = async (userIds: Array<number | string>) => {
      let queries = 0
      const capture = () => void queries++
      client.on('query', capture)
      try {
        return { lists: await f.memberships.listForUsers(userIds), queries }
      } finally {
        client.off('query', capture)
      }
    }
    const empty = await count([])
    assert.deepEqual([empty.lists.size, empty.queries], [0, 0])
    const page = await count([owner, admin, editor, viewer, outsider])
    assert.deepEqual([page.lists.size, page.queries], [5, 1])
    const absent = Array.from({ length: 1000 }, (_, index) => 1_000_000 + index)
    const full = await count([...absent.slice(1), viewer])
    assert.deepEqual([full.lists.size, full.queries], [1000, 1])
    const over = await count([owner, ...absent.slice(1), viewer])
    assert.deepEqual([over.lists.size, over.queries], [1001, 2])
    assert.lengthOf(over.lists.get(owner)!, 1)
    assert.lengthOf(over.lists.get(viewer)!, 1)
  })

  test('listForUsers reads uncommitted rows through the supplied transaction', async ({
    assert,
  }) => {
    await assert.rejects(
      () =>
        f.runner.transaction(f.db, async (trx) => {
          await f.memberships.add({
            actor: actor(owner),
            scopeId: scope,
            userId: outsider,
            role: 'editor',
            trx,
          })
          const lists = await f.memberships.listForUsers([outsider], { trx })
          assert.deepEqual(lists.get(outsider), await f.memberships.listForUser(outsider, trx))
          assert.lengthOf(lists.get(outsider)!, 1)
          throw new Error('rollback')
        }),
      /rollback/
    )
    const committed = await f.memberships.listForUsers([outsider])
    assert.deepEqual(committed.get(outsider), [])
  })

  test('listScopesForUser filters by status, role and permission in ascending String(key) order', async ({
    assert,
  }) => {
    const extraScopes: Array<number | string> = []
    for (let i = 0; i < 10; i++) extraScopes.push(await f.createScope())
    const scopeAdmin = extraScopes[9]
    const scopeSuspended = extraScopes[1]
    const scopeHistorical = extraScopes[2]

    // viewer already has active 'viewer' in `scope`.
    await f.memberships.createFirstMember({ scopeId: scopeAdmin, userId: owner })
    await f.memberships.add({
      actor: actor(owner),
      scopeId: scopeAdmin,
      userId: viewer,
      role: 'admin',
    })
    await f.memberships.createFirstMember({ scopeId: scopeSuspended, userId: owner })
    await f.memberships.add({
      actor: actor(owner),
      scopeId: scopeSuspended,
      userId: viewer,
      role: 'admin',
    })
    await f.memberships.setStatus({
      actor: actor(owner),
      scopeId: scopeSuspended,
      userId: viewer,
      status: 'suspended',
    })
    // Insert an active membership with a historical (unconfigured) role.
    await f.db.table(f.names.memberships).insert({
      scope_id: scopeHistorical,
      user_id: viewer,
      role: 'legacy',
      status: 'active',
      created_at: f.runner.sqlTimestamp(f.db),
      updated_at: f.runner.sqlTimestamp(f.db),
    })

    const sorted = (...keys: Array<number | string>) =>
      [...keys].sort((a, b) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0))

    // Defaults to active memberships in String(key) code-unit order (e.g. '11' before '2').
    assert.deepEqual(
      await f.memberships.listScopesForUser({ userId: viewer }),
      sorted(scope, scopeAdmin, scopeHistorical)
    )
    assert.deepEqual(
      await f.memberships.listScopesForUser({ userId: viewer, status: 'active' }),
      sorted(scope, scopeAdmin, scopeHistorical)
    )
    assert.deepEqual(
      await f.memberships.listScopesForUser({ userId: viewer, status: 'suspended' }),
      [scopeSuspended]
    )
    assert.deepEqual(
      await f.memberships.listScopesForUser({ userId: viewer, status: 'all' }),
      sorted(scope, scopeAdmin, scopeSuspended, scopeHistorical)
    )

    // Filter by role and status.
    assert.deepEqual(await f.memberships.listScopesForUser({ userId: viewer, role: 'admin' }), [
      scopeAdmin,
    ])
    assert.deepEqual(
      await f.memberships.listScopesForUser({ userId: viewer, status: 'all', role: 'admin' }),
      sorted(scopeAdmin, scopeSuspended)
    )

    // Filter by permission (historical unconfigured role never satisfies a permission).
    assert.deepEqual(
      await f.memberships.listScopesForUser({
        userId: viewer,
        permission: 'invitations:manage',
      }),
      [scopeAdmin]
    )
    assert.deepEqual(
      await f.memberships.listScopesForUser({
        userId: viewer,
        permission: 'members:list',
      }),
      [scopeAdmin]
    )
    assert.deepEqual(
      await f.memberships.listScopesForUser({
        userId: viewer,
        status: 'all',
        role: 'admin',
        permission: 'invitations:manage',
      }),
      sorted(scopeAdmin, scopeSuspended)
    )

    // Empty for outsider, contradictory role+permission, and respects caller-supplied trx.
    assert.deepEqual(await f.memberships.listScopesForUser({ userId: outsider }), [])
    assert.deepEqual(
      await f.memberships.listScopesForUser({
        userId: viewer,
        role: 'editor',
        permission: 'invitations:manage',
      }),
      []
    )
    const rollback = new Error('rollback')
    await assert.rejects(
      () =>
        f.runner.transaction(f.db, async (trx) => {
          await f.memberships.add({
            actor: actor(owner),
            scopeId: scopeAdmin,
            userId: outsider,
            role: 'editor',
            trx,
          })
          assert.deepEqual(await f.memberships.listScopesForUser({ userId: outsider, trx }), [
            scopeAdmin,
          ])
          throw rollback
        }),
      /rollback/
    )
    assert.deepEqual(await f.memberships.listScopesForUser({ userId: outsider }), [])

    // Input validation.
    assert.equal(
      await codeOf(f.memberships.listScopesForUser({ userId: 'x' })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await codeOf(f.memberships.listScopesForUser({ userId: viewer, status: 'deleted' as never })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await codeOf(f.memberships.listScopesForUser({ userId: viewer, status: null as never })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await codeOf(f.memberships.listScopesForUser({ userId: viewer, role: 'ghost' as never })),
      'E_ACCESS_CONTROL_UNKNOWN_ROLE'
    )
    assert.equal(
      await codeOf(f.memberships.listScopesForUser({ userId: viewer, role: 42 as never })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await codeOf(
        f.memberships.listScopesForUser({ userId: viewer, permission: 'unknown:perm' as never })
      ),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await codeOf(f.memberships.listScopesForUser({ userId: viewer, permission: 42 as never })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
  })

  test('listForScope: pages in created_at, id order and needs members:list', async ({ assert }) => {
    const page = await f.memberships.listForScope({ actor: actor(admin), scopeId: scope, limit: 3 })
    assert.deepEqual(
      page.items.map((m) => m.userId),
      [owner, admin, editor]
    )
    assert.deepEqual(Object.keys(page).sort(), ['items', 'nextCursor'])
    assert.isString(page.nextCursor)
    const rest = await f.memberships.listForScope({
      actor: actor(admin),
      scopeId: scope,
      limit: 3,
      cursor: page.nextCursor!,
    })
    assert.deepEqual(
      rest.items.map((m) => m.userId),
      [viewer]
    )
    assert.isNull(rest.nextCursor)
    await f.memberships.remove({ actor: actor(owner), scopeId: scope, userId: viewer })
    assert.deepEqual(
      await f.memberships.listForScope({
        actor: actor(admin),
        scopeId: scope,
        limit: 3,
        cursor: page.nextCursor!,
      }),
      { items: [], nextCursor: null }
    )
    assert.equal(
      await codeOf(f.memberships.listForScope({ actor: actor(editor), scopeId: scope })),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
    assert.equal(
      await codeOf(f.memberships.listForScope({ actor: actor(outsider), scopeId: scope })),
      'E_ACCESS_CONTROL_FORBIDDEN'
    )
    assert.equal(
      await codeOf(f.memberships.listForScope({ actor: actor(admin), scopeId: scope, limit: 0 })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await codeOf(f.memberships.listForScope({ actor: actor(admin), scopeId: scope, limit: 101 })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await codeOf(
        f.memberships.listForScope({ actor: actor(admin), scopeId: scope, cursor: 'nope' })
      ),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
  })

  test('listForScope: cursor paging across equal created_at', async ({ assert }) => {
    const at = (await f.memberships.find(scope, owner))!.createdAt
    await f.db
      .from(f.names.memberships)
      .where('scope_id', scope)
      .update({ created_at: f.runner.sqlTimestamp(f.db.connection(), at) })
    const seen: Array<number | string> = []
    let cursor: string | null = null
    for (let i = 0; i < 10; i++) {
      const page = await f.memberships.listForScope({
        actor: actor(admin),
        scopeId: scope,
        limit: 1,
        cursor: cursor ?? undefined,
      })
      seen.push(...page.items.map((m) => m.userId))
      cursor = page.nextCursor
      if (!cursor) break
    }
    assert.deepEqual(seen, [owner, admin, editor, viewer])
  })

  test('listForScope and listForUser order SQLite created_at by instant across text formats', async ({
    assert,
  }) => {
    // Lucid writes `yyyy-MM-dd HH:mm:ss`; Account Kit's sqlTimestamp writes ISO with `T`.
    const stored = new Map([
      [owner, '2026-11-05 09:00:00'],
      [admin, '2026-11-05T10:00:00.000Z'],
      [editor, '2026-11-05 15:00:00'],
      [viewer, '2026-11-05T15:00:00.000Z'],
    ])
    for (const [userId, createdAt] of stored)
      await f.db
        .from(f.names.memberships)
        .where({ scope_id: scope, user_id: userId })
        .update({ created_at: createdAt })
    const seen: Array<number | string> = []
    let cursor: string | null = null
    for (let i = 0; i < 10; i++) {
      const page = await f.memberships.listForScope({
        actor: actor(admin),
        scopeId: scope,
        limit: 1,
        cursor: cursor ?? undefined,
      })
      seen.push(...page.items.map((m) => m.userId))
      cursor = page.nextCursor
      if (!cursor) break
    }
    assert.deepEqual(seen, [owner, admin, editor, viewer])
    const other = await f.createScope()
    await f.memberships.createFirstMember({ scopeId: other, userId: editor })
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: other, user_id: editor })
      .update({ created_at: '2026-11-05T12:00:00.000Z' })
    const editorMemberships = await f.memberships.listForUser(editor)
    assert.deepEqual(
      editorMemberships.map((m) => m.scopeId),
      [other, scope]
    )
    const listed = await f.memberships.listForUsers([editor])
    assert.deepEqual(listed.get(editor), editorMemberships)
  }).tags(['@sqlite'])

  test('listForScope pages past a SQLite created_at with more than millisecond digits', async ({
    assert,
  }) => {
    // SQLite's strftime rounds this to .124; a cursor read back through Luxon would say .123.
    await f.db
      .from(f.names.memberships)
      .where({ scope_id: scope, user_id: owner })
      .update({ created_at: '2026-11-05T10:00:00.1236Z' })
    await f.db
      .from(f.names.memberships)
      .where('scope_id', scope)
      .whereNot('user_id', owner)
      .update({ created_at: '2026-11-05T11:00:00.000Z' })
    const seen: Array<number | string> = []
    let cursor: string | null = null
    for (let i = 0; i < 10; i++) {
      const page = await f.memberships.listForScope({
        actor: actor(admin),
        scopeId: scope,
        limit: 1,
        cursor: cursor ?? undefined,
      })
      seen.push(...page.items.map((m) => m.userId))
      cursor = page.nextCursor
      if (!cursor) break
    }
    assert.deepEqual(seen, [owner, admin, editor, viewer])
  }).tags(['@sqlite'])

  test('a caller-supplied trx is used and rolls back with the caller', async ({ assert }) => {
    await f.runner
      .transaction(f.db, async (trx) => {
        await f.memberships.add({
          actor: actor(admin),
          scopeId: scope,
          userId: outsider,
          role: 'viewer',
          trx,
        })
        assert.deepInclude(await f.memberships.find(scope, outsider, trx), { role: 'viewer' })
        throw new errors.E_ACCESS_CONTROL_CONFLICT()
      })
      .catch(() => {})
    assert.isNull(await f.memberships.find(scope, outsider))
    assert.lengthOf(f.changes, 1)
  })
})
