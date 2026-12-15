# Continuous verification

GitHub Actions runs `verify` on pull requests and on pushes to `main` and `milestone/**`.
The workflow has read-only repository access. It uses the pull request merge checkout, leaves
checkout credentials out of the working copy, and requires no GitHub repository secrets or hosted
Supabase project. Model evaluations remain a separate command.

## Workspace, database and browser checks

CI uses Node 24.23.0 and the exact pnpm version in `package.json`. The frozen lockfile determines
workspace dependency versions, including the Supabase CLI and Playwright browser revisions.
Run the checks from the repository root with Docker running and local Supabase available.

```bash
set -o pipefail
pnpm install --frozen-lockfile
pnpm licenses list --recursive --include-workspace-root --json |
  python3 .github/ci/check_licenses.py npm
pnpm lint
pnpm typecheck
pnpm test
pnpm test:db
pnpm exec playwright install --with-deps chromium
pnpm test:e2e
```

`pnpm test` checks the milestone layout in `docs/tasks/`. The uppercase task ID in
`M<n>/M<n>-T<nn>-<slug>.md` must start the task heading, and the template's `Field | Value`
table must contain one matching `Milestone` row. Under `## Tasks` in `docs/tasks/STATUS.md`,
the first column, `Task`, of each milestone table row must contain one relative link labeled
with the uppercase task ID. A matching pair of single or double asterisks or underscores may
wrap the link or its label. A pair of single backticks may wrap the label. Each link must
resolve to its task file. The check skips fenced blocks and block HTML comments and reads
only the first column of each ledger row.

The development trace test launches both the root and web package development commands from
disposable workspaces. Its dependency copy skips `node_modules/.vitest-cache` before traversal,
keeps pnpm's relative links and hard-links installed files for offline use. The copy requires
the installed `node_modules/.bin` and `node_modules/.pnpm` directories. The fixture uses the
existing Node and system `cp` tools with no configuration, dependency or licence changes.

On the dedicated CI runner, `.github/ci/test-local-supabase.sh` starts a fresh local stack,
keeps it running through the browser suite and stops it on exit. Startup and shutdown output
are suppressed because the CLI can display local credentials. `pnpm test:db` applies the
versioned migrations and runs the RLS suite against the local database. The Playwright suite
starts the web and worker servers from its committed configuration.

## Investor data and licences

`verify` calls the existing `investor-db` workflow with Python 3.12.16. On Linux x86-64,
`bash .github/ci/verify-investors.sh` installs the validator's pinned, hash-checked wheels in
a fresh virtual environment, checks that they satisfy the validator's requirements and runs
both the data validator and its self-tests.

The licence gate examines declared metadata for installed direct and transitive dependencies,
including npm development and optional dependencies present on the Linux runner. Review
platform-specific packages absent from the runner and any bundled code when the dependency
changes. Missing or unapproved declarations fail the gate. Review additions to
`.github/ci/allowed-licenses.txt` against [the licence decision](decisions/0001-licences.md)
and record copyleft or unusual dependencies in the pull request. Review composite declarations
before allowing an expression. When updating a Python requirement, update the corresponding
pins and wheel hashes in `.github/ci/investor-requirements.txt` and rerun the investor job.

## Secret checks

On Linux x86-64, `bash .github/ci/scan-secrets.sh` verifies the Gitleaks 8.30.1 archive against
its pinned SHA-256 digest. It scans the available Git history with redacted output and checks
for tracked `.env*` files other than `.env.example`. Use a full clone for the history scan.
Each run first verifies detection with a temporary repository where a synthetic match is
committed and then removed. The fixture value stays out of the verification logs.
