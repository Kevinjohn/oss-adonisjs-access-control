import { readFile } from 'node:fs/promises'
import { test } from '@japa/runner'
import { mock } from 'node:test'
import { TransactionManager } from '@kevinjohn/adonisjs-account-kit/transaction'
import { DateTime } from 'luxon'
import { createKitRunner, readTimestamp, sqlTimestamp } from '../src/kit_transaction.ts'
import type { Trx } from '../src/types.ts'
import { testDatabase } from './helpers/database.ts'
import { createLockRow, LOCK_TABLE } from './helpers/schema.ts'

test.group('kit transaction bridge (spec 0.2)', () => {
  test('uses the Account Kit transaction export', async ({ assert }) => {
    const kit = JSON.parse(
      await readFile(
        new URL('../node_modules/@kevinjohn/adonisjs-account-kit/package.json', import.meta.url),
        'utf8'
      )
    )
    assert.include(Object.keys(kit.exports), './transaction')
    const exported = await import('@kevinjohn/adonisjs-account-kit/transaction')
    assert.isFunction(exported.TransactionManager)
    assert.isFunction(exported.sqlTimestamp)
  })

  test('sqlTimestamp writes UTC ISO 8601, or SQL wall time on MySQL', async ({ assert }) => {
    const at = DateTime.fromISO('2026-11-05T10:20:30.456+02:00')
    assert.equal(sqlTimestamp({ dialect: { name: 'postgres' } }, at), '2026-11-05T08:20:30.456Z')
    assert.equal(
      sqlTimestamp({ dialect: { name: 'better-sqlite3' } }, at),
      '2026-11-05T08:20:30.456Z'
    )
    assert.equal(sqlTimestamp({ dialect: { name: 'mysql' } }, at), '2026-11-05 08:20:30.456')
    assert.equal(
      sqlTimestamp({ connection: () => ({ dialect: { name: 'mysql' } }) }, at),
      '2026-11-05 08:20:30.456'
    )
    assert.throws(
      () => sqlTimestamp({ dialect: { name: 'postgres' } }, DateTime.invalid('x')),
      /timestamp/
    )
  })

  test('readTimestamp reads a Date, a string, epoch milliseconds or null', async ({ assert }) => {
    const iso = '2026-11-05T08:20:30.456Z'
    assert.equal(readTimestamp(new Date(iso))!.toISO(), iso)
    assert.equal(readTimestamp(iso)!.toISO(), iso)
    assert.equal(readTimestamp('2026-11-05 08:20:30.456')!.toISO(), iso)
    assert.equal(readTimestamp(Date.parse(iso))!.toISO(), iso)
    assert.isNull(readTimestamp(null))
    assert.isNull(readTimestamp(undefined))
    assert.throws(() => readTimestamp('yesterday'), /timestamp/)
    assert.throws(() => readTimestamp({}), /timestamp/)
  })

  test('transaction commits, rolls back on throw and refuses a nested transaction client', async ({
    assert,
  }) => {
    const database = await testDatabase()
    const runner = createKitRunner(database.db)
    try {
      await createLockRow(database.db)
      const table = `probe_${database.suffix}`
      await database.db.connection().schema.createTable(table, (t) => {
        t.increments('id')
        t.string('name')
      })
      const result = await runner.transaction(database.db, async (trx) => {
        await trx.table(table).insert({ name: 'kept' })
        return 'done'
      })
      assert.equal(result, 'done')
      await assert.rejects(
        () =>
          runner.transaction(database.db, () => runner.transaction(database.db, async () => {})),
        /transactions cannot be nested/
      )
      await assert.rejects(
        () =>
          runner.transaction(database.db, async (trx) => {
            await trx.table(table).insert({ name: 'lost' })
            throw new Error('boom')
          }),
        /boom/
      )
      const names = await database.db.from(table).orderBy('id')
      assert.deepEqual(
        names.map((r) => r.name),
        ['kept']
      )
      if (database.engine === 'sqlite') {
        const [{ version }] = await database.db.from(LOCK_TABLE).where('id', 1)
        assert.equal(version, 0)
      }
      await database.db.connection().schema.dropTable(table)
    } finally {
      await database.cleanup()
    }
  })

  test('binds locks to the manager running the transaction on a second database', async ({
    assert,
  }) => {
    const metropolis = await testDatabase()
    const gotham = await testDatabase()
    const receivers = new WeakMap<Trx, TransactionManager>()
    const { run, lockRow } = TransactionManager.prototype
    const runSpy = mock.method(
      TransactionManager.prototype,
      'run',
      function (this: TransactionManager, callback: (trx: Trx) => Promise<unknown>) {
        return run.call(this, (trx) => {
          receivers.set(trx, this)
          return callback(trx)
        })
      }
    )
    const lockSpy = mock.method(
      TransactionManager.prototype,
      'lockRow',
      async function (this: TransactionManager, trx: Trx, table: string, id: number | string) {
        assert.strictEqual(this, receivers.get(trx), 'use the manager that opened this transaction')
        await lockRow.call(this, trx, table, id)
      }
    )
    try {
      const runner = createKitRunner(metropolis.db)
      await createLockRow(gotham.db)
      await runner.transaction(gotham.db, (trx) => runner.lockRow(trx, LOCK_TABLE, 1))
      assert.equal(lockSpy.mock.callCount(), 1)
    } finally {
      lockSpy.mock.restore()
      runSpy.mock.restore()
      await gotham.cleanup()
      await metropolis.cleanup()
    }
  })

  test('SQLite: the lock row is required and a busy writer retries until the lock frees', async ({
    assert,
  }) => {
    const patient = await testDatabase()
    const runner = createKitRunner(patient.db)
    try {
      if (patient.engine !== 'sqlite') {
        assert.isTrue(true)
        return
      }
      await assert.rejects(
        () => runner.transaction(patient.db, async () => {}),
        /transaction lock is missing/
      )
      await createLockRow(patient.db)
      await patient.db.from(LOCK_TABLE).delete()
      await assert.rejects(
        () => runner.transaction(patient.db, async () => {}),
        /lock row is missing/
      )
      await patient.db.table(LOCK_TABLE).insert({ id: 1, version: 0 })
      await assert.rejects(
        () => patient.db.transaction((trx) => runner.lockRow(trx, LOCK_TABLE, 1)),
        /requires a transaction from TransactionManager.run/
      )
      const table = `probe_${patient.suffix}`
      await patient.db.connection().schema.createTable(table, (t) => {
        t.increments('id')
        t.integer('n')
      })
      await patient.db.table(table).insert({ id: 1, n: 0 })
      const bump = (db: typeof patient.db, holdMs: number) =>
        runner.transaction(db, async (trx) => {
          const row = await trx.from(table).where('id', 1).first()
          await new Promise((resolve) => setTimeout(resolve, holdMs))
          await trx
            .from(table)
            .where('id', 1)
            .update({ n: row.n + 1 })
        })
      const first = bump(patient.db, 150)
      await new Promise((resolve) => setTimeout(resolve, 30))
      const started = performance.now()
      await bump(patient.db, 0)
      const elapsed = performance.now() - started
      assert.isAbove(elapsed, 50)
      // Without the busy handler off, the second writer waits inside SQLite for the full timeout.
      assert.isBelow(elapsed, 2000)
      await first
      const row = await patient.db.from(table).where('id', 1).first()
      assert.equal(row.n, 2)
    } finally {
      await patient.cleanup()
    }
  })

  test('MySQL: the connection must run in UTC', async ({ assert }) => {
    const database = await testDatabase({ timezone: 'local' })
    const runner = createKitRunner(database.db)
    try {
      if (database.engine !== 'mysql') {
        assert.isTrue(true)
        return
      }
      await assert.rejects(() => runner.transaction(database.db, async () => {}), /timezone: 'Z'/)
    } finally {
      await database.cleanup()
    }
  })
})
