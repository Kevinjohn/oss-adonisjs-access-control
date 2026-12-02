import { DateTime } from 'luxon'
import { test } from '@japa/runner'
import { ok } from 'node:assert/strict'
import { decodeCursor, encodeCursor } from '../src/pagination.ts'
import { codeOf, membershipFixture } from './helpers/fixture.ts'

test.group('pagination: membership cursors', () => {
  test('round-trips created_at and id', ({ assert }) => {
    const cursor = encodeCursor('2026-11-05T10:00:00.000Z', 42)
    assert.match(cursor, /^[A-Za-z0-9_-]+$/)
    assert.deepEqual(decodeCursor(cursor), { createdAt: '2026-11-05T10:00:00.000Z', id: 42 })
  })

  test('rejects anything that is not a canonical cursor', ({ assert }) => {
    const bad = [
      'nope',
      '',
      Buffer.from('[1,2]').toString('base64url'),
      Buffer.from('["2026-11-05T10:00:00.000Z",0]').toString('base64url'),
      Buffer.from('["2026-11-05T10:00:00.000Z",1.5]').toString('base64url'),
      Buffer.from('["not a date",1]').toString('base64url'),
      Buffer.from('["2026-11-05T10:00:00.000Z",1,2]').toString('base64url'),
      Buffer.from('{"a":1}').toString('base64url'),
      encodeCursor('2026-11-05T10:00:00.000Z', 42) + '=',
      'a'.repeat(513),
    ]
    for (const cursor of bad) {
      assert.throws(() => decodeCursor(cursor), /cursor/, JSON.stringify(cursor))
      try {
        decodeCursor(cursor)
      } catch (error) {
        assert.equal((error as { code: string }).code, 'E_ACCESS_CONTROL_INVALID_INPUT')
      }
    }
  })
})

test('a cursor whose timestamp the transaction runner cannot read is invalid input', async ({
  assert,
}) => {
  const f = await membershipFixture()
  try {
    const scopeId = await f.createScope()
    const userId = await f.createUser('Bruce Wayne')
    await f.memberships.createFirstMember({ scopeId, userId })
    await f.memberships.add({
      scopeId,
      actor: { id: userId },
      userId: await f.createUser('Diana Prince'),
      role: 'editor',
    })
    const input = { actor: { id: userId }, scopeId, limit: 1 }
    const { nextCursor } = await f.memberships.listForScope(input)
    ok(nextCursor, 'The first page has a cursor')
    const { id, createdAt } = decodeCursor(nextCursor)
    const offsetTimestamp = createdAt.replace('Z', '+00:00')
    const offsetCursor = encodeCursor(offsetTimestamp, id)
    // Use an equivalent ISO spelling that differs from the stored timestamp.
    for (const unreadable of [null, DateTime.invalid('Unreadable cursor timestamp')]) {
      const memberships = f.membershipsWithRunner({
        ...f.runner,
        readTimestamp(value) {
          return value === offsetTimestamp ? unreadable : f.runner.readTimestamp(value)
        },
      })
      const result = await codeOf(memberships.listForScope({ ...input, cursor: offsetCursor }))
      assert.equal(result, 'E_ACCESS_CONTROL_INVALID_INPUT')
    }
  } finally {
    await f.cleanup()
  }
})
