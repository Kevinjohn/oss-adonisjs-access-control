import { defineConfig } from '@kevinjohn/adonisjs-access-control'

/**
 * Roles by tier, lowest first; `editor` and `billing` are peers and the owner is alone at the top.
 * A role name grants that role and every higher tier; `{ only: [...] }` grants exactly those roles.
 */
export default defineConfig({
  roles: { viewer: 0, editor: 1, billing: 1, admin: 2, owner: 3 },
  ownerRole: 'owner',
  users: { table: 'users', keyType: 'integer' },
  scope: { table: 'teams', keyType: 'integer' },
  membershipsTable: 'memberships',
  permissions: {
    project: { read: 'viewer', write: { only: ['editor', 'admin', 'owner'] }, archive: 'admin' },
    billing: { manage: { only: ['billing', 'owner'] } },
    members: { list: 'admin', manage: 'admin' },
    invitations: { manage: 'admin' },
  },
})
