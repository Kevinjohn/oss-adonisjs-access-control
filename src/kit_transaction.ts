// Account Kit owns SQLite write serialization, MySQL isolation and transaction cleanup.
import type { Database } from '@adonisjs/lucid/database'
import {
  readTimestamp,
  sqlTimestamp,
  TransactionManager,
} from '@kevinjohn/adonisjs-account-kit/transaction'
import { DateTime } from 'luxon'
import type { TransactionRunner, Trx } from './types.ts'

export type KitRunner = TransactionRunner

export { readTimestamp, sqlTimestamp }

/** Adapts Account Kit's database-bound transaction manager to the attach contract. */
export function createKitRunner(db: Database): KitRunner {
  const transactions = new TransactionManager(db)
  const activeManagers = new WeakMap<Trx, TransactionManager>()
  return {
    source: 'account-kit',
    /**
     * Runs `callback` in a transaction from the kit runner for `database`.
     *
     * @throws {AggregateError} When work and cleanup both fail, or multiple cleanup steps fail in a transaction from the kit runner.
     */
    transaction(database, callback) {
      const manager = database === db ? transactions : new TransactionManager(database)
      return manager.run(async (trx) => {
        activeManagers.set(trx, manager)
        try {
          return await callback(trx)
        } finally {
          activeManagers.delete(trx)
        }
      })
    },
    lockRow(trx, table, id) {
      // For caller-owned transactions, Account Kit verifies the supplied transaction directly.
      return (activeManagers.get(trx) ?? transactions).lockRow(trx, table, id)
    },
    sqlTimestamp(client, at = DateTime.utc()) {
      return sqlTimestamp(client, at)
    },
    readTimestamp,
  }
}
