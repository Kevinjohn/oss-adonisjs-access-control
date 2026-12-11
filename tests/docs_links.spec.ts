import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { test } from '@japa/runner'
import { repoRoot, trackedMarkdown } from './helpers/tracked_markdown.ts'

/** Tracked Markdown outside dependencies; ignored local notes are not published. */
function trackedDocuments(): string[] {
  // The changelog records renamed files, so its old paths are history, not links.
  return trackedMarkdown(['**/*.md']).filter((name) => name !== 'CHANGELOG.md')
}

test('every relative Markdown link points at a tracked path', async ({ assert }) => {
  const broken: string[] = []
  const listed = spawnSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
  if (listed.status !== 0) throw new Error(listed.stderr)
  const paths = listed.stdout.split('\0').filter(Boolean)
  const tracked = new Set(paths)
  let checked = 0
  for (const document of trackedDocuments()) {
    const source = await readFile(join(repoRoot, document), 'utf8')
    const text = source.replace(/```[\s\S]*?```/g, '')
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:[a-z][a-z\d+.-]*:|#)/i.test(target)) continue
      const path = decodeURIComponent(target.split('#')[0])
      checked++
      const resolved = posix.normalize(posix.join(posix.dirname(document), path)).replace(/\/$/, '')
      const trackedTarget =
        tracked.has(resolved) || paths.some((name) => name.startsWith(`${resolved}/`))
      if (!existsSync(join(repoRoot, dirname(document), path)) || !trackedTarget)
        broken.push(`${document}: ${target}`)
    }
  }
  assert.isAbove(checked, 0)
  assert.deepEqual(broken, [])
})

test('site Markdown links avoid source paths that VitePress rewrites', async ({ assert }) => {
  const config = await readFile(join(repoRoot, 'docs/.vitepress/config.mts'), 'utf8')
  const rewrites = config.match(/rewrites: \{([^}]*)\}/)?.[1] ?? ''
  const rewritten = new Set(
    [...rewrites.matchAll(/'([^']+)':/g)].map(([, source]) => `docs/${source}`)
  )
  assert.isAbove(rewritten.size, 0)

  const broken: string[] = []
  for (const document of trackedMarkdown(['docs/**/*.md'])) {
    if (document.startsWith('docs/maintainers/')) continue
    const source = await readFile(join(repoRoot, document), 'utf8')
    const text = source.replace(/```[\s\S]*?```/g, '')
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:[a-z][a-z\d+.-]*:|#)/i.test(target)) continue
      const path = decodeURIComponent(target.split('#')[0])
      const linked = posix.normalize(posix.join(posix.dirname(document), path))
      if (rewritten.has(linked)) broken.push(`${document}: ${target}`)
    }
  }
  assert.deepEqual(broken, [])
})

test('every link to this repository on main points at a tracked path', async ({ assert }) => {
  const listed = spawnSync('git', ['ls-files', '-z'], { cwd: repoRoot, encoding: 'utf8' })
  if (listed.status !== 0) throw new Error(listed.stderr)
  const paths = listed.stdout.split('\0').filter(Boolean)
  const broken: string[] = []
  let checked = 0
  // The changelog's links are live too, so it is checked here.
  for (const document of trackedMarkdown(['**/*.md'])) {
    const source = await readFile(join(repoRoot, document), 'utf8')
    const links = source.matchAll(
      /github\.com\/Kevinjohn\/oss-adonisjs-access-control\/(?:blob|tree)\/main\/([^)\s#]+)/g
    )
    for (const [, path] of links) {
      checked++
      const target = decodeURIComponent(path).replace(/\/$/, '')
      if (!paths.some((name) => name === target || name.startsWith(`${target}/`)))
        broken.push(`${document}: ${path}`)
    }
  }
  assert.isAbove(checked, 0)
  assert.deepEqual(broken, [])
})

/** GitHub's heading anchors: lowercase, punctuation dropped, spaces as hyphens. */
async function headingAnchors(document: string): Promise<Set<string>> {
  const source = await readFile(join(repoRoot, document), 'utf8')
  const headings = source.replace(/```[\s\S]*?```/g, '').matchAll(/^#{1,6} (.+)$/gm)
  return new Set(
    [...headings].map(([, heading]) =>
      heading
        .toLowerCase()
        .replace(/[^\p{L}\p{N} _-]/gu, '')
        .replace(/ /g, '-')
    )
  )
}

test('every anchor in a relative Markdown link names a heading', async ({ assert }) => {
  const broken: string[] = []
  let checked = 0
  for (const document of trackedDocuments()) {
    const source = await readFile(join(repoRoot, document), 'utf8')
    const text = source.replace(/```[\s\S]*?```/g, '')
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^[a-z][a-z\d+.-]*:/i.test(target) || !target.includes('#')) continue
      const [path, anchor] = target.split('#')
      const linked = path ? posix.join(posix.dirname(document), path) : document
      if (!linked.endsWith('.md') || !existsSync(join(repoRoot, linked))) continue
      checked++
      const anchors = await headingAnchors(linked)
      if (!anchors.has(decodeURIComponent(anchor))) broken.push(`${document}: ${target}`)
    }
  }
  assert.isAbove(checked, 0)
  assert.deepEqual(broken, [])
})

