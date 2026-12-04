import { test } from '@japa/runner'

test.group('Consumer fixture boots with Account Kit', () => {
  test('serves the health route', async ({ client }) => {
    const response = await client.get('/')
    response.assertStatus(200)
    response.assertBodyContains({ status: 'ok' })
  })

  test('migrated the Account Kit transaction lock row', async ({ db }) => {
    await db.assertHas('account_transaction_lock', { id: 1 })
  })
})
