// Specification section 9: the Account Kit callbacks over a booted application.
import { InvalidArgumentsException } from '@adonisjs/core/exceptions'
import { test } from '@japa/runner'
import type { AccountUser, Invitation } from '@kevinjohn/adonisjs-account-kit'
import { AccountAdmission, withInvitationEvidence } from '@kevinjohn/adonisjs-account-admission'
import AdmissionProvider from '@kevinjohn/adonisjs-account-admission/admission_provider'
import { TransactionManager } from '@kevinjohn/adonisjs-account-kit/transaction'
import { accessControlKitCallbacks } from '../src/account_kit/main.ts'
import type { MembershipChange } from '../src/types.ts'
import { bootTestApp, type TestApp } from './helpers/app.ts'
import { runWithNodeDebug } from './helpers/child_process.ts'
import { codeOf, permissions } from './helpers/fixture.ts'

// Created before any application exists, as config/account_kit.ts does.
const callbacks = accessControlKitCallbacks()
const admissionRequired = accessControlKitCallbacks({ admission: 'required' })
const changes: MembershipChange<string>[] = []

function user(id: number): AccountUser {
  return { id, email: `user${id}@example.com` } as unknown as AccountUser
}

function invitation(input: {
  id: number
  scope: string | null | undefined
  role: string
  email?: string
}): Invitation {
  const scoped = {
    id: input.id,
    email: input.email ?? `invited${input.id}@example.com`,
    role: input.role,
    inviterId: null,
    expiresAt: null as never,
    scope: input.scope,
  } as unknown as Invitation
  return scoped
}

function idOf(rows: unknown[]): number {
  const [row] = rows
  return Number(typeof row === 'object' && row !== null ? (row as { id: unknown }).id : row)
}

async function fixture(booted: TestApp) {
  const access = await booted.app.container.make('access_control.manager')
  const createUser = async () =>
    idOf(await booted.db.table(booted.names.users).returning('id').insert({ name: 'u' }))
  const createScope = async () =>
    idOf(await booted.db.table(booted.names.scope).returning('id').insert({ name: 's' }))
  const transactions = new TransactionManager(booted.db)
  const inTrx = transactions.run.bind(transactions)
  const countScopes = async () => {
    const [row] = await booted.db.from(booted.names.scope).count('* as total')
    return Number(row.total)
  }
  const membershipRows = (userId: number) =>
    booted.db.from(booted.names.memberships).where('user_id', userId).orderBy('scope_id', 'asc')
  return { access, createUser, createScope, inTrx, membershipRows, countScopes }
}

test('callback configuration rejects invalid admission modes before an app boots', ({ assert }) => {
  for (const admission of ['sometimes', true, null]) {
    assert.throws(
      () => accessControlKitCallbacks({ admission: admission as never }),
      InvalidArgumentsException,
      /admission must be 'required', 'optional' or false/
    )
  }
})

