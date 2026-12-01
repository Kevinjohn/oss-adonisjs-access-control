import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { RuntimeException } from '@adonisjs/core/exceptions'

/** The refusal for one named cause; the migration history is left untouched. */
function createMigrationOrderException(cause: string) {
  return new RuntimeException(
    `access-control: migration history cannot be ordered safely: ${cause}. Do not rename applied migrations. Repair the order manually, or pass --migration-directory=<directory> to publish into a directory where the new migrations sort after every existing one, then rerun configure.`
  )
}

/** Verifies the released stub bodies and returns their names in publishing order. */
export async function readReleasedMigrationNames(root: string): Promise<string[]> {
  const directory = join(root, 'make', 'migration')
  const manifest: unknown = JSON.parse(await readFile(join(directory, 'released.json'), 'utf8'))
  if (!Array.isArray(manifest) || manifest.length === 0)
    throw new RuntimeException('access-control: released.json must list the released migrations')

  const names = new Set<string>()
  for (const entry of manifest) {
    const { name, bodySha256 } = (entry ?? {}) as { name?: unknown; bodySha256?: unknown }
    if (typeof name !== 'string' || !/^[a-z0-9_]+$/.test(name) || names.has(name))
      throw new RuntimeException(
        'access-control: released.json contains an invalid or duplicate migration name'
      )
    const filename = `${name}.stub`
    const content = await readFile(join(directory, filename))
    // The destination directive on the first line can change without altering migration DDL.
    const lineEnd = content.indexOf(0x0a)
    const actual = createHash('sha256')
      .update(content.subarray(lineEnd + 1))
      .digest('hex')
    if (lineEnd === -1 || actual !== bodySha256)
      throw new RuntimeException(
        `access-control: the body of ${filename} does not match the SHA-256 in released.json`
      )
    names.add(name)
  }
  return [...names]
}

type MigrationPlanEntry =
  | { existing: true; name: string; filename: string }
  | { existing: false; name: string; filename: string }

/** Plan new files without changing the names of existing migrations. A missing predecessor
 * cannot safely be appended after an already-published successor. New files go beside the
 * last released migration already present, so a nested history stays together. */
export function planMigrations(files: string[], released: string[], now = Date.now()) {
  const existing = files.filter((file) => /\.([cm]?ts|[cm]?js)$/.test(file))
  const isOrderedBefore = (left: string, right: string) =>
    left < right && left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }) < 0
  let timestamp = BigInt(now) - 1n
  for (const filename of existing) {
    const prefix = /^(\d+)_/.exec(basename(filename))?.[1]
    if (prefix && BigInt(prefix) > timestamp) timestamp = BigInt(prefix)
  }
  const plan: MigrationPlanEntry[] = []
  let previous: MigrationPlanEntry | undefined
  for (const name of released) {
    const suffix = `_${name}.ts`
    const matches = existing.filter((file) => basename(file, extname(file)).endsWith(`_${name}`))
    if (matches.length > 1)
      throw createMigrationOrderException(
        `${matches.join(' and ')} both publish the released migration ${name}`
      )
    const found = matches[0]
    if (found) {
      if (previous?.existing === false)
        throw createMigrationOrderException(
          `${found} exists but the released migration ${previous.name} it depends on does not`
        )
      if (previous && !isOrderedBefore(previous.filename, found))
        throw createMigrationOrderException(
          `${found} sorts before ${previous.filename}, which it depends on`
        )
      previous = { name, filename: found, existing: true }
      plan.push(previous)
      continue
    }
    const filename = join(previous ? dirname(previous.filename) : '.', `${++timestamp}${suffix}`)
    // Lucid also supports lexicographic filename sorting. Refuse when an existing migration
    // would run after the generated prerequisite.
    const later = existing.find((file) => !isOrderedBefore(file, filename))
    if (later !== undefined)
      throw createMigrationOrderException(`${later} sorts after the new ${filename}`)
    if (previous && !isOrderedBefore(previous.filename, filename))
      throw createMigrationOrderException(`${previous.filename} sorts after the new ${filename}`)
    previous = { name, filename, existing: false }
    plan.push(previous)
  }
  return plan
}
