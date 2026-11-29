// Account Kit owns SQLite write serialization, MySQL isolation and transaction cleanup.
import type { Database } from '@adonisjs/lucid/database'
import {
  readTimestamp,
  sqlTimestamp,
  TransactionManager,
} from '@kevinjohn/adonisjs-account-kit/transaction'
import { DateTime } from 'luxon'
import type { TransactionRunner } from './types.ts'

export type KitRunner = TransactionRunner

export { readTimestamp, sqlTimestamp }

/** Adapts Account Kit's database-bound transaction manager to the attach contract. */
export function createKitRunner(db: Database): KitRunner {
  const transactions = new TransactionManager(db)
  return {
    source: 'account-kit',
    transaction(database, callback) {
      return (database === db ? transactions : new TransactionManager(database)).run(callback)
    },
    lockRow: transactions.lockRow.bind(transactions),
    sqlTimestamp(client, at = DateTime.utc()) {
      return sqlTimestamp(client, at)
    },
    readTimestamp,
  }
}
