import { InvalidArgumentsException } from '@adonisjs/core/exceptions'
import { test } from '@japa/runner'
import { defineAccessControl } from '../index.ts'

const base = {
  roles: ['viewer', 'editor', 'admin', 'owner'],
  ownerRole: 'owner',
  users: { table: 'users', keyType: 'integer' },
  scope: { table: 'teams', keyType: 'integer' },
  permissions: {
    project: { read: 'viewer', write: 'editor', archive: 'admin' },
    members: { list: 'admin', manage: 'admin' },
    invitations: { manage: 'admin' },
  },
} as const

/** Builds a config from the valid base with one override; the override is typed loosely on purpose. */
function invalid(overrides: Record<string, unknown>) {
  return () => defineAccessControl({ ...base, ...overrides } as any)
}

function assertInvalidConfig(assert: any, build: () => unknown, detail: RegExp) {
  try {
    build()
  } catch (error) {
    assert.instanceOf(error, InvalidArgumentsException)
    assert.equal((error as InvalidArgumentsException).code, 'E_INVALID_ARGUMENTS_EXCEPTION')
    assert.equal((error as InvalidArgumentsException).status, 500)
    assert.match((error as Error).message, detail)
    return
  }
  assert.fail('expected E_INVALID_ARGUMENTS_EXCEPTION')
}

