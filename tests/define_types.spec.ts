import { test } from '@japa/runner'
import { AccessControl, defineAccessControl, defineConfig } from '../index.ts'
import type { ListForUsersOptions } from '../index.ts'
import type { DoctorInput } from '../src/doctor_types.ts'
import type {
  AccessControlConfig,
  MembershipChange,
  PermissionMap,
  PermissionKeyOf,
  ResolvedAccessControlConfig,
  RoleInput,
  RoleNameOf,
  RoleOf,
  TransactionRunner,
} from '../src/types.ts'

test('infers permission keys, roles and membership types', ({ expectTypeOf }) => {
  const config = defineAccessControl({
    roles: ['viewer', 'editor', 'admin', 'owner'],
    ownerRole: 'owner',
    users: { table: 'users', keyType: 'integer' },
    scope: { table: 'teams', keyType: 'integer' },
    permissions: {
      project: { read: 'viewer', write: 'editor', archive: 'admin' },
      members: { list: 'admin', manage: 'admin' },
      invitations: { manage: 'admin' },
    },
  })

  const alias = defineConfig({
    roles: ['viewer', 'admin'],
    users: { table: 'users', keyType: 'integer' },
    scope: { table: 'teams', keyType: 'integer' },
    permissions: { members: { list: 'admin', manage: 'admin' }, invitations: { manage: 'admin' } },
  })
  type AliasRole = RoleOf<typeof alias>
  type AliasKey = PermissionKeyOf<typeof alias>
  expectTypeOf<AliasRole>().toEqualTypeOf<'viewer' | 'admin'>()
  expectTypeOf<AliasKey>().toEqualTypeOf<'members:list' | 'members:manage' | 'invitations:manage'>()
  type AliasSummary = NonNullable<ReturnType<typeof alias.buildClientMembership>>
  expectTypeOf<AliasSummary['permissions'][number]>().toEqualTypeOf<AliasKey>()
  expectTypeOf<AliasSummary['assignableRoles'][number]>().toEqualTypeOf<AliasRole>()

  type Role = RoleOf<typeof config>
  type Key = PermissionKeyOf<typeof config>
  expectTypeOf<Role>().toEqualTypeOf<'viewer' | 'editor' | 'admin' | 'owner'>()
  expectTypeOf<Key>().toEqualTypeOf<
    AliasKey | 'project:read' | 'project:write' | 'project:archive'
  >()

  type Cleanup = Extract<MembershipChange<Role>, { type: 'membership.removed' | 'membership.left' }>
  expectTypeOf<Cleanup['role']>().toBeString()
  type RoleChange = Extract<MembershipChange<Role>, { type: 'membership.role_changed' }>
  expectTypeOf<RoleChange['from']>().toEqualTypeOf<string>()
  expectTypeOf<RoleChange['to']>().toEqualTypeOf<Role>()
  expectTypeOf<
    Extract<MembershipChange<Role>, { type: 'membership.added' }>['role']
  >().toEqualTypeOf<Role>()
  expectTypeOf<NonNullable<ReturnType<typeof config.buildClientMembership>>['role']>().toBeString()

  const mutableInput = {
    roles: ['viewer', 'owner'] as [string, string],
    ownerRole: 'owner',
    users: { table: 'users', keyType: 'integer' as const },
    scope: { table: 'teams', keyType: 'integer' as const },
    membershipsTable: 'team_memberships',
    permissions: {
      members: { list: 'viewer', manage: 'viewer' },
      invitations: { manage: 'viewer' },
    },
    onMembershipChanged: async () => {},
  }
  const fromMutable = defineAccessControl(mutableInput)
  const resolved = fromMutable.config
  expectTypeOf<typeof resolved>().not.toBeAny()
  expectTypeOf(() => {
    mutableInput.roles[0] = 'viewer'
    mutableInput.ownerRole = 'viewer'
    mutableInput.users.table = 'people'
    mutableInput.scope.table = 'groups'
    mutableInput.membershipsTable = 'memberships'
    mutableInput.permissions.members.list = 'owner'
    mutableInput.onMembershipChanged = async () => {}
    // @ts-expect-error resolved roles are frozen even when input tuple is mutable
    resolved.roles[0] = 'viewer'
    // @ts-expect-error the instance role list is frozen even when input tuple is mutable
    fromMutable.roles[0] = 'viewer'
    // @ts-expect-error resolved roles cannot be replaced
    resolved.roles = ['viewer', 'owner']
    // @ts-expect-error resolved owner role cannot be replaced
    resolved.ownerRole = 'owner'
    // @ts-expect-error resolved users settings are frozen
    resolved.users.table = 'people'
    // @ts-expect-error resolved users settings cannot be replaced
    resolved.users = { table: 'people', keyType: 'integer' }
    // @ts-expect-error resolved scope settings are frozen
    resolved.scope.table = 'groups'
    // @ts-expect-error resolved scope settings cannot be replaced
    resolved.scope = { table: 'groups', keyType: 'integer' }
    // @ts-expect-error resolved memberships table cannot be replaced
    resolved.membershipsTable = 'memberships'
    // @ts-expect-error resolved permission entries are frozen
    resolved.permissions.members.list = 'owner'
    // @ts-expect-error resolved permissions cannot be replaced
    resolved.permissions = mutableInput.permissions
    // @ts-expect-error resolved membership hook cannot be replaced
    resolved.onMembershipChanged = async () => {}

    defineAccessControl({
      roles: ['viewer', 'owner'],
      // @ts-expect-error the owner role must be one of the roles
      ownerRole: 'ceo',
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      permissions: {
        members: { list: 'viewer', manage: 'viewer' },
        invitations: { manage: 'viewer' },
      },
    })

    defineAccessControl({
      roles: ['viewer', 'owner'],
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      permissions: {
        // @ts-expect-error a permission value must be a declared role
        members: { list: 'ceo', manage: 'viewer' },
        invitations: { manage: 'viewer' },
      },
    })

    defineAccessControl({
      roles: ['viewer', 'owner'],
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      // @ts-expect-error the reserved keys are required
      permissions: { members: { list: 'viewer' }, invitations: { manage: 'viewer' } },
    })

    // @ts-expect-error grant requires the application's transaction
    void config.memberships.grant({ scopeId: 1, userId: 2, role: 'editor' })
    // @ts-expect-error listForUsers lists active or all memberships
    void config.memberships.listForUsers([2], { status: 'suspended' })
    // @ts-expect-error listScopesForUser narrows role to configured roles
    void config.memberships.listScopesForUser({ userId: 2, role: 'ceo' })
    // @ts-expect-error listScopesForUser narrows permission to configured permission keys
    void config.memberships.listScopesForUser({ userId: 2, permission: 'project:unknown' })
    void config.memberships.listScopesForUser({
      userId: 2,
      role: 'admin',
      permission: 'project:write',
    })
  })
  expectTypeOf<ListForUsersOptions['status']>().toEqualTypeOf<'active' | 'all' | undefined>()
  type Active = NonNullable<Awaited<ReturnType<typeof config.memberships.findActive>>>
  expectTypeOf<Active['role']>().toEqualTypeOf<Role>()
  expectTypeOf<Active['status']>().toEqualTypeOf<'active'>()
})

