import type { Assert } from '@japa/assert'
import { test } from '@japa/runner'
import { AccountKit, defineConfig } from '@kevinjohn/adonisjs-account-kit'
import type { AccountUser, UsersAdapter } from '@kevinjohn/adonisjs-account-kit'
import { DateTime } from 'luxon'
import { defineAccessControl } from '../index.ts'
import { accessControlKitCallbacks } from '../src/account_kit/main.ts'
import { createKitRunner } from '../src/kit_transaction.ts'
import type { Trx } from '../src/types.ts'
import { bootTestApp } from './helpers/app.ts'
import { codeOf, membershipFixture } from './helpers/fixture.ts'

function tokenOf(url: string): string {
  return decodeURIComponent(new URL(url).pathname.split('/').at(-1)!)
}

/**
 * An application whose real Account Kit accepts scoped invitations through Access Control's
 * callbacks, with string scope keys and one owner in each of `scopes`.
 */
async function bootKitApp(assert: Assert, scopes: string[]) {
  const transactionalEvents: string[] = []
  const booted = await bootTestApp({
    keyTypes: { users: 'integer', scope: 'string' },
    caseInsensitiveKeys: true,
    async onMembershipChanged(change, trx) {
      if (change.type === 'membership.invitation_accepted') {
        await trx.table('invitation_event_probe').insert({ scope_id: String(change.scopeId) })
        transactionalEvents.push(String(change.scopeId))
      }
    },
  })
  async function close() {
    await booted.db.connection().schema.dropTableIfExists('account_invitations')
    await booted.db.connection().schema.dropTableIfExists('invitation_event_probe')
    await booted.close()
  }
  try {
    const db = booted.db
    await db.connection().schema.createTable('invitation_event_probe', (table) => {
      table.increments('id')
      table.string('scope_id').notNullable()
    })
    await db.connection().schema.alterTable(booted.names.users, (table) => {
      table.string('email', 254).nullable().unique()
      table.string('password').nullable()
      table.timestamp('email_verified_at').nullable()
    })
    await db.connection().schema.createTable('account_invitations', (table) => {
      table.increments('id')
      table.string('email', 254).notNullable()
      table.string('scope', 254).notNullable()
      table.string('role', 64).notNullable()
      table.integer('inviter_id').nullable()
      table.string('token_hash', 64).notNullable().unique()
      table.timestamp('expires_at', { useTz: true, precision: 3 }).notNullable()
      table.timestamp('created_at', { useTz: true, precision: 3 }).notNullable()
      table.timestamp('updated_at', { useTz: true, precision: 3 }).notNullable()
      table.unique(['email', 'scope'])
    })
    const configured = await booted.app.container.make('access_control.manager')
    const runner = createKitRunner(db)
    const locks: string[] = []
    const hooks: { beforeScopeLock?: (trx: Trx, scope: string) => Promise<void> } = {}
    const access = defineAccessControl(configured.config).attach(db, {
      ...runner,
      async lockRow(trx, table, id) {
        if (table === booted.names.scope) {
          locks.push(String(id))
          await hooks.beforeScopeLock?.(trx, String(id))
        }
        return runner.lockRow(trx, table, id)
      },
    })
    booted.app.container.bindValue('access_control.manager', access)
    for (const scope of scopes)
      await db.table(booted.names.scope).insert({ id: scope, name: scope })
    const [owner] = await db
      .table(booted.names.users)
      .returning('id')
      .insert({ name: 'owner', email: 'owner@example.test' })
    const ownerId = Number(typeof owner === 'object' ? owner.id : owner)
    for (const scope of scopes)
      await access.memberships.createFirstMember({ scopeId: scope, userId: ownerId })
    locks.length = 0
    transactionalEvents.length = 0
    const toUser = (row: {
      id: number
      email: string
      password: string | null
      email_verified_at: unknown
    }): AccountUser => ({
      id: row.id,
      email: row.email,
      unverifiedEmail: null,
      hasPassword: row.password !== null,
      emailVerifiedAt: row.email_verified_at
        ? DateTime.fromJSDate(new Date(String(row.email_verified_at)))
        : null,
    })
    const users: UsersAdapter = {
      async findByEmail(email, trx) {
        const row = await (trx ?? db).from(booted.names.users).where('email', email).first()
        return row ? toUser(row) : null
      },
      async findById(id, trx) {
        const row = await (trx ?? db).from(booted.names.users).where('id', id).first()
        return row ? toUser(row) : null
      },
      async create(attrs, trx) {
        const [inserted] = await trx
          .table(booted.names.users)
          .returning('id')
          .insert({
            name: attrs.email,
            email: attrs.email,
            password: attrs.passwordHash ?? attrs.password,
          })
        const id = Number(typeof inserted === 'object' ? inserted.id : inserted)
        return (await users.findById(id, trx))!
      },
      async markEmailVerified(id, at, trx) {
        await trx
          .from(booted.names.users)
          .where('id', id)
          .update({ email_verified_at: at.toJSDate() })
      },
      async setPassword(id, password, trx) {
        await trx.from(booted.names.users).where('id', id).update({ password })
      },
      async setEmail(id, email, trx) {
        await trx.from(booted.names.users).where('id', id).update({ email })
      },
      async setUnverifiedEmail() {},
      async verifyPassword() {
        return false
      },
    }
    const callbacks = accessControlKitCallbacks()
    const sequence: string[] = []
    const config = defineConfig({
      users,
      usersTable: booted.names.users,
      enabled: ['invitations'],
      limiterSecret: 'test-secret-that-is-at-least-thirty-two-bytes',
      registration: { availability: 'closed' },
      authorize: callbacks.authorize,
      urls: { invitation: (token) => `https://example.test/invite/${token}` },
      notify: { invitationProvision: async () => {} },
      async onInvitationAccepted(user, invitation, trx) {
        sequence.push(invitation.scope!)
        await callbacks.onInvitationAccepted(user, invitation, trx)
      },
    })
    const kit = new AccountKit({
      config: await config.resolver(booted.app),
      db,
      limiter: {} as never,
    })
    async function invite(email: string, scope: string) {
      const result = await kit.operator.invite({ email, scope, role: 'editor', deliver: 'print' })
      assert.isUndefined(result.fault)
      return tokenOf(result.url!)
    }
    return {
      db,
      names: booted.names,
      access,
      runner,
      kit,
      users,
      ownerId,
      locks,
      hooks,
      sequence,
      transactionalEvents,
      invite,
      close,
    }
  } catch (error) {
    await close()
    throw error
  }
}

