# Verification

Use Node.js 24 (24.11.1 or later) and the pnpm version pinned in `package.json`. Run the repository scripts so the
same flags apply locally and in CI:

```sh
pnpm check
pnpm check --full
```

The quick profile checks formatting, lint, types, SQLite tests, the build and built exports. The
full profile adds PostgreSQL, MySQL, coverage, the docs build and the packed SQLite consumer.
`bin/check_profiles.ts` defines the steps. `pnpm check:changed [base]` selects checks while
working; it does not replace the full gate.

`pnpm test:pg` starts a disposable PostgreSQL 16 cluster through `bin/pg.sh`. Set `DB_PORT` to an
unused port when another local cluster is running. For an existing server, set `DB_CLIENT=pg`,
`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` and `DB_DATABASE`, then run `pnpm quick:test`.
`pnpm test:mysql` runs the suite with `DB_CLIENT=mysql2` against the `DB_*` server.

For documentation changes, `pnpm docs:build` checks the Astro Starlight site and generated API pages.
The documentation specs verify exact tracked Markdown paths, heading anchors, navigation and
links in packed Markdown. Before dispatching the release workflow, run Code Conventions
`release-readiness.yml` on `main`, wait for success, and supply its numeric run ID as
`readiness_run`. The package workflow also requires the exact main-commit `checks.yml` run before
starting the [tag, changelog and archive gate](releasing.md); it reuses the prepared archive and
verifies the release asset.

## Consumer process cleanup

The packed consumer harness applies a 10-minute timeout to each command. On timeout or the first
SIGINT/SIGTERM, it sends TERM to the command's owned process group, waits up to five seconds,
sends KILL if the group remains, and waits up to five more seconds for reap. A second signal
escalates the active owned group; the first interrupt determines exit status 130 or 143.

With `CONSUMER_PG_EXTERNAL=1`, the harness leaves the externally provided PostgreSQL service
running and only drops its own uniquely named schema.

## SQLite composition

`examples/consumer/tests/functional/transaction_composition.spec.ts` runs membership operations
inside Account Kit's `authentication.withCurrent` with the callback's `trx`, against real
registry sessions, and checks commit, rollback, retry, post-commit failure, revocation order and
the nesting refusal (cases C01 to C11). `transaction_observer.ts` in `tests/helpers/` records the
Knex-dispatched statements of each attempt without SQL text or bindings. Run it with
`pnpm test:consumer --profile=floor --database=sqlite --package=<archive>`; the PostgreSQL profile
skips the group.

Verified with Account Kit 0.3.1, Node 24.22.2 and pnpm 11.23.0 (Lucid 22.4.2, Knex 3.3.0,
better-sqlite3 13.0.3). The tested model is one application process, one SQLite database file and
a pool of one connection (`min: 1, max: 1`, `acquireTimeoutMillis: 5000`) in WAL mode with
`synchronous = FULL`, foreign keys on and `busy_timeout = 1000`. A single connection cannot show
writer contention, and no PostgreSQL or MySQL claim follows from it. For each profile the runner
keeps the consumer lockfile (`<profile>_consumer-pnpm-lock.yaml`) and the
`pnpm list --depth Infinity --json` graph (`<profile>_consumer-dependency-graph.json`) in the run
directory, and records the lockfile SHA-256 and the graph file name in that profile's
`results.json` entries.

## Release verification

After each release is published, install the advertised README tarball in a fresh AdonisJS 7 app
with Account Kit, run `configure`, migrate, run `node ace access-control:doctor` (expect exit 0)
and one scoped request with a Bouncer check. Record the result below.

No post-release install check is recorded for 0.1.1, 0.1.2 or 0.1.4 to 0.2.3. For those releases
the only evidence is the `release` workflow run on the tagged commit (Actions → release).