test.group('Account Kit callbacks: authorize (spec 9)', (group) => {
  let booted: TestApp
  let f: Awaited<ReturnType<typeof fixture>>
  group.setup(async () => {
    booted = await bootTestApp({
      async onMembershipChanged(change) {
        changes.push(change)
      },
    })
    f = await fixture(booted)
    return () => booted.close()
  })

  test('required admission denies all invitation callbacks without the provider', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const owner = await f.createUser()
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    const actor = user(owner)
    const context = { scope: String(scope) }
    const inv = invitation({ id: 1, scope: context.scope, role: 'editor' })

    assert.isFalse(await admissionRequired.authorize.invite(actor, 'editor', context))
    assert.isFalse(await admissionRequired.authorize.manageInvitation(actor, inv))
    assert.isFalse(await admissionRequired.authorize.listInvitations(actor, context))
    for (const admission of ['optional', undefined] as const) {
      const { authorize } = accessControlKitCallbacks({ admission })
      assert.isTrue(await authorize.invite(actor, 'editor', context))
    }
  })

  test('invite: allowed per rank, denied for the owner role, unknown roles and ranks above the actor', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const [owner, admin, editor] = await Promise.all([
      f.createUser(),
      f.createUser(),
      f.createUser(),
    ])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: admin,
      role: 'admin',
    })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: editor,
      role: 'editor',
    })
    const context = { scope: String(scope) }
    assert.isTrue(await callbacks.authorize.invite(user(owner), 'admin', context))
    assert.isTrue(await callbacks.authorize.invite(user(owner), 'viewer', context))
    assert.isTrue(await callbacks.authorize.invite(user(admin), 'admin', context))
    assert.isTrue(await callbacks.authorize.invite(user(admin), 'editor', context))
    assert.isFalse(await callbacks.authorize.invite(user(owner), 'owner', context))
    assert.isFalse(await callbacks.authorize.invite(user(owner), 'ceo', context))
    assert.isFalse(await callbacks.authorize.invite(user(editor), 'viewer', context))
  })

  test('invite: denied without a scope, with a malformed or unknown scope, and for a non-member or suspended member', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const other = await f.createScope()
    const [owner, outsider, suspended] = await Promise.all([
      f.createUser(),
      f.createUser(),
      f.createUser(),
    ])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: suspended,
      role: 'admin',
    })
    await f.access.memberships.setStatus({
      actor: { id: owner },
      scopeId: scope,
      userId: suspended,
      status: 'suspended',
    })
    assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor'))
    assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor', { scope: null }))
    assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor', { scope: 'not-a-team' }))
    assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor', { scope: '999999' }))
    assert.isFalse(
      await callbacks.authorize.invite(user(owner), 'editor', { scope: String(other) })
    )
    assert.isFalse(
      await callbacks.authorize.invite(user(outsider), 'editor', { scope: String(scope) })
    )
    assert.isFalse(
      await callbacks.authorize.invite(user(suspended), 'editor', { scope: String(scope) })
    )
  })

  test('invite reads through context.trx: a membership created in the transaction counts', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const owner = await f.createUser()
    await assert.rejects(
      () =>
        f.inTrx(async (trx) => {
          await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner, trx })
          assert.isTrue(
            await callbacks.authorize.invite(user(owner), 'editor', { scope: String(scope), trx })
          )
          throw new Error('rollback pending membership')
        }),
      /rollback pending membership/
    )
    assert.isFalse(
      await callbacks.authorize.invite(user(owner), 'editor', { scope: String(scope) })
    )
  })

  test('manageInvitation and listInvitations: per invitation scope and role, per context scope', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const other = await f.createScope()
    const [owner, admin, viewer] = await Promise.all([
      f.createUser(),
      f.createUser(),
      f.createUser(),
    ])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: admin,
      role: 'admin',
    })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: viewer,
      role: 'viewer',
    })
    const inScope = (role: string) => invitation({ id: 1, scope: String(scope), role })
    assert.isTrue(await callbacks.authorize.manageInvitation(user(owner), inScope('admin')))
    assert.isTrue(await callbacks.authorize.manageInvitation(user(admin), inScope('admin')))
    assert.isFalse(await callbacks.authorize.manageInvitation(user(admin), inScope('owner')))
    assert.isFalse(await callbacks.authorize.manageInvitation(user(admin), inScope('ceo')))
    assert.isFalse(await callbacks.authorize.manageInvitation(user(viewer), inScope('viewer')))
    assert.isFalse(
      await callbacks.authorize.manageInvitation(
        user(owner),
        invitation({ id: 2, scope: null, role: 'editor' })
      )
    )
    assert.isFalse(
      await callbacks.authorize.manageInvitation(
        user(owner),
        invitation({ id: 3, scope: String(other), role: 'editor' })
      )
    )
    assert.isTrue(await callbacks.authorize.listInvitations(user(owner), { scope: String(scope) }))
    assert.isTrue(await callbacks.authorize.listInvitations(user(admin), { scope: String(scope) }))
    assert.isFalse(
      await callbacks.authorize.listInvitations(user(viewer), { scope: String(scope) })
    )
    assert.isFalse(await callbacks.authorize.listInvitations(user(owner), { scope: String(other) }))
    assert.isFalse(await callbacks.authorize.listInvitations(user(owner), { scope: null }))
    assert.isFalse(await callbacks.authorize.listInvitations(user(owner)))
  })
})