test.group('defineAccessControl: boot validation (spec 2.3)', () => {
  test('returns a frozen instance for a valid config', ({ assert }) => {
    const ac = defineAccessControl(base)
    assert.isTrue(Object.isFrozen(ac))
    assert.isTrue(Object.isFrozen(ac.config))
    assert.isTrue(Object.isFrozen(ac.config.permissions))
    assert.deepEqual([...ac.roles], ['viewer', 'editor', 'admin', 'owner'])
    assert.equal(ac.ownerRole, 'owner')
    assert.equal(ac.config.membershipsTable, 'memberships')
    assert.deepEqual(
      [...ac.permissionKeys],
      [
        'project:read',
        'project:write',
        'project:archive',
        'members:list',
        'members:manage',
        'invitations:manage',
      ]
    )
  })

  test('freezes copies: the caller keeps writable objects and the instance keeps the validated values', ({
    assert,
  }) => {
    type Role = 'viewer' | 'editor' | 'admin' | 'owner'
    const roles = ['viewer', 'editor', 'admin', 'owner'] as const
    const permissions: {
      project: { read: Role; write: Role; archive: Role }
      members: { list: Role; manage: Role }
      invitations: { manage: Role }
    } = {
      project: { read: 'viewer', write: 'editor', archive: 'admin' },
      members: { list: 'admin', manage: 'admin' },
      invitations: { manage: 'admin' },
    }
    const config = { ...base, roles, permissions }
    const ac = defineAccessControl(config)
    permissions.project.read = 'admin'
    assert.isFalse(Object.isFrozen(permissions.project))
    assert.isFalse(Object.isFrozen(roles))
    assert.isTrue(ac.can('viewer', 'project:read'))
    assert.equal(ac.config.permissions.project.read, 'viewer')
  })

  test('2.3.1 rejects empty roles', ({ assert }) => {
    assertInvalidConfig(assert, invalid({ roles: [] }), /roles/)
  })

  test('2.3.1 rejects duplicate roles', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({ roles: ['viewer', 'editor', 'viewer', 'owner'] }),
      /roles: duplicate role "viewer"/
    )
  })

  test('2.3.1 rejects a role name that fails the pattern or is too long', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({ roles: ['Viewer', 'owner'] }),
      /roles: role name "Viewer"/
    )
    assertInvalidConfig(assert, invalid({ roles: ['view er', 'owner'] }), /role name "view er"/)
    assertInvalidConfig(assert, invalid({ roles: ['1st', 'owner'] }), /role name "1st"/)
    assertInvalidConfig(
      assert,
      invalid({ roles: ['a'.repeat(33), 'owner'] }),
      /role name "a{33}".*32 characters/
    )
    defineAccessControl({
      ...base,
      roles: ['view-er_2', 'owner'],
      permissions: {
        members: { list: 'view-er_2', manage: 'view-er_2' },
        invitations: { manage: 'view-er_2' },
      },
    } as any)
  })

  test('2.3.2 rejects a permission value outside roles', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({ permissions: { ...base.permissions, project: { read: 'guest' } } }),
      /project:read.*"guest"/
    )
  })

  test('2.3.3 rejects a resource or operation name that fails the pattern', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({ permissions: { ...base.permissions, 'my-project': { read: 'viewer' } } }),
      /resource name "my-project"/
    )
    assertInvalidConfig(
      assert,
      invalid({ permissions: { ...base.permissions, project: { 'read:all': 'viewer' } } }),
      /operation name "read:all"/
    )
    assertInvalidConfig(
      assert,
      invalid({ permissions: { ...base.permissions, Project: { read: 'viewer' } } }),
      /resource name "Project"/
    )
    defineAccessControl({
      ...base,
      permissions: { ...base.permissions, projectV2: { readAll9: 'viewer' } },
    } as any)
  })

  test('2.3.4 rejects a missing reserved key', ({ assert }) => {
    for (const [resource, action] of [
      ['members', 'list'],
      ['members', 'manage'],
      ['invitations', 'manage'],
    ] as const) {
      const permissions = structuredClone(base.permissions) as Record<
        string,
        Record<string, string>
      >
      delete permissions[resource][action]
      assertInvalidConfig(
        assert,
        invalid({ permissions }),
        new RegExp(`reserved key ${resource}:${action}`)
      )
    }
    const permissions = structuredClone(base.permissions) as Record<string, unknown>
    delete permissions.invitations
    assertInvalidConfig(assert, invalid({ permissions }), /reserved key invitations:manage/)
  })

  test('2.3.5 rejects an owner role that is not last or a single-role tuple', ({ assert }) => {
    assertInvalidConfig(assert, invalid({ ownerRole: 'admin' }), /ownerRole "admin".*last/)
    assertInvalidConfig(assert, invalid({ ownerRole: 'ceo' }), /ownerRole "ceo"/)
    assertInvalidConfig(
      assert,
      invalid({
        roles: ['owner'],
        permissions: {
          members: { list: 'owner', manage: 'owner' },
          invitations: { manage: 'owner' },
        },
      }),
      /ownerRole.*at least two roles/
    )
  })

  test('2.3.6 rejects table names that are not plain SQL identifiers', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({ users: { table: 'app.users', keyType: 'integer' } }),
      /users\.table "app\.users"/
    )
    assertInvalidConfig(
      assert,
      invalid({ scope: { table: 'teams;', keyType: 'integer' } }),
      /scope\.table "teams;"/
    )
    assertInvalidConfig(assert, invalid({ membershipsTable: '1members' }), /membershipsTable/)
    assertInvalidConfig(assert, invalid({ membershipsTable: '' }), /membershipsTable/)
  })

  test('2.3.6 rejects a key type outside integer, string and uuid', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({ users: { table: 'users', keyType: 'bigint' } }),
      /users\.keyType "bigint"/
    )
    assertInvalidConfig(
      assert,
      invalid({ scope: { table: 'teams', keyType: 'number' } }),
      /scope\.keyType "number"/
    )
  })

  test('accepts a config without an owner role and with a custom memberships table', ({
    assert,
  }) => {
    const ac = defineAccessControl({
      roles: ['member', 'manager'],
      users: { table: 'users', keyType: 'uuid' },
      scope: { table: 'workspaces', keyType: 'string' },
      membershipsTable: 'workspace_members',
      permissions: {
        members: { list: 'member', manage: 'manager' },
        invitations: { manage: 'manager' },
      },
    })
    assert.isUndefined(ac.ownerRole)
    assert.equal(ac.config.membershipsTable, 'workspace_members')
  })
})

const tiered = {
  ...base,
  roles: { viewer: 0, auditor: 1, billing: 1, editor: 1, admin: 2, owner: 3 },
  ownerDemotedTo: 'admin',
  permissions: {
    project: { read: 'viewer', write: ['editor', 'admin', 'owner'] },
    billing: { manage: ['billing', 'owner'] },
    members: { list: 'admin', manage: 'admin' },
    invitations: { manage: 'admin' },
  },
} as const

/** Grants valid for any roles that include `owner`, so the owner checks are the ones that fail. */
const ownerGrants = {
  members: { list: ['owner'], manage: ['owner'] },
  invitations: { manage: ['owner'] },
} as const

