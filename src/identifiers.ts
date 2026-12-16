import type { KeyType } from './types.ts'

/** A plain SQL identifier: letters, digits and underscores, not starting with a digit. */
export const sqlIdentifierPattern = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Supported key types for model identifiers. */
export const keyTypes = ['integer', 'string', 'uuid'] as const satisfies readonly KeyType[]

export function isSqlIdentifier(value: unknown): value is string {
  return typeof value === 'string' && sqlIdentifierPattern.test(value)
}