test('Kit accepts canonical batches in stored scope order', async ({ assert }) => {
  const { db, access, kit, locks, sequence, invite, close } = await bootKitApp(assert, ['B', 'a'])
  try {
    const exactEmail = 'batch-exact@example.test'
    const exactA = await invite(exactEmail, 'a')
    await invite(exactEmail, 'B')
    const accepted = await kit.invitations.accept({ token: exactA, password: 'strong-password' })
    assert.deepEqual(sequence, ['B', 'a'])
    assert.deepEqual(locks, ['B', 'a'])
    const acceptedMemberships = await access.memberships.listForUser(accepted.id)
    assert.deepEqual(
      acceptedMemberships.map((m) => m.scopeId),
      ['B', 'a']
    )
    assert.lengthOf(await db.from('account_invitations').where('email', exactEmail), 0)
  } finally {
    await close()
  }
})

test('Kit rolls back a batch when a later scope is an alias of a stored key', async ({
  assert,
}) => {
  const { db, kit, users, locks, sequence, transactionalEvents, invite, close } = await bootKitApp(
    assert,
    ['B', 'a']
  )
  try {
    const aliasEmail = 'batch-alias@example.test'
    const aliasFirst = await invite(aliasEmail, 'a')
    await invite(aliasEmail, 'b')
    assert.equal(
      await codeOf(kit.invitations.accept({ token: aliasFirst, password: 'strong-password' })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.deepEqual(sequence, ['a', 'b'])
    assert.deepEqual(locks, ['a'])
    assert.lengthOf(await db.from('account_invitations').where('email', aliasEmail), 2)
    assert.isNull(await users.findByEmail(aliasEmail))
    assert.lengthOf(await db.from('invitation_event_probe').where('scope_id', 'a'), 0)
    assert.deepEqual(transactionalEvents, ['a'])

    sequence.length = 0
    locks.length = 0
    const earlyEmail = 'batch-early@example.test'
    const early = await invite(earlyEmail, 'A')
    await invite(earlyEmail, 'B')
    assert.equal(
      await codeOf(kit.invitations.accept({ token: early, password: 'strong-password' })),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.deepEqual(sequence, ['A'])
    assert.deepEqual(locks, [])
    assert.lengthOf(await db.from('account_invitations').where('email', earlyEmail), 2)
    assert.isNull(await users.findByEmail(earlyEmail))
  } finally {
    await close()
  }
}).tags(['@not-pg'])

test('removeAllForScope deletes the scope invitations, so a reused key admits no old invitee', async ({
  assert,
}) => {
  const { db, names, access, runner, kit, users, ownerId, hooks, invite, close } = await bootKitApp(
    assert,
    ['nine', 'seven']
  )
  try {
    const reused = 'reused-invitee@example.test'
    const other = 'other-invitee@example.test'
    const reusedSeven = await invite(reused, 'seven')
    const reusedNine = await invite(reused, 'nine')
    await invite(other, 'seven')
    const otherNine = await invite(other, 'nine')
    const pendingAtScopeLock: number[] = []
    hooks.beforeScopeLock = async (trx, scope) => {
      const rows = await trx.from('account_invitations').where('scope', scope)
      pendingAtScopeLock.push(rows.length)
    }
    await runner.transaction(db, async (trx) => {
      await access.memberships.removeAllForScope({ scopeId: 'seven', trx })
      await trx.from(names.scope).where('id', 'seven').delete()
    })
    hooks.beforeScopeLock = undefined
    // Deleted after the member users and before the scope row (specification 4.2).
    assert.deepEqual(pendingAtScopeLock, [0])
    assert.lengthOf(await db.from('account_invitations').where('scope', 'seven'), 0)
    assert.lengthOf(await db.from('account_invitations').where('scope', 'nine'), 2)

    // The address's other invitation is accepted alone; the deleted scope no longer fails it.
    const otherUser = await kit.invitations.accept({
      token: otherNine,
      password: 'strong-password',
    })
    const otherMemberships = await access.memberships.listForUser(otherUser.id)
    assert.deepEqual(
      otherMemberships.map((m) => [m.scopeId, m.role]),
      [['nine', 'editor']]
    )

    // Another team takes the deleted key; the old team's token admits nobody to it.
    await db.table(names.scope).insert({ id: 'seven', name: 'new seven' })
    await access.memberships.createFirstMember({ scopeId: 'seven', userId: ownerId })
    assert.equal(
      await codeOf(kit.invitations.accept({ token: reusedSeven, password: 'strong-password' })),
      'E_ACCOUNT_KIT_INVALID_TOKEN'
    )
    assert.isNull(await users.findByEmail(reused))
    const reusedUser = await kit.invitations.accept({
      token: reusedNine,
      password: 'strong-password',
    })
    const reusedMemberships = await access.memberships.listForUser(reusedUser.id)
    assert.deepEqual(
      reusedMemberships.map((m) => m.scopeId),
      ['nine']
    )
    const newSeven = await access.memberships.listForScope({
      scopeId: 'seven',
      actor: { id: ownerId },
    })
    assert.deepEqual(
      newSeven.items.map((m) => m.userId),
      [ownerId]
    )
  } finally {
    await close()
  }
})

test('removeAllForScope keeps the scope invitations when its transaction rolls back', async ({
  assert,
}) => {
  const { db, names, access, runner, hooks, invite, close } = await bootKitApp(assert, ['gamma'])
  try {
    await invite('kept@example.test', 'gamma')
    const [joiner] = await db
      .table(names.users)
      .returning('id')
      .insert({ name: 'joiner', email: 'joiner@example.test' })
    const joinerId = Number(typeof joiner === 'object' ? joiner.id : joiner)
    hooks.beforeScopeLock = async (trx) => {
      hooks.beforeScopeLock = undefined
      // A member joins between the first read and the re-read, so the deletion is a CONFLICT.
      await trx.table(names.memberships).insert({
        scope_id: 'gamma',
        user_id: joinerId,
        role: 'viewer',
        status: 'active',
        created_at: runner.sqlTimestamp(trx),
        updated_at: runner.sqlTimestamp(trx),
      })
    }
    assert.equal(
      await codeOf(
        runner.transaction(db, (trx) =>
          access.memberships.removeAllForScope({ scopeId: 'gamma', trx })
        )
      ),
      'E_ACCESS_CONTROL_CONFLICT'
    )
    assert.lengthOf(await db.from('account_invitations').where('scope', 'gamma'), 1)
  } finally {
    await close()
  }
})

test('removeAllForScope skips an invitations table without the scope column', async ({
  assert,
}) => {
  const f = await membershipFixture()
  try {
    // Account Kit's first invitations migration, before `add_scope_to_account_invitations`.
    await f.db.connection().schema.createTable('account_invitations', (table) => {
      table.increments('id')
      table.string('email', 254).notNullable().unique()
    })
    const s = await f.createScope()
    await f.memberships.createFirstMember({ scopeId: s, userId: await f.createUser() })
    await f.runner.transaction(f.db, async (trx) => {
      await f.memberships.removeAllForScope({ scopeId: s, trx })
      await trx.from(f.names.scope).where('id', s).delete()
    })
    assert.lengthOf(await f.rows(s), 0)
  } finally {
    await f.db.connection().schema.dropTableIfExists('account_invitations')
    await f.cleanup()
  }
})

test('removeAllForScope keeps invitations to a scope that differs only in case', async ({
  assert,
}) => {
  const f = await membershipFixture({ keyType: 'integer', scopeKeyType: 'string' })
  try {
    // Case-sensitive scope keys, and an invitations column that compares without case.
    await f.db.connection().schema.createTable('account_invitations', (table) => {
      table.increments('id')
      table.string('email', 254).notNullable()
      table.specificType('scope', 'varchar(254) collate nocase').notNullable()
    })
    await f.db.table(f.names.scope).insert([
      { id: 'acme', name: 'acme' },
      { id: 'Acme', name: 'Acme' },
    ])
    await f.db.table('account_invitations').insert([
      { email: 'lower@example.com', scope: 'acme' },
      { email: 'upper@example.com', scope: 'Acme' },
    ])
    await f.runner.transaction(f.db, async (trx) => {
      await f.memberships.removeAllForScope({ scopeId: 'acme', trx })
      await trx.from(f.names.scope).where('id', 'acme').delete()
    })
    const left = await f.db.from('account_invitations').select('email').orderBy('id')
    assert.deepEqual(
      left.map((row) => row.email),
      ['upper@example.com']
    )
  } finally {
    await f.db.connection().schema.dropTableIfExists('account_invitations')
    await f.cleanup()
  }
}).tags(['@sqlite'])
