# Releasing

1. On a branch, bump `version` in `package.json` and turn `## Unreleased` into
   `## <version> - <YYYY-MM-DD>` (add a new empty `## Unreleased` above it).
2. Update the `README.md` and `README-AGENTS.md` install commands, asset filename and release-note
   link to that exact version. To move to another Account Kit release, run
   `pnpm bump:account-kit <version>`: it rewrites the URL, exact peer and lockfile entries together
   and lists any line still naming the old version. If interrupted, rerun the same command;
   it resumes the checked plan in `tmp/account-kit-bump-plan.json` and refuses planned files
   changed independently. Run only one bump at a time, and keep planned files free of
   outside edits while it runs. A rerun checks complete file contents before resuming;
   it does not merge manual edits into planned files. An Access Control version bump does not select
   a new Account Kit release automatically.
3. If the release adds a migration stub, add its `{ name, bodySha256 }` entry to
   `stubs/make/migration/released.json` and a `### Migrations` subsection to the changelog. Hash the exact bytes after the first line
   (the stub destination directive), including the following blank line.
4. Merge the PR once its review is complete and every check on its head has passed.
5. Before dispatching `release`, run the Code Conventions `release-readiness.yml` workflow on
   `main`. Set its `candidates` input to `oss-adonisjs-access-control`, or to the comma-separated
   repository slugs for the complete release set. Add optional unpublished-consumer proposals in
   `proposals`. Wait for the workflow to succeed. No cross-repository secret is needed; the gate
   fetches and verifies the public build-provenance-attested evidence bundle automatically.
6. Run Actions → release → Run workflow on `main` and set the required numeric `readiness_run`
   input to the successful readiness run ID. The release workflow reuses the exact candidate archive
   from that run and verifies the tag and release asset; it does not repack a different candidate.
   Publishing and tagging stay owner actions.

The release is a GitHub prerelease with the tarball attached; its notes
carry the install command and the SHA-256. `pnpm release` runs the package gate locally.
After publication, follow the release verification steps in [verification](verification.md).
After every candidate in the release set is published, update the version index in
`oss-adonisjs-repos`, then run `pnpm verify:published <evidence-directory>` from Code Conventions.
See the [release candidate verification
procedure](https://github.com/Kevinjohn/oss-adonisjs-code-conventions#verify-a-release-candidate).