test.group('Account Kit callbacks: acceptance, deletion and export (spec 9)', (group) => {
  let booted: TestApp
  let f: Awaited<ReturnType<typeof fixture>>
  group.setup(async () => {
    booted = await bootTestApp({
      async onMembershipChanged(change) {
        changes.push(change)
      },
    })
    f = await fixture(booted)
    const schema = booted.db.connection().schema
    await booted.db.connection().schema.createTable('account_invitations', (table) => {
      table.increments('id')
      table.string('email', 254).notNullable()
      table.timestamp('expires_at', { useTz: true, precision: 3 }).notNullable()
    })
    if (!(await schema.hasTable('account_admissions'))) {
      await schema.createTable('account_admissions', (table) => {
        table.increments('id')
        table.integer('user_id').nullable().unique()
        table.string('bootstrap_email', 254).nullable().unique()
        table.timestamp('requested_at', { useTz: true, precision: 3 }).nullable()
        table.integer('invitation_id').nullable()
        table.string('invited_email', 254).nullable()
        table.string('invited_role', 64).nullable()
        table.string('invitation_source', 16).nullable()
        table.timestamp('invitation_recorded_at', { useTz: true, precision: 3 }).nullable()
        table.string('approval_status', 16).nullable()
        table.integer('approval_actor_id').nullable()
        table.timestamp('approval_decided_at', { useTz: true, precision: 3 }).nullable()
        table.timestamp('created_at', { useTz: true, precision: 3 }).notNullable()
        table.timestamp('updated_at', { useTz: true, precision: 3 }).notNullable()
      })
    }
    return async () => {
      await booted.db.connection().schema.dropTableIfExists('account_admissions')
      await booted.db.connection().schema.dropTableIfExists('account_invitations')
      await booted.close()
    }
  })
  group.each.setup(() => {
    changes.length = 0
  })

  test('one address invited to two scopes: two memberships, changes in scope order; a null scope adds nothing', async ({
    assert,
  }) => {
    const [a, b] = await Promise.all([f.createScope(), f.createScope()])
    const [owner, invited] = await Promise.all([f.createUser(), f.createUser()])
    await f.access.memberships.createFirstMember({ scopeId: a, userId: owner })
    await f.access.memberships.createFirstMember({ scopeId: b, userId: owner })
    changes.length = 0
    const [first, second] = [a, b].sort((x, y) => (String(x) < String(y) ? -1 : 1))
    await f.inTrx(async (trx) => {
      await callbacks.onInvitationAccepted(
        user(invited),
        invitation({ id: 10, scope: null, role: 'admin' }),
        trx
      )
      await callbacks.onInvitationAccepted(
        user(invited),
        invitation({ id: 11, scope: String(first), role: 'editor' }),
        trx
      )
      await callbacks.onInvitationAccepted(
        user(invited),
        invitation({ id: 12, scope: String(second), role: 'admin' }),
        trx
      )
    })
    const rows = await f.membershipRows(invited)
    assert.deepEqual(
      rows.map((row) => [Number(row.scope_id), row.role]),
      [
        [first, 'editor'],
        [second, 'admin'],
      ].sort((x, y) => Number(x[0]) - Number(y[0]))
    )
    assert.deepEqual(
      changes.map((change) => [
        change.type,
        change.scopeId,
        'invitationId' in change ? change.invitationId : null,
      ]),
      [
        ['membership.invitation_accepted', first, 11],
        ['membership.invitation_accepted', second, 12],
      ]
    )
  })

  test('an invitation with undefined scope only invokes the app acceptance callback', async ({
    assert,
  }) => {
    const invited = { ...user(await f.createUser()), email: 'steve.rogers@example.com' }
    const invite = invitation({ id: 21, scope: undefined, email: invited.email, role: 'editor' })
    const called: unknown[][] = []
    const { onInvitationAccepted } = accessControlKitCallbacks({
      async onInvitationAccepted(...args) {
        called.push(args)
      },
    })
    await f.inTrx(async (trx) => {
      await onInvitationAccepted(invited, invite, trx)
      assert.lengthOf(called, 1)
      assert.strictEqual(called[0][0], invited)
      assert.strictEqual(called[0][1], invite)
      assert.strictEqual(called[0][2], trx)
    })
    assert.deepEqual(await f.membershipRows(Number(invited.id)), [])
  })

  test('acceptance fails as a whole for a deleted scope, a renamed role, the owner role or an existing membership', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const [owner, member, invited] = await Promise.all([
      f.createUser(),
      f.createUser(),
      f.createUser(),
    ])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: member,
      role: 'editor',
    })
    changes.length = 0
    const accept = (userId: number, input: { scope: string; role: string }) =>
      codeOf(
        f.inTrx(async (trx) => {
          await trx.table(booted.names.scope).insert({ name: 'created in the same transaction' })
          await callbacks.onInvitationAccepted(user(userId), invitation({ id: 20, ...input }), trx)
        })
      )
    const scopesBefore = await f.countScopes()
    assert.equal(
      await accept(invited, { scope: '999999', role: 'editor' }),
      'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
    )
    assert.equal(
      await accept(invited, { scope: String(scope), role: 'ceo' }),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await accept(invited, { scope: String(scope), role: 'owner' }),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.equal(
      await accept(member, { scope: String(scope), role: 'admin' }),
      'E_ACCESS_CONTROL_ALREADY_MEMBER'
    )
    const scopesAfter = await f.countScopes()
    assert.equal(scopesAfter, scopesBefore)
    assert.lengthOf(await f.membershipRows(invited), 0)
    assert.lengthOf(changes, 0)
  })

  test('the app callback runs after the package, in the same transaction, for every acceptance', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const [owner, invited] = await Promise.all([f.createUser(), f.createUser()])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    const seen: Array<[number, number, string | null]> = []
    const composed = accessControlKitCallbacks({
      async onInvitationAccepted(accepted, inv, trx) {
        const membership = await f.access.memberships.find(scope, accepted.id, trx)
        seen.push([inv.id, Number(accepted.id), membership?.role ?? null])
      },
    })
    await f.inTrx(async (trx) => {
      await composed.onInvitationAccepted(
        user(invited),
        invitation({ id: 30, scope: null, role: 'x' }),
        trx
      )
      await composed.onInvitationAccepted(
        user(invited),
        invitation({ id: 31, scope: String(scope), role: 'editor' }),
        trx
      )
    })
    assert.deepEqual(seen, [
      [30, invited, null],
      [31, invited, 'editor'],
    ])
  })

  test('composes with withInvitationEvidence: evidence row and membership in one transaction', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const [owner, invited] = await Promise.all([f.createUser(), f.createUser()])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    const onInvitationAccepted = withInvitationEvidence(callbacks.onInvitationAccepted)
    await f.inTrx((trx) =>
      onInvitationAccepted(
        user(invited),
        invitation({ id: 40, scope: String(scope), role: 'viewer' }),
        trx
      )
    )
    const evidence = await booted.db.from('account_admissions').where('user_id', invited).first()
    assert.include(evidence, {
      invitation_id: 40,
      invited_role: 'viewer',
      invitation_source: 'invitation',
    })
    assert.deepInclude(await f.access.memberships.find(scope, invited), {
      role: 'viewer',
      status: 'active',
    })
  })

  test('deletion: refused for an active owner; otherwise every membership goes and the user row can be deleted', async ({
    assert,
  }) => {
    const [a, b] = await Promise.all([f.createScope(), f.createScope()])
    const [owner, member] = await Promise.all([f.createUser(), f.createUser()])
    await f.access.memberships.createFirstMember({ scopeId: a, userId: owner })
    await f.access.memberships.createFirstMember({ scopeId: b, userId: owner })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: a,
      userId: member,
      role: 'editor',
    })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: b,
      userId: member,
      role: 'admin',
    })
    assert.equal(
      await codeOf(f.inTrx((trx) => callbacks.onAccountDeletingTransaction(user(owner), trx))),
      'E_ACCESS_CONTROL_LAST_OWNER'
    )
    assert.lengthOf(await f.membershipRows(owner), 2)
    changes.length = 0
    await f.inTrx(async (trx) => {
      await callbacks.onAccountDeletingTransaction(user(member), trx)
      await trx.from(booted.names.users).where('id', member).delete()
    })
    assert.lengthOf(await f.membershipRows(member), 0)
    assert.isNotOk(await booted.db.from(booted.names.users).where('id', member).first())
    // Removal changes follow the membership rows, not scope order, so compare them sorted.
    const [first, second] = [a, b].sort((x, y) => (String(x) < String(y) ? -1 : 1))
    assert.deepEqual(
      changes
        .map((change) => ({
          type: change.type,
          scopeId: change.scopeId,
          actorId: 'actorId' in change ? change.actorId : undefined,
          reason: 'reason' in change ? change.reason : undefined,
        }))
        .sort((x, y) => (String(x.scopeId) < String(y.scopeId) ? -1 : 1)),
      [
        { type: 'membership.removed', scopeId: first, actorId: null, reason: 'account_deleted' },
        { type: 'membership.removed', scopeId: second, actorId: null, reason: 'account_deleted' },
      ]
    )
  })

  test('deletion: chains an app onAccountDeletingTransaction callback in the same transaction after memberships are removed', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const [owner, member] = await Promise.all([f.createUser(), f.createUser()])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: member,
      role: 'editor',
    })

    const calls: Array<{ userId: unknown; remainingMemberships: number; sameTrx: boolean }> = []
    let activeTrx: unknown
    const chained = accessControlKitCallbacks({
      onAccountDeletingTransaction: async (deletingUser, trx) => {
        const remaining = await trx.from(booted.names.memberships).where('user_id', deletingUser.id)
        calls.push({
          userId: deletingUser.id,
          remainingMemberships: remaining.length,
          sameTrx: trx === activeTrx,
        })
      },
    })

    assert.equal(
      await codeOf(
        f.inTrx((trx) => {
          activeTrx = trx
          return chained.onAccountDeletingTransaction(user(owner), trx)
        })
      ),
      'E_ACCESS_CONTROL_LAST_OWNER'
    )
    assert.lengthOf(calls, 0)

    await f.inTrx(async (trx) => {
      activeTrx = trx
      await chained.onAccountDeletingTransaction(user(member), trx)
    })
    assert.deepEqual(calls, [{ userId: member, remainingMemberships: 0, sameTrx: true }])
  })

  test('export: every membership with ISO timestamps, read through trx', async ({ assert }) => {
    const scope = await f.createScope()
    const [owner, member] = await Promise.all([f.createUser(), f.createUser()])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: member,
      role: 'editor',
    })
    await f.access.memberships.setStatus({
      actor: { id: owner },
      scopeId: scope,
      userId: member,
      status: 'suspended',
    })
    const exported = (await f.inTrx((trx) => callbacks.exportAccountData(user(member), trx))) as {
      memberships: Array<Record<string, unknown>>
    }
    assert.lengthOf(exported.memberships, 1)
    const [row] = exported.memberships
    assert.deepInclude(row, { scopeId: scope, role: 'editor', status: 'suspended' })
    assert.deepEqual(Object.keys(row).sort(), [
      'createdAt',
      'role',
      'scopeId',
      'status',
      'updatedAt',
    ])
    for (const key of ['createdAt', 'updatedAt'] as const) {
      assert.isString(row[key])
      assert.equal(new Date(row[key] as string).toISOString(), row[key])
    }
    assert.deepEqual(await callbacks.exportAccountData(user(999999), undefined as never), {
      memberships: [],
    })
  })
})

