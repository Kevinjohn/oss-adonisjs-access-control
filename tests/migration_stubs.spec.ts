import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { test } from '@japa/runner'
import { membershipStatuses } from '../src/membership_state.ts'
import { buildMembershipMigrationSchema } from '../src/migration_schema.ts'
import type { MembershipStatus } from '../src/types.ts'
import { renderMembershipsStub } from './helpers/schema.ts'

const directory = new URL('../stubs/make/migration/', import.meta.url)

test.group('migration stubs: released migration bodies are immutable (spec 17.1)', () => {
  test('every released stub preserves its recorded migration body', async ({ assert }) => {
    const released = JSON.parse(
      await readFile(new URL('released.json', directory), 'utf8')
    ) as Array<{
      name: string
      bodySha256: string
    }>
    assert.isNotEmpty(released)
    for (const { name, bodySha256 } of released) {
      const content = await readFile(new URL(`${name}.stub`, directory))
      const body = content.subarray(content.indexOf(0x0a) + 1)
      assert.equal(createHash('sha256').update(body).digest('hex'), bodySha256, name)
    }
    const files = await readdir(directory)
    const stubs = files
      .filter((file) => file.endsWith('.stub'))
      .map((f) => f.replace(/\.stub$/, ''))
    assert.includeMembers(
      stubs,
      released.map((r) => r.name)
    )
    assert.include(
      released.map((r) => r.name),
      'access_control_create_memberships'
    )
  })

  test('the memberships stub CHECK and the MembershipStatus type list the status tuple', async ({
    assert,
    expectTypeOf,
  }) => {
    const stub = await readFile(
      new URL('access_control_create_memberships.stub', directory),
      'utf8'
    )
    const check = /status \+ " in \(([^)]*)\)"/.exec(stub)
    assert.isNotNull(check, 'the stub declares a status CHECK')
    const listed = check![1].split(',').map((value) => value.trim().replace(/^'(.*)'$/, '$1'))
    assert.deepEqual(listed, [...membershipStatuses])
    expectTypeOf<(typeof membershipStatuses)[number]>().toEqualTypeOf<MembershipStatus>()
  })

  test('the memberships stub renders the configured names and key columns', async ({ assert }) => {
    const rendered = await renderMembershipsStub({
      membershipsTable: 'team_members',
      usersTable: 'accounts',
      userKeyType: 'uuid',
      scopeTable: 'teams',
      scopeKeyType: 'string',
    })
    assert.include(rendered, "protected tableName = 'team_members'")
    assert.include(rendered, "table.string('scope_id', 254)")
    assert.include(rendered, "table.uuid('user_id')")
    assert.include(rendered, ".inTable('teams')")
    assert.include(rendered, ".inTable('accounts')")
    assert.include(rendered, ".onDelete('RESTRICT')")
    assert.include(rendered, "indexName: 'team_members_scope_user_unique'")
    assert.notInclude(rendered, '{{')
    assert.notInclude(rendered, 'exports(')
    assert.include(
      await renderMembershipsStub({
        membershipsTable: 'm',
        usersTable: 'u',
        userKeyType: 'integer',
        scopeTable: 's',
        scopeKeyType: 'integer',
      }),
      "table.integer('scope_id').unsigned()"
    )
  })

  test('the migration schema rejects bad identifiers and key types', ({ assert }) => {
    const valid = {
      membershipsTable: 'memberships',
      usersTable: 'users',
      userKeyType: 'integer',
      scopeTable: 'teams',
      scopeKeyType: 'integer',
    } as const
    assert.deepEqual(buildMembershipMigrationSchema(valid), {
      membershipsTable: 'memberships',
      usersTable: 'users',
      scopeTable: 'teams',
      scopeIdColumn: "table.integer('scope_id').unsigned()",
      userIdColumn: "table.integer('user_id').unsigned()",
    })
    assert.throws(
      () => buildMembershipMigrationSchema({ ...valid, membershipsTable: 'bad;name' }),
      /membershipsTable/
    )
    assert.throws(() => buildMembershipMigrationSchema({ ...valid, usersTable: '' }), /usersTable/)
    assert.throws(
      () => buildMembershipMigrationSchema({ ...valid, scopeTable: 'a.b' }),
      /scopeTable/
    )
    assert.throws(
      () => buildMembershipMigrationSchema({ ...valid, userKeyType: 'bigint' as never }),
      /userKeyType/
    )
    assert.throws(
      () => buildMembershipMigrationSchema({ ...valid, scopeKeyType: 'number' as never }),
      /scopeKeyType/
    )
  })
})