| Version | Date       | Outcome                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1.0   | 2026-11-06 | PASS. Release run 42174380257 on 2e05912 (checks on SQLite, PostgreSQL and MySQL, compat floor and latest, package, release). Asset `kevinjohn-adonisjs-access-control-0.1.0.tgz` downloaded with `gh release download` (unauthenticated URLs return 404 while the repository is private), SHA-256 `d779229f95e08899652d09ce152ca93f69138c2074ee4df4caeba285033a06f2` as in the notes. Installed from the tarball in a fresh copy of `examples/consumer` with Account Kit 0.3.0 on SQLite: `configure --scope-table=teams` published `access_control_create_memberships`, `migration:run` and `access-control:doctor --json` (exit 0) passed, and the app's 11 functional tests passed (scoped requests with Bouncer checks, doctor through ace). `pnpm test:consumer --database=sqlite --package=<asset>` PASS floor and latest. |
| 0.1.3   | 2026-11-07 | PASS. Release run 42411281423 on d649424. Asset `kevinjohn-adonisjs-access-control-0.1.3.tgz` downloaded with `gh release download`, SHA-256 `7077a907152184e4339b2acc0927ef0d52262cd63e0ec08ee69e89930f327a75` as in the notes. `pnpm test:consumer --database=sqlite --package=<asset>` PASS floor and latest. The starter examples sandbox installed the same release in its API, Hypermedia and Inertia React apps, where configure, migration, `access-control:doctor` and the scoped Bouncer tests passed.                                                                                                                                                                                                                                                                                                                  |
| 0.3.0   | 2026-11-21 | Post-release install check not recorded. Release run 44964010856 on 228f5b6 passed checks on SQLite, PostgreSQL and MySQL, compat min and latest peers, the packed consumer at floor and latest on SQLite and PostgreSQL, package and release.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 0.3.1   | 2026-11-22 | Post-release install check not recorded. Release run 45051252579 on c150db9 passed the same jobs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.3.2   | 2026-11-23 | Post-release install check not recorded. Release run 45090769455 on 228231b passed the same jobs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 0.7.0   | 2026-11-30 | PASS. [Release run 46507823214](https://github.com/Kevinjohn/oss-adonisjs-access-control/actions/runs/46507823214) published commit `8eba15ca4c5c1c50f6253fc150b47381d34c7b40`. Verified the downloaded archive SHA-256 `e2b8743b8ee0b68470eb736af2c6f8b0daea7a13849e6a8cba934cea7f38d689` and exact Account Kit 0.13.0 peer. The fresh floor SQLite consumer installed that archive, configured the package, ran 15 migrations and passed all 32 functional tests, including the Ace doctor (exit 0) and scoped requests with Bouncer checks.                                                                                                                                                                                                                                                                                    |
| 0.8.0   | 2026-12-01 | PASS. [Release run 46558809289](https://github.com/Kevinjohn/oss-adonisjs-access-control/actions/runs/46558809289) published commit `942be1a89dd28ebf381cf176ced0c4c3b37ea306`. The downloaded archive matched SHA-256 `000e94900bcf877863c5720e59b7dd2869b20e3b046607858aa090309a6c6f93` and declared the exact Account Kit 0.14.0 peer. The fresh floor SQLite consumer installed and configured the package, ran 15 migrations and passed 32 functional tests, including the Ace doctor (exit 0) and scoped requests with Bouncer checks.                                                                                                                                                                                                                                                                                      |

## Changelog link policy

The default relative-path and heading checks in `tests/docs_links.spec.ts` exclude
`CHANGELOG.md`, because historical relative destinations can age out. The separate check of
GitHub links into this repository's `main` tree still includes the changelog. These checks do
not fetch external URLs.

## Dependency audit assessment

Assessment date: 2026-11-06. This snapshot covers the committed root and `examples/consumer`
lockfiles at `8a65c341bc634e3d35856219151f84d71f41289a`, using Node 24.22.2 and pnpm 11.23.0.
`pnpm audit --json` reports 12 advisory IDs in the root graph and two in the consumer graph: 14
advisory and graph occurrences. No dependency version changes are selected for this snapshot. The
root has no runtime `dependencies`; every finding is on a development or peer path, which does not
assess an installed consumer or establish production safety.

The table preserves each advisory ID; each link holds the advisory's affected conditions and
remediation details. A tooling path is not proof that every use is unreachable.

| Advisory                                                                 | Resolved package   | Graph and parent path                                                                | Outcome                                                                         |
| ------------------------------------------------------------------------ | ------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99) | `esbuild@0.21.5`   | Root: VitePress → Vite → esbuild (also via plugin-vue)                               | Deferred: keep the stable documentation toolchain.                              |
| [GHSA-4w7w-66w2-5vf9](https://github.com/advisories/GHSA-4w7w-66w2-5vf9) | `vite@5.4.21`      | Root: VitePress → Vite (also via plugin-vue)                                         | Deferred: keep Vite 5; no major or prerelease migration.                        |
| [GHSA-v6wh-96g9-6wx3](https://github.com/advisories/GHSA-v6wh-96g9-6wx3) | `vite@5.4.21`      | Root: VitePress → Vite (also via plugin-vue)                                         | Deferred: keep Vite 5; no major or prerelease migration.                        |
| [GHSA-698v-4r3x-3vcv](https://github.com/advisories/GHSA-698v-4r3x-3vcv) | `vite@5.4.21`      | Root: VitePress → Vite (also via plugin-vue)                                         | Deferred: keep Vite 5; no major or prerelease migration.                        |
| [GHSA-r825-w8mm-5pxw](https://github.com/advisories/GHSA-r825-w8mm-5pxw) | `vite@5.4.21`      | Root: VitePress → Vite (also via plugin-vue)                                         | Deferred: keep Vite 5; no major or prerelease migration.                        |
| [GHSA-587h-7wmj-h5pm](https://github.com/advisories/GHSA-587h-7wmj-h5pm) | `vite@5.4.21`      | Root: VitePress → Vite (also via plugin-vue)                                         | Deferred: keep Vite 5; no major or prerelease migration.                        |
| [GHSA-9jrq-w75r-8gcw](https://github.com/advisories/GHSA-9jrq-w75r-8gcw) | `vite@5.4.21`      | Root: VitePress → Vite (also via plugin-vue)                                         | Deferred: keep Vite 5; no major or prerelease migration.                        |
| [GHSA-rq7h-c2jc-7f22](https://github.com/advisories/GHSA-rq7h-c2jc-7f22) | `vite@5.4.21`      | Root: VitePress → Vite (also via plugin-vue)                                         | Deferred: keep Vite 5; no major or prerelease migration.                        |
| [GHSA-fx2h-pf6j-xcff](https://github.com/advisories/GHSA-fx2h-pf6j-xcff) | `vite@5.4.21`      | Root: VitePress → Vite (also via plugin-vue)                                         | Deferred: keep Vite 5; no major or prerelease migration.                        |
| [GHSA-gcqx-w48m-w2h4](https://github.com/advisories/GHSA-gcqx-w48m-w2h4) | `deepmerge@4.3.1`  | Root and consumer: Lucid → deepmerge (directly and through Auth and Session)         | Upstream-blocked: no patched release in the audit metadata.                     |
| [GHSA-3g3m-2fjr-6pw4](https://github.com/advisories/GHSA-3g3m-2fjr-6pw4) | `glob@13.0.6`      | Root: c8 → test-exclude → glob                                                       | Retained pending a compatible coverage parent update; no forced major override. |
| [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) | `minimatch@10.2.6` | Root and consumer: Assembler → ts-morph → @ts-morph/common → minimatch, through Core | Retained pending compatible parent updates; no forced major override.           |

Deepmerge has a real dependency path through Lucid; application input and merge usage still
require assessment in the consuming application. The eight Vite 5 findings and the esbuild
finding apply to the documentation development server; keep it on trusted networks and review
each advisory's conditions. They are not closed by calling the dependency a development tool.

### Follow-up register

- Reassess a supported Lucid release when it removes or patches deepmerge.
- Reassess supported ESLint, TypeDoc, ts-morph and coverage parent releases when they adopt
  patched minimatch and glob versions; test their actual file selection.
- Astro Starlight has replaced the VitePress dependency recorded in this snapshot.
  Review the current lockfile before applying these findings to a new release.

This register creates no upstream issue, subscription or scheduled monitoring. Refresh the audit
before a release and replace this section with the new dated snapshot.