test.group('defineAccessControl: tiered roles and explicit grants (#265)', () => {
  test('a tuple keeps index ranks and demotes the owner to the role below it', ({ assert }) => {
    const ac = defineAccessControl(base)
    assert.deepEqual({ ...ac.roleRanks }, { viewer: 0, editor: 1, admin: 2, owner: 3 })
    assert.isTrue(Object.isFrozen(ac.roleRanks))
    assert.strictEqual(ac.roleRanks, ac.config.roleRanks)
    assert.equal(ac.ownerDemotedTo, 'admin')
    assert.equal(ac.config.ownerDemotedTo, 'admin')
    assert.isUndefined(defineAccessControl({ ...base, ownerRole: undefined }).ownerDemotedTo)
  })

  test('a map lists roles by tier, in declaration order within a tier', ({ assert }) => {
    const ac = defineAccessControl({
      ...tiered,
      roles: { owner: 30, billing: 10, viewer: 0, editor: 10, admin: 20 },
      permissions: { ...tiered.permissions, project: { read: 'viewer', write: ['editor'] } },
    })
    assert.deepEqual([...ac.roles], ['viewer', 'billing', 'editor', 'admin', 'owner'])
    assert.isTrue(Object.isFrozen(ac.roles))
    assert.deepEqual(
      { ...ac.roleRanks },
      { viewer: 0, billing: 10, editor: 10, admin: 20, owner: 30 }
    )
    assert.strictEqual(ac.config.roles, ac.roles)
    assert.equal(ac.ownerDemotedTo, 'admin')
    assert.equal(ac.rank('editor'), 10)
  })

  test('the rank map has no inherited keys, so an unknown stored role has no rank', ({
    assert,
  }) => {
    const ac = defineAccessControl(tiered)
    for (const role of ['constructor', 'toString', '__proto__', 'hasOwnProperty'])
      assert.isUndefined((ac.roleRanks as Record<string, unknown>)[role], role)
  })

  test('rebuilding from a spread of the config keeps the tiers', ({ assert }) => {
    const original = defineAccessControl(tiered)
    for (const rebuilt of [
      defineAccessControl({ ...original.config, membershipsTable: 'team_members' }),
      defineAccessControl({ ...original.config, roles: original.roleRanks }),
    ]) {
      assert.deepEqual({ ...rebuilt.roleRanks }, { ...original.roleRanks })
      assert.deepEqual([...rebuilt.roles], [...original.roles])
      assert.equal(rebuilt.rank('billing'), rebuilt.rank('editor'))
      assert.equal(rebuilt.ownerDemotedTo, 'admin')
    }
  })

  test('a roles list that differs from the spread ranks replaces them', ({ assert }) => {
    const original = defineAccessControl(tiered)
    const roles = ['viewer', 'auditor', 'editor', 'billing', 'admin', 'owner'] as const
    const reordered = defineAccessControl({ ...original.config, roles })
    assert.deepEqual([...reordered.roles], [...roles])
    assert.equal(reordered.rank('billing'), 3)
    // Same roles in rank order, but the ranks put them in another order: the list wins.
    const listed = [...original.roles]
    const ranks = Object.fromEntries(listed.map((role, index) => [role, listed.length - index]))
    const input = { ...original.config, roleRanks: ranks }
    const inverted = defineAccessControl(input)
    assert.deepEqual([...inverted.roles], listed)
    assert.equal(inverted.rank('billing'), listed.indexOf('billing'))
    // A roleRanks key that no instance produced is not read, valid or not.
    for (const stray of [
      { viewer: 0, auditor: 0, billing: 0, editor: 0, admin: 0, owner: 1 },
      {},
    ]) {
      const strayInput = { ...tiered, roles: original.roles, roleRanks: stray }
      const ac = defineAccessControl(strayInput)
      assert.deepEqual([...ac.roles], listed)
      assert.equal(ac.rank('editor'), listed.indexOf('editor'))
    }
    const extended = defineAccessControl({
      ...original.config,
      ownerRole: undefined,
      ownerDemotedTo: undefined,
      onMembershipChanged: undefined,
      roles: [...original.roles, 'ceo'],
    })
    assert.deepEqual([...extended.roles], [...listed, 'ceo'])
    assert.equal(extended.rank('ceo'), listed.length)
  })

  test('rejects roles that are neither a tuple nor a plain map of ranks', ({ assert }) => {
    for (const roles of [
      'viewer',
      3,
      null,
      undefined,
      {},
      new Map([['viewer', 0]]),
      Object.assign(new Date(), { viewer: 0, owner: 1 }),
    ])
      assertInvalidConfig(assert, invalid({ roles }), /roles must list at least one role/)
    const bare: Record<string, number> = Object.assign(Object.create(null), {
      viewer: 0,
      editor: 1,
      admin: 2,
      owner: 3,
    })
    assert.deepEqual(
      [...defineAccessControl({ ...base, roles: bare }).roles],
      ['viewer', 'editor', 'admin', 'owner']
    )
  })

  test('names a BigInt or cyclic value in the boot error instead of failing to print it', ({
    assert,
  }) => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const grant = (write: unknown) =>
      invalid({ ...tiered, permissions: { ...tiered.permissions, project: { write } } })
    assertInvalidConfig(assert, grant(['admin', 1n]), /project:write names 1, not a role/)
    assertInvalidConfig(
      assert,
      grant(['admin', cyclic]),
      /project:write names \[object Object\], not a role/
    )
    assertInvalidConfig(assert, invalid({ roles: [1n, 'owner'] }), /role name 1 must match/)
    assertInvalidConfig(
      assert,
      invalid({ ...tiered, ownerDemotedTo: 2n }),
      /ownerDemotedTo 2 must be a role other than ownerRole/
    )
  })

  test('rejects a map role name that fails the pattern', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({ roles: { Viewer: 0, owner: 1 } }),
      /role name "Viewer" must match/
    )
    assertInvalidConfig(
      assert,
      invalid({ roles: { ['a'.repeat(33)]: 0, owner: 1 } }),
      /role name "a{33}".*32 characters/
    )
  })

  test('rejects a rank that is not a non-negative safe integer', ({ assert }) => {
    for (const [rank, shown] of [
      [-1, '-1'],
      [1.5, '1\\.5'],
      ['1', '"1"'],
      [Number.NaN, 'NaN'],
      [Number.POSITIVE_INFINITY, 'Infinity'],
      [2 ** 53, '9007199254740992'],
      [null, 'null'],
      [1n, '1'],
    ] as const)
      assertInvalidConfig(
        assert,
        invalid({ roles: { viewer: rank, owner: 1 } }),
        new RegExp(`roles\\.viewer has rank ${shown}; a rank must be a non-negative integer`)
      )
  })

  test('rejects a sparse role tuple', ({ assert }) => {
    // eslint-disable-next-line no-sparse-arrays
    assertInvalidConfig(assert, invalid({ roles: ['viewer', , 'owner'] }), /role name undefined/)
  })

  test('rejects an explicit grant that is empty, unknown, repeated or not a list', ({ assert }) => {
    const grant = (write: unknown) =>
      invalid({ ...tiered, permissions: { ...tiered.permissions, project: { write } } })
    assertInvalidConfig(assert, grant([]), /project:write must name a role or list at least one/)
    assertInvalidConfig(assert, grant({ 0: 'admin' }), /project:write must name a role or list/)
    assertInvalidConfig(assert, grant(3), /project:write must name a role or list/)
    assertInvalidConfig(assert, grant(['admin', 'ceo']), /project:write names "ceo", not a role/)
    assertInvalidConfig(assert, grant(['admin', 7]), /project:write names 7, not a role/)
    assertInvalidConfig(assert, grant(['admin', 'owner', 'admin']), /lists "admin" twice/)
  })

  test('rejects a role name grant on a tier shared by peers', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({ ...tiered, permissions: { ...tiered.permissions, project: { write: 'editor' } } }),
      /project:write names "editor", which shares its rank with "auditor", "billing"; list the roles/
    )
    assertInvalidConfig(
      assert,
      invalid({
        ...tiered,
        permissions: { ...tiered.permissions, members: { list: 'billing', manage: 'admin' } },
      }),
      /members:list names "billing", which shares its rank with "auditor", "editor"/
    )
  })

  test('rejects an owner role that shares the highest tier or is not on it', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({
        ...tiered,
        roles: { viewer: 0, admin: 2, owner: 3, founder: 3 },
        permissions: ownerGrants,
      }),
      /ownerRole "owner" must be the last role and the only role on the highest rank/
    )
    assertInvalidConfig(
      assert,
      invalid({
        ...tiered,
        roles: { viewer: 0, admin: 2, founder: 3, owner: 3 },
        permissions: ownerGrants,
      }),
      /ownerRole "owner" must be the last role and the only role on the highest rank/
    )
    assertInvalidConfig(
      assert,
      invalid({ ...tiered, roles: { viewer: 0, owner: 2, admin: 3 }, permissions: ownerGrants }),
      /ownerRole "owner" must be the last role/
    )
    assertInvalidConfig(
      assert,
      invalid({
        ...tiered,
        roles: { owner: 0 },
        ownerDemotedTo: undefined,
        permissions: ownerGrants,
      }),
      /ownerRole needs at least two roles/
    )
  })

  test('requires ownerDemotedTo when peers share the tier below the owner', ({ assert }) => {
    assertInvalidConfig(
      assert,
      invalid({
        ...tiered,
        roles: { viewer: 0, admin: 2, auditor: 2, owner: 3 },
        ownerDemotedTo: undefined,
        permissions: ownerGrants,
      }),
      /ownerDemotedTo is required: "admin", "auditor" share the highest rank below ownerRole/
    )
    const defaulted = defineAccessControl({
      ...tiered,
      roles: { viewer: 0, auditor: 1, billing: 1, editor: 1, admin: 2, owner: 3 },
      ownerDemotedTo: undefined,
    })
    assert.equal(defaulted.ownerDemotedTo, 'admin')
    const chosen = defineAccessControl({
      ...tiered,
      roles: { viewer: 0, admin: 2, auditor: 2, owner: 3 },
      ownerDemotedTo: 'auditor',
      permissions: {
        project: { read: 'viewer' },
        members: { list: ['admin', 'owner'], manage: ['admin', 'owner'] },
        invitations: { manage: ['admin', 'owner'] },
      },
    })
    assert.equal(chosen.ownerDemotedTo, 'auditor')
    assert.equal(
      defineAccessControl({ ...base, ownerDemotedTo: 'viewer' }).ownerDemotedTo,
      'viewer'
    )
  })

  test('rejects an ownerDemotedTo that is unknown, the owner, or without an owner role', ({
    assert,
  }) => {
    for (const ownerDemotedTo of ['ceo', 'owner', 7])
      assertInvalidConfig(
        assert,
        invalid({ ...tiered, ownerDemotedTo }),
        new RegExp(
          `ownerDemotedTo ${JSON.stringify(ownerDemotedTo)} must be a role other than ownerRole`
        )
      )
    assertInvalidConfig(
      assert,
      invalid({ ...tiered, ownerRole: undefined }),
      /ownerDemotedTo needs ownerRole/
    )
  })

  test('freezes copies of explicit grants and the roles map, leaving the caller writable', ({
    assert,
  }) => {
    const roles: Record<string, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 }
    const write: string[] = ['editor', 'owner']
    const config = {
      ...base,
      roles,
      permissions: { ...base.permissions, project: { read: 'viewer', write } },
    }
    const ac = defineAccessControl(config as any)
    write.push('viewer')
    roles.viewer = 2
    assert.isFalse(Object.isFrozen(write))
    assert.isFalse(Object.isFrozen(roles))
    assert.isTrue(Object.isFrozen((ac.config.permissions as any).project.write))
    assert.deepEqual((ac.config.permissions as any).project.write, ['editor', 'owner'])
    assert.isFalse(ac.can('viewer', 'project:write'))
    assert.equal(ac.rank('viewer'), 0)
    assert.equal(ac.config.roleRanks.viewer, 0)
  })

  test('rejects an owner role that does not hold every reserved key', ({ assert }) => {
    for (const [resource, action] of [
      ['members', 'list'],
      ['members', 'manage'],
      ['invitations', 'manage'],
    ] as const) {
      const permissions = structuredClone(ownerGrants) as Record<string, Record<string, unknown>>
      permissions[resource][action] = ['viewer']
      assertInvalidConfig(
        assert,
        invalid({ ...tiered, roles: { viewer: 0, admin: 1, owner: 2 }, permissions }),
        new RegExp(`ownerRole "owner" must hold the reserved key ${resource}:${action}`)
      )
    }
    defineAccessControl({
      ...base,
      permissions: { ...base.permissions, project: { read: ['viewer'] } },
    })
  })
})
