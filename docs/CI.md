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
the installed `node_modules/.bin` and `node_modules/.pnpm` directories. In each disposable
workspace, `verifyDepsBeforeRun: false` tells pnpm 12 to use the copied dependencies without
running an install at script startup. Both launches use a deliberately different `storeDir`
and check that pnpm leaves it unused and preserves the copied modules directory. The child
inherits only `PATH` from the parent and receives fixture-specific settings for its ports and
telemetry. The fixture uses the existing pnpm, Node and system `cp` tools with no new
dependencies or licence changes. See the [pnpm pre-run check documentation](https://pnpm.io/settings/build#verifydepsbeforerun).

On the dedicated CI runner, `.github/ci/test-local-supabase.sh` starts a fresh local stack,
keeps it running through the browser suite and stops it on exit. Startup and shutdown output
are suppressed because the CLI can display local credentials. `pnpm test:db` applies the
versioned migrations and runs the RLS suite against the local database. The Playwright suite
starts the web and worker servers from its committed configuration.

## Formatting diagnostics

After `pnpm lint` fails, the workspace job uses the installed, lockfile-pinned Prettier
(MIT) to compare eligible files in memory. It reports up to three locations per file and
20 locations across the run. Each location includes a safe tracked path, the input line
number and a fixed formatting hint. After a wrap or insertion it looks for an
unchanged line within a combined 16-line lookahead. The line must occur once in
each version of the whole file, and the following line must be nonblank and match
after trimming surrounding whitespace. If those checks cannot establish alignment,
it stops reporting locations for that file after the first line of the changed
region. The lint step retains its failing result.

From the repository root, use the installed formatter. The `--no-editorconfig` flag
matches the diagnostic's configuration discovery for a file.

```bash
pnpm install --frozen-lockfile
node .github/ci/format-diagnostics.mjs
pnpm exec prettier --no-editorconfig --check -- path/to/file.ts
pnpm exec prettier --no-editorconfig --write -- path/to/file.ts
pnpm lint
```

The diagnostic validates the root `.prettierrc.json` as a JSON object before asking
Prettier to resolve settings. It reports that diagnostics are unavailable for invalid
configuration, external config references or plugins declared at the root or in an
override. It uses the root `.gitignore` and `.prettierignore` and disables EditorConfig
discovery to avoid reading unchecked configuration files. The pinned Prettier defaults
supply two-space indentation, LF line endings and a final newline, matching the root
`.editorconfig` for eligible files. The normal `pnpm lint` command still uses EditorConfig.
The diagnostic considers supported tracked paths under `apps/`, `packages/` (including
`packages/signing/`) and `scripts/` first, excluding Markdown from this priority group.
Other paths follow in Git index order. It skips ignored files, links, unsafe paths,
unsupported file types, invalid UTF-8 and files Prettier cannot parse. The Git index
listing has a five-second timeout and a 512 KiB subprocess buffer. The diagnostic
checks eligibility for up to 4,000 paths. Only unignored regular files with an inferred
parser that fit the remaining byte budget count toward the 2,000 formatter candidates.
The diagnostic reads up to 16 MiB of candidate files, with a 256 KiB limit per file
and a one-minute CI timeout. Standard output contains locations and fixed hints or a
fixed status message.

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