test.group('Account Kit callbacks: admission (spec 9)', (group) => {
  let booted: TestApp
  let f: Awaited<ReturnType<typeof fixture>>
  let admitted = true
  const asked: Array<[unknown, unknown]> = []
  group.setup(async () => {
    booted = await bootTestApp({
      permissions: { ...permissions, invitations: { manage: 'editor' } } as const,
    })
    f = await fixture(booted)
    new AdmissionProvider(booted.app).register()
    booted.app.container.bindValue(AccountAdmission, <AccountAdmission>{
      async isAdmitted(userId: unknown, trx?: unknown) {
        asked.push([userId, trx])
        return admitted
      },
    })
    return () => booted.close()
  })

  test('with the admission provider bound, an unadmitted actor is denied everywhere; admission: false skips it', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const owner = await f.createUser()
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    const context = { scope: String(scope) }
    const inv = invitation({ id: 50, scope: String(scope), role: 'editor' })
    admitted = true
    assert.isTrue(await callbacks.authorize.invite(user(owner), 'editor', context))
    admitted = false
    assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor', context))
    assert.isFalse(await callbacks.authorize.manageInvitation(user(owner), inv))
    assert.isFalse(await callbacks.authorize.listInvitations(user(owner), context))
    const unchecked = accessControlKitCallbacks({ admission: false })
    asked.length = 0
    assert.isTrue(await unchecked.authorize.invite(user(owner), 'editor', context))
    assert.isTrue(await unchecked.authorize.manageInvitation(user(owner), inv))
    assert.isTrue(await unchecked.authorize.listInvitations(user(owner), context))
    assert.lengthOf(asked, 0)
    await f.inTrx(async (trx) => {
      await callbacks.authorize.invite(user(owner), 'editor', { ...context, trx })
      assert.equal(asked[0]?.[0], owner)
      assert.strictEqual(asked[0]?.[1], trx)
    })
    assert.lengthOf(asked, 1)
  })

  test('required admission checks each callback through the given transaction', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const owner = await f.createUser()
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    const actor = user(owner)
    const inv = invitation({ id: 51, scope: String(scope), role: 'editor' })
    await f.inTrx(async (trx) => {
      const context = { scope: String(scope), trx }
      for (const decision of [true, false]) {
        admitted = decision
        asked.length = 0
        assert.strictEqual(
          await admissionRequired.authorize.invite(actor, 'editor', context),
          decision
        )
        assert.strictEqual(
          await admissionRequired.authorize.manageInvitation(actor, inv, context),
          decision
        )
        assert.strictEqual(
          await admissionRequired.authorize.listInvitations(actor, context),
          decision
        )
        assert.lengthOf(asked, 3)
        for (const [userId, checkedTrx] of asked) {
          assert.equal(userId, owner)
          assert.strictEqual(checkedTrx, trx)
        }
      }
    })
  })

  test('a non-member is denied before admission is consulted; an editor with the key cannot invite above its rank', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const [owner, editor, outsider] = await Promise.all([
      f.createUser(),
      f.createUser(),
      f.createUser(),
    ])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    await f.access.memberships.add({
      actor: { id: owner },
      scopeId: scope,
      userId: editor,
      role: 'editor',
    })
    admitted = true
    asked.length = 0
    assert.isFalse(
      await callbacks.authorize.invite(user(outsider), 'editor', { scope: String(scope) })
    )
    assert.lengthOf(asked, 0)
    const context = { scope: String(scope) }
    assert.isTrue(await callbacks.authorize.invite(user(editor), 'editor', context))
    assert.isTrue(await callbacks.authorize.invite(user(editor), 'viewer', context))
    assert.isFalse(await callbacks.authorize.invite(user(editor), 'admin', context))
    assert.isFalse(
      await callbacks.authorize.manageInvitation(
        user(editor),
        invitation({ id: 60, scope: String(scope), role: 'admin' })
      )
    )
    assert.isTrue(
      await callbacks.authorize.manageInvitation(
        user(editor),
        invitation({ id: 61, scope: String(scope), role: 'editor' })
      )
    )
  })
})