/** The guide pages the specification names (sections 14 and 17.3), as site routes. */
export const guidePages = [
  '/guide/setup',
  '/guide/roles',
  '/guide/rules',
  '/guide/memberships',
  '/guide/bouncer',
  '/guide/account-kit',
  '/guide/client',
  '/guide/changing-roles',
  '/guide/adopting',
]

test('guide navigation points to existing guide pages and sections', async ({ assert }) => {
  const navigation = await readFile(join(repoRoot, 'docs/.vitepress/navigation.ts'), 'utf8')
  const links = [...navigation.matchAll(/link:\s*'([^']+)'/g)].map(([, link]) => link)
  const guideLinks = links.filter((link) => link.startsWith('/guide/'))
  const missing: string[] = []

  for (const link of guideLinks) {
    const [route, anchor] = link.split('#')
    const document = `docs${route}.md`
    if (!existsSync(join(repoRoot, document))) {
      missing.push(link)
      continue
    }
    const anchors = await headingAnchors(document)
    if (anchor && !anchors.has(anchor)) missing.push(link)
  }

  // Each guide page is listed in the navigation once it exists; the docs milestone adds them all.
  for (const page of guidePages) {
    if (existsSync(join(repoRoot, `docs${page}.md`))) assert.include(guideLinks, page)
  }
  assert.deepEqual(missing, [])
})

/** Paths in the npm tarball; Markdown there is read without the rest of the repository. */
function packedFiles(): Set<string> {
  const packed = spawnSync('pnpm', ['pack', '--dry-run', '--json'], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  if (packed.status !== 0) throw new Error(packed.stderr)
  return new Set(JSON.parse(packed.stdout).files.map((file: { path: string }) => file.path))
}

test('relative links in packed Markdown stay inside the package', async ({ assert }) => {
  const files = packedFiles()
  const broken: string[] = []
  // npm rewrites the README's relative links to the repository, so only other files count.
  for (const document of [...files].filter((f) => f.endsWith('.md') && f !== 'README.md')) {
    const source = await readFile(join(repoRoot, document), 'utf8')
    // Docs images are left out of the package; npm readers do not render them.
    const text = source.replace(/```[\s\S]*?```/g, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:[a-z][a-z\d+.-]*:|#)/i.test(target)) continue
      const path = posix.normalize(posix.join(posix.dirname(document), target.split('#')[0]))
      if (!files.has(path) && ![...files].some((file) => file.startsWith(`${path}/`)))
        broken.push(`${document}: ${target}`)
    }
  }
  assert.deepEqual(broken, [])
})

test('every guide page from the specification exists and is in the sidebar', async ({ assert }) => {
  const pages = [
    'setup',
    'roles',
    'rules',
    'memberships',
    'bouncer',
    'account-kit',
    'client',
    'changing-roles',
    'adopting',
  ]
  const navigation = await readFile(join(repoRoot, 'docs/.vitepress/navigation.ts'), 'utf8')
  const index = await readFile(join(repoRoot, 'docs/README.md'), 'utf8')
  for (const page of pages) {
    assert.isTrue(existsSync(join(repoRoot, `docs/guide/${page}.md`)), page)
    assert.include(navigation, `'/guide/${page}'`)
    assert.include(index, `guide/${page}.md`)
  }
  assert.isTrue(existsSync(join(repoRoot, 'docs/reference/errors.md')))
  assert.include(navigation, "'/reference/errors'")
})
