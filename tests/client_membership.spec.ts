import { test } from '@japa/runner'
import { DateTime } from 'luxon'
import { defineAccessControl } from '../index.ts'
import type { Membership } from '../src/types.ts'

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

function membership(role: string, status: 'active' | 'suspended' = 'active'): Membership {
  const now = DateTime.utc()
  return { scopeId: 42, userId: 7, role, status, createdAt: now, updatedAt: now }
}

test.group('client membership summary (spec 10)', () => {
  test('null in, null out; suspended is null', ({ assert }) => {
    assert.isNull(config.buildClientMembership(null))
    assert.isNull(config.buildClientMembership(undefined))
    assert.isNull(config.buildClientMembership(membership('owner', 'suspended')))
  })

  test('an editor summary has a string scopeId, its keys and no assignable roles', ({ assert }) => {
    assert.deepEqual(config.buildClientMembership(membership('editor')), {
      scopeId: '42',
      role: 'editor',
      permissions: ['project:read', 'project:write'],
      assignableRoles: [],
    })
  })

  test('an admin summary lists assignable roles below the owner', ({ assert }) => {
    assert.deepEqual(config.buildClientMembership(membership('admin')), {
      scopeId: '42',
      role: 'admin',
      permissions: [
        'project:read',
        'project:write',
        'project:archive',
        'members:list',
        'members:manage',
        'invitations:manage',
      ],
      assignableRoles: ['viewer', 'editor', 'admin'],
    })
  })

  test('a historical role has no client membership summary', ({ assert }) => {
    assert.isNull(config.buildClientMembership({ ...membership('retired'), scopeId: 'abc' }))
  })
})

test.group('client membership summary: tiered roles (#265)', () => {
  const tiered = defineAccessControl({
    roles: { viewer: 0, billing: 1, editor: 1, admin: 2, owner: 3 },
    ownerRole: 'owner',
    ownerDemotedTo: 'admin',
    users: { table: 'users', keyType: 'integer' },
    scope: { table: 'teams', keyType: 'integer' },
    permissions: {
      project: { read: 'viewer', write: { only: ['editor', 'admin', 'owner'] } },
      billing: { manage: { only: ['billing', 'owner'] } },
      members: { list: 'admin', manage: { only: ['billing', 'admin', 'owner'] } },
      invitations: { manage: 'admin' },
    },
  })

  test('a peer lists its own keys and assigns every role up to its tier', ({ assert }) => {
    assert.deepEqual(tiered.buildClientMembership(membership('billing')), {
      scopeId: '42',
      role: 'billing',
      permissions: ['project:read', 'billing:manage', 'members:manage'],
      assignableRoles: ['viewer', 'billing', 'editor'],
    })
    assert.deepEqual(tiered.buildClientMembership(membership('editor')), {
      scopeId: '42',
      role: 'editor',
      permissions: ['project:read', 'project:write'],
      assignableRoles: [],
    })
    assert.isNull(tiered.buildClientMembership(membership('auditor')))
  })
})