test.group('Account Kit callbacks: canonical scope keys (spec 5.1)', (group) => {
  let booted: TestApp
  group.setup(async () => {
    booted = await bootTestApp({ keyTypes: { users: 'integer', scope: 'uuid' } })
    return () => booted.close()
  })

  test('an invitation scope is authorised and honoured in its canonical spelling only', async ({
    assert,
  }) => {
    const access = await booted.app.container.make('access_control.manager')
    const scope = '0f7b3f1e-3f5c-4f6a-9d2e-1c2b3a4d5e6f'
    await booted.db.table(booted.names.scope).insert({ id: scope, name: 's' })
    const [owner, invited] = await Promise.all([
      idOf(await booted.db.table(booted.names.users).returning('id').insert({ name: 'u' })),
      idOf(await booted.db.table(booted.names.users).returning('id').insert({ name: 'u' })),
    ])
    await access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    assert.isTrue(await callbacks.authorize.invite(user(owner), 'editor', { scope }))
    assert.isFalse(
      await callbacks.authorize.invite(user(owner), 'editor', { scope: scope.toUpperCase() })
    )
    assert.isFalse(
      await callbacks.authorize.listInvitations(user(owner), { scope: scope.toUpperCase() })
    )
    assert.equal(
      await codeOf(
        new TransactionManager(booted.db).run((trx) =>
          callbacks.onInvitationAccepted(
            user(invited),
            invitation({ id: 70, scope: scope.toUpperCase(), role: 'editor' }),
            trx
          )
        )
      ),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.isNull(await access.memberships.find(scope, invited))
    await new TransactionManager(booted.db).run((trx) =>
      callbacks.onInvitationAccepted(
        user(invited),
        invitation({ id: 71, scope, role: 'editor' }),
        trx
      )
    )
    const accepted = await access.memberships.find(scope, invited)
    assert.equal(accepted?.role, 'editor')
  })
})

test('string invitation authorization uses exact stored scope spelling on both clients', async ({
  assert,
}) => {
  const booted = await bootTestApp({
    keyTypes: { users: 'integer', scope: 'string' },
    caseInsensitiveKeys: true,
    legacyMemberships: true,
  })
  try {
    const access = await booted.app.container.make('access_control.manager')
    const owner = idOf(
      await booted.db.table(booted.names.users).returning('id').insert({ name: 'owner' })
    )
    const outsider = idOf(
      await booted.db.table(booted.names.users).returning('id').insert({ name: 'outsider' })
    )
    const scope = 'team_alpha'
    await booted.db.table(booted.names.scope).insert({ id: scope, name: 'team' })
    await access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    const canonical = { scope }
    const alias = { scope: scope.toUpperCase() }
    const canManage = (candidate: string) =>
      callbacks.authorize.manageInvitation(
        user(owner),
        invitation({ id: 100, scope: candidate, role: 'editor' })
      )
    assert.isTrue(await callbacks.authorize.invite(user(owner), 'editor', canonical))
    assert.isTrue(await callbacks.authorize.listInvitations(user(owner), canonical))
    assert.isTrue(await canManage(scope))
    assert.isNull(await access.memberships.getMembershipInRequiredInvitationScope(scope, outsider))
    assert.isFalse(await callbacks.authorize.invite(user(outsider), 'editor', canonical))
    assert.equal(
      await codeOf(access.memberships.getMembershipInRequiredInvitationScope('', owner)),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor', { scope: '' }))
    assert.equal(
      await codeOf(access.memberships.getMembershipInRequiredInvitationScope(scope, 0)),
      'E_ACCESS_CONTROL_INVALID_INPUT'
    )
    assert.isFalse(await callbacks.authorize.invite(user(0), 'editor', canonical))
    assert.equal(
      await codeOf(access.memberships.getMembershipInRequiredInvitationScope('missing', owner)),
      'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
    )
    assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor', { scope: 'missing' }))
    const transactions = new TransactionManager(booted.db)
    assert.equal(
      await codeOf(
        transactions.run((trx) =>
          callbacks.onInvitationAccepted(
            user(owner),
            invitation({ id: 103, scope: 'missing', role: 'editor' }),
            trx
          )
        )
      ),
      'E_ACCESS_CONTROL_SCOPE_NOT_FOUND'
    )
    if (booted.db.connection().dialect.name !== 'postgres') {
      assert.equal(
        await codeOf(access.memberships.getMembershipInRequiredInvitationScope(alias.scope, owner)),
        'E_ACCESS_CONTROL_INVALID_INPUT'
      )
      assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor', alias))
      assert.isFalse(await callbacks.authorize.listInvitations(user(owner), alias))
      assert.isFalse(await canManage(alias.scope))
      // A historical child row with the alias spelling must not make authorization succeed.
      await booted.db
        .from(booted.names.memberships)
        .where({ scope_id: scope, user_id: owner })
        .update({ scope_id: alias.scope })
      assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor', alias))
      await booted.db
        .from(booted.names.memberships)
        .where({ scope_id: alias.scope, user_id: owner })
        .update({ scope_id: scope })
    }
    await new TransactionManager(booted.db).run(async (trx) => {
      const pending = 'team_beta'
      await trx.table(booted.names.scope).insert({ id: pending, name: 'pending' })
      await access.memberships.createFirstMember({ scopeId: pending, userId: owner, trx })
      const context = { scope: pending, trx }
      assert.isTrue(await callbacks.authorize.invite(user(owner), 'editor', context))
      assert.isTrue(await callbacks.authorize.listInvitations(user(owner), context))
      assert.isTrue(
        await callbacks.authorize.manageInvitation(
          user(owner),
          invitation({ id: 101, scope: pending, role: 'editor' }),
          { trx }
        )
      )
      if (booted.db.connection().dialect.name !== 'postgres') {
        const wrong = { scope: pending.toUpperCase(), trx }
        assert.isFalse(await callbacks.authorize.invite(user(owner), 'editor', wrong))
        assert.isFalse(await callbacks.authorize.listInvitations(user(owner), wrong))
        assert.isFalse(
          await callbacks.authorize.manageInvitation(
            user(owner),
            invitation({ id: 102, scope: wrong.scope, role: 'editor' }),
            { trx }
          )
        )
      }
    })

    await booted.db
      .from(booted.names.memberships)
      .where({ scope_id: scope, user_id: owner })
      .update({ status: 'unknown' })
    assert.equal(
      await codeOf(callbacks.authorize.invite(user(owner), 'editor', canonical)),
      'E_ACCESS_CONTROL_INVALID_CONFIG'
    )

    // A database lookup failure must escape both the membership read and the authorization hook.
    await booted.db.connection().schema.dropTable(booted.names.memberships)
    const missingTable = /no such table|does not exist|doesn't exist/i
    await assert.rejects(
      () => access.memberships.getMembershipInRequiredInvitationScope(scope, owner),
      missingTable
    )
    await assert.rejects(
      () => callbacks.authorize.invite(user(owner), 'editor', canonical),
      missingTable
    )
  } finally {
    await booted.close()
  }
})

test('NODE_DEBUG=access-control:scope names an actor key the invitation callback refuses', async ({
  assert,
}) => {
  const script = new URL('./helpers/scope_diagnostics.ts', import.meta.url)
  const result = await runWithNodeDebug(
    script,
    ['callback', 'actor-key-zz9'],
    'access-control:scope'
  )
  assert.equal(result.code, 0, result.text)
  assert.include(result.text, 'invitation callback refused: access-control: userId must be')
  assert.notInclude(result.text, 'actor-key-zz9')
}).timeout(30_000)

test.group('Account Kit callbacks: tiered roles (#265)', (group) => {
  let booted: TestApp
  let f: Awaited<ReturnType<typeof fixture>>
  group.setup(async () => {
    booted = await bootTestApp({
      roles: { viewer: 0, billing: 1, editor: 1, admin: 2, owner: 3 },
      permissions: {
        project: { read: 'viewer', write: { only: ['editor', 'admin', 'owner'] } },
        members: { list: 'admin', manage: { only: ['billing', 'admin', 'owner'] } },
        invitations: { manage: { only: ['billing', 'admin', 'owner'] } },
      } as never,
    })
    f = await fixture(booted)
    return () => booted.close()
  })

  test('invite: a peer may invite to its own tier and below, never above it', async ({
    assert,
  }) => {
    const scope = await f.createScope()
    const [owner, billing, editor] = await Promise.all([
      f.createUser(),
      f.createUser(),
      f.createUser(),
    ])
    await f.access.memberships.createFirstMember({ scopeId: scope, userId: owner })
    for (const [userId, role] of [
      [billing, 'billing'],
      [editor, 'editor'],
    ] as const)
      await f.access.memberships.add({ actor: { id: owner }, scopeId: scope, userId, role })
    const context = { scope: String(scope) }
    assert.isTrue(await callbacks.authorize.invite(user(billing), 'editor', context))
    assert.isTrue(await callbacks.authorize.invite(user(billing), 'viewer', context))
    assert.isFalse(await callbacks.authorize.invite(user(billing), 'admin', context))
    assert.isFalse(await callbacks.authorize.invite(user(editor), 'viewer', context))
  })
})
