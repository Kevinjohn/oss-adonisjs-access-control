import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from '@japa/runner'
import { repoRoot } from '../helpers/tracked_markdown.ts'

async function packageManager(path: string): Promise<unknown> {
  return JSON.parse(await readFile(join(repoRoot, path), 'utf8')).packageManager
}

test('the example consumer pins the same pnpm as the package, so its lockfile is written by that version', async ({
  assert,
}) => {
  const pinned = await packageManager('package.json')
  assert.match(String(pinned), /^pnpm@\d+\.\d+\.\d+$/)
  assert.equal(await packageManager('examples/consumer/package.json'), pinned)
})
