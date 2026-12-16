// Locates a package's root directory by walking up from a module path to its package.json.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { RuntimeException } from '@adonisjs/core/exceptions'

/** The parsed `package.json` of `packageName`, walking up from `from`. */
export function readPackageManifest(from: string, packageName: string): Record<string, unknown> {
  let directory = from
  for (;;) {
    const file = join(directory, 'package.json')
    if (existsSync(file)) {
      try {
        const manifest: Record<string, unknown> = JSON.parse(readFileSync(file, 'utf8'))
        if (manifest.name === packageName) return manifest
      } catch (cause) {
        // A manifest that cannot be read or parsed may be the one sought: never skip past it.
        throw new RuntimeException(`${packageName}: cannot read ${file}`, { cause })
      }
    }
    const parent = dirname(directory)
    if (parent === directory)
      throw new RuntimeException(`${packageName}: package root not found from ${from}`)
    directory = parent
  }
}