test('a transaction runner without the deprecated source type-checks', ({ expectTypeOf }) => {
  expectTypeOf<Omit<TransactionRunner, 'source'>>().toExtend<TransactionRunner>()
})

test('infers roles and keys from a tiered map with explicit grants (#265)', ({ expectTypeOf }) => {
  const tiered = defineAccessControl({
    roles: { viewer: 0, auditor: 1, billing: 1, editor: 1, admin: 2, owner: 3 },
    ownerRole: 'owner',
    ownerDemotedTo: 'admin',
    users: { table: 'users', keyType: 'integer' },
    scope: { table: 'teams', keyType: 'integer' },
    permissions: {
      project: { read: 'viewer', write: { only: ['editor', 'admin', 'owner'] } },
      billing: { manage: { only: ['billing', 'owner'] } },
      members: { list: 'admin', manage: { only: ['admin', 'owner'] } },
      invitations: { manage: 'admin' },
    },
    async onMembershipChanged(change) {
      if (change.type === 'membership.added')
        expectTypeOf(change.role).toEqualTypeOf<
          'viewer' | 'auditor' | 'billing' | 'editor' | 'admin' | 'owner'
        >()
    },
  })
  type Role = RoleOf<typeof tiered>
  expectTypeOf<Role>().toEqualTypeOf<
    'viewer' | 'auditor' | 'billing' | 'editor' | 'admin' | 'owner'
  >()
  expectTypeOf<PermissionKeyOf<typeof tiered>>().toEqualTypeOf<
    | 'project:read'
    | 'project:write'
    | 'billing:manage'
    | 'members:list'
    | 'members:manage'
    | 'invitations:manage'
  >()
  expectTypeOf(tiered.roles).toEqualTypeOf<readonly [Role, ...Role[]]>()
  expectTypeOf(tiered.roleRanks).toEqualTypeOf<Readonly<Record<Role, number>>>()
  // `config.roles` keeps the shape it was given; the instance lists the roles.
  expectTypeOf(tiered.config.roles).toExtend<Readonly<Record<Role, number>>>()
  expectTypeOf<AccessControl['config']['roles']>().toEqualTypeOf<Readonly<RoleInput>>()
  expectTypeOf<ResolvedAccessControlConfig['roles']>().toEqualTypeOf<Readonly<RoleInput>>()
  expectTypeOf(tiered.ownerDemotedTo).toEqualTypeOf<Role | undefined>()
  expectTypeOf(tiered.assignableRoles('admin')).toEqualTypeOf<Role[]>()
  type Active = NonNullable<Awaited<ReturnType<typeof tiered.memberships.findActive>>>
  expectTypeOf<Active['role']>().toEqualTypeOf<Role>()
  expectTypeOf<keyof ReturnType<typeof tiered.abilities>>().toEqualTypeOf<
    PermissionKeyOf<typeof tiered>
  >()
  const tuple = defineAccessControl({
    roles: ['viewer', 'admin'],
    users: { table: 'users', keyType: 'integer' },
    scope: { table: 'teams', keyType: 'integer' },
    permissions: {
      members: { list: { only: ['viewer', 'admin'] }, manage: 'admin' },
      invitations: { manage: { only: ['admin'] } },
    },
  })
  expectTypeOf(tuple.roles).toEqualTypeOf<Readonly<readonly ['viewer', 'admin']>>()
  expectTypeOf(tuple.config.roles).toEqualTypeOf<Readonly<readonly ['viewer', 'admin']>>()
  expectTypeOf<RoleOf<typeof tuple>>().toEqualTypeOf<'viewer' | 'admin'>()

  const grantInput = {
    roles: ['viewer', 'owner'] as ['viewer', 'owner'],
    ownerRole: 'owner' as const,
    users: { table: 'users', keyType: 'integer' as const },
    scope: { table: 'teams', keyType: 'integer' as const },
    permissions: {
      members: {
        list: { only: ['viewer', 'owner'] as ['viewer', 'owner'] },
        manage: 'owner' as const,
      },
      invitations: { manage: 'owner' as const },
    },
  }
  const fromMutableGrant = defineAccessControl(grantInput).config

  // A wrapper generic over the configuration uses the same constraints as defineAccessControl.
  function wrap<const R extends RoleInput, const P extends PermissionMap<RoleNameOf<R>>>(
    input: AccessControlConfig<R, P>
  ) {
    return defineAccessControl(input)
  }
  expectTypeOf<RoleOf<ReturnType<typeof wrap<{ a: 0; b: 1 }, any>>>>().toEqualTypeOf<'a' | 'b'>()

  expectTypeOf(() => {
    grantInput.permissions.members.list.only.pop()
    // @ts-expect-error a resolved grant list is frozen even when the input list is mutable
    fromMutableGrant.permissions.members.list.only.pop()
    // @ts-expect-error resolved tiered roles are frozen
    tiered.roles[0] = 'viewer'
    // @ts-expect-error resolved rank map is frozen
    tiered.roleRanks.viewer = 3

    defineAccessControl({
      roles: { viewer: 0, owner: 1 },
      ownerRole: 'owner',
      // @ts-expect-error the demotion role must be one of the roles
      ownerDemotedTo: 'ceo',
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      permissions: {
        members: { list: 'viewer', manage: 'owner' },
        invitations: { manage: 'owner' },
      },
    })

    defineAccessControl({
      roles: { viewer: 0, owner: 1 },
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      permissions: {
        // @ts-expect-error an explicit grant lists declared roles only
        members: { list: { only: ['viewer', 'ceo'] }, manage: 'owner' },
        invitations: { manage: 'owner' },
      },
    })

    defineAccessControl({
      roles: { viewer: 0, owner: 1 },
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      permissions: {
        // @ts-expect-error an explicit grant is never empty
        members: { list: { only: [] }, manage: 'owner' },
        invitations: { manage: 'owner' },
      },
    })

    defineAccessControl({
      roles: { viewer: 0, owner: 1 },
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      permissions: {
        // @ts-expect-error a bare list is not a grant; write { only: [...] }
        members: { list: ['viewer', 'owner'], manage: 'owner' },
        invitations: { manage: 'owner' },
      },
    })

    defineAccessControl({
      // @ts-expect-error a rank is a number
      roles: { viewer: '0', owner: 1 },
      users: { table: 'users', keyType: 'integer' },
      scope: { table: 'teams', keyType: 'integer' },
      permissions: {
        members: { list: 'viewer', manage: 'owner' },
        invitations: { manage: 'owner' },
      },
    })
  })
})

