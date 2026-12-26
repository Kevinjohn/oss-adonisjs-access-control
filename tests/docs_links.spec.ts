import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { pathToFileURL } from 'node:url'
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

test('siteHref maps Markdown links to Astro routes before the static build moves section pages', async ({
  assert,
}) => {
  const { siteHref } = await import(pathToFileURL(join(repoRoot, 'docs/src/site.mjs')).href)
  assert.equal(
    siteHref('guide/setup.md', '../reference/README.md#supported-package-imports'),
    '/oss-adonisjs-access-control/reference.html#supported-package-imports'
  )
  assert.equal(
    siteHref('guide/setup.md', './roles.md#roles'),
    '/oss-adonisjs-access-control/guide/roles.html#roles'
  )
})

test('siteHref distinguishes Pages links, repository files and external destinations', async ({
  assert,
}) => {
  const { siteHref } = await import(pathToFileURL(join(repoRoot, 'docs/src/site.mjs')).href)
  const base = '/oss-adonisjs-access-control/'
  const repository = 'https://github.com/Kevinjohn/oss-adonisjs-access-control/blob/main/'
  const fromGuide = (href: string) => siteHref('guide/setup.md', href)
  assert.equal(fromGuide('../'), base)
  assert.equal(fromGuide('../README.md'), base)
  assert.equal(fromGuide('#what-configure-does'), '#what-configure-does')
  assert.equal(fromGuide('https://adonisjs.com/'), 'https://adonisjs.com/')
  assert.equal(fromGuide('../../README.md'), repository + 'README.md')
  assert.equal(
    fromGuide('../maintainers/verification.md#consumer-process-cleanup'),
    repository + 'docs/maintainers/verification.md#consumer-process-cleanup'
  )
  assert.equal(fromGuide(base + 'favicon.svg'), base + 'favicon.svg')
  assert.equal(
    fromGuide('https://kevinjohn.github.io' + base + 'reference/api/'),
    base + 'reference/api.html'
  )
})

test('canonical URLs distinguish the API index, its index module and ordinary guide pages', async ({
  assert,
}) => {
  const { pageId, publicUrl } = await import(
    pathToFileURL(join(repoRoot, 'docs/src/site.mjs')).href
  )
  const home = 'https://kevinjohn.github.io/oss-adonisjs-access-control/'
  assert.equal(publicUrl({ id: '', filePath: 'README.md' }), home)
  for (const [filePath, expected] of [
    ['reference/README.md', 'reference/'],
    ['reference/api/index.md', 'reference/api/'],
    ['reference/api/index/index.md', 'reference/api/index/'],
    ['guide/roles.md', 'guide/roles.html'],
  ] as const) {
    assert.equal(publicUrl({ id: pageId(filePath), filePath }), home + expected)
  }
  assert.notEqual(pageId('reference/api/index.md'), pageId('reference/api/index/index.md'))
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

test('sidebar entries point to existing guide pages', async ({ assert }) => {
  const navigation = await readFile(join(repoRoot, 'docs/src/sidebar.mjs'), 'utf8')
  const guideLinks = [...navigation.matchAll(/"?slug"?\s*:\s*["']([^"']+)["']/g)].map(
    ([, slug]) => slug
  )
  const missing: string[] = []

  for (const slug of guideLinks) {
    if (slug === 'reference/api') continue
    const candidates = [`docs/${slug}.md`, `docs/${slug}/index.md`, `docs/${slug}/README.md`]
    if (!candidates.some((document) => existsSync(join(repoRoot, document)))) missing.push(slug)
  }

  for (const page of guidePages) {
    const slug = page.slice(1)
    if (existsSync(join(repoRoot, `docs/${slug}.md`))) assert.include(guideLinks, slug)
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
  const navigation = await readFile(join(repoRoot, 'docs/src/sidebar.mjs'), 'utf8')
  const index = await readFile(join(repoRoot, 'docs/README.md'), 'utf8')
  const slugs = [...navigation.matchAll(/"?slug"?\s*:\s*["']([^"']+)["']/g)].map(([, slug]) => slug)
  for (const page of pages) {
    assert.isTrue(existsSync(join(repoRoot, `docs/guide/${page}.md`)), page)
    assert.include(slugs, `guide/${page}`)
    assert.include(index, `guide/${page}.md`)
  }
  assert.isTrue(existsSync(join(repoRoot, 'docs/reference/errors.md')))
  assert.include(slugs, 'reference/errors')
})