test('a typed instance fits the bare AccessControl type', ({ expectTypeOf }) => {
  const shared = {
    users: { table: 'users', keyType: 'integer' },
    scope: { table: 'teams', keyType: 'integer' },
  } as const
  const tuple = defineAccessControl({
    ...shared,
    roles: ['viewer', 'admin'],
    permissions: { members: { list: 'viewer', manage: 'admin' }, invitations: { manage: 'admin' } },
    onMembershipChanged: async () => {},
  })
  const tiered = defineAccessControl({
    ...shared,
    roles: { viewer: 0, billing: 1, admin: 1 },
    permissions: {
      members: { list: { only: ['billing', 'admin'] }, manage: { only: ['admin'] } },
      invitations: { manage: { only: ['admin'] } },
    },
  })
  expectTypeOf(tuple).toExtend<AccessControl>()
  expectTypeOf(tiered).toExtend<AccessControl>()
  expectTypeOf(tiered).toExtend<DoctorInput['access']>()

  expectTypeOf(() => {
    new AccessControl({
      ...shared,
      roles: ['viewer', 'admin'],
      // @ts-expect-error the constructor checks grants against the roles too
      permissions: { members: { list: 'ceo', manage: 'admin' }, invitations: { manage: 'admin' } },
    })
  })
})
