# M2-T98 Locate formatting failures without logging source text

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T98-format-diagnostics |
| Base | milestone/M2 |
| Depends on | T91 |
| Requirements | ADM-2 |
| Security-sensitive | yes |

## Goal

Give contributors who only have hosted checks useful formatting diagnostics. M2-T89, T94 and T97 all required repeated full checkouts because Prettier reports only a filename.

## Scope

A narrow diagnostic script and tests under scripts/ or .github/ci/, docs/CI.md and one failure-only step in the read-only verify workspace job. No changes to lint, ignore rules, permissions, actions, package manifests, lockfiles, test gates, deployment or runtime code.

Follow the [architecture](../../ARCHITECTURE.md), [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer) and [product requirements](../../PRODUCT.md). Do not edit applied migrations, unrelated code, reviews or the build ledger.

## Acceptance criteria

- [ ] Keep pnpm lint exactly as it is and always preserve its failure. On a lint failure only, use the installed locked Prettier with repository settings to report a bounded list of failing file locations and line numbers with concise whitespace or line-wrap guidance. Never write or upload formatted files. Never print source text, string literals, environment variables, raw errors or arbitrary paths. Limit checks to safe tracked source paths, exclude links and ignored files, and cap diagnostic work. No network requests or new dependencies.
- [ ] Test representative line wrapping, indentation, unchanged content, ignored paths, unsafe filenames, symlinks and malformed source. Verify safe diagnostic redaction and preservation of lint failure. Document use of the same local formatter. Keep the normal green CI path unchanged.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. No live model calls, real data or credential output.
- [ ] Document changed behavior, configuration and dependencies including licensing.

## Log

- todo — Repeated format-only retries in hosted checks. Make formatting errors actionable without exposing file contents.

- in_progress — Assigned safe line diagnostics after lint failure only. Keep existing checks and original nonzero exit.

- in_review — PR #172 at f25337d. Hosted run 49466761681 passed. Fresh independent review assigned.

- changes_requested — Validate the root formatter configuration as data before using the resolver.

- changes_requested — Fix 1 assigned. Reject external configuration references and plugins before loading them. Add regression coverage without running external code.

- in_review — PR #172 at c187752. Hosted run 49468914063 passed. Round 2 assigned for configuration validation and diagnostic safety.

- changes_requested — Automatic nested EditorConfig discovery can read files outside diagnostic bounds.

- changes_requested — Fix 2 assigned. Disable EditorConfig discovery in diagnostics and keep repository defaults for eligible paths. Cover nested links and oversized files. Leave pnpm lint unchanged.

- in_review — PR #172 at 7c6f0b6. Hosted run 49470836177 passed. Round 3 assigned for disabled EditorConfig discovery.

- in_review — APPROVE. Hosted run 49470836177 passed. Round 3 verified the diagnostic limits. The merged workflow preserves T96 holder races and read-only permissions.

- done — PR #172 squash-merged at c42a3a4. Round 3 verified the diagnostic limits. The merged workflow preserves T96 holder races and read-only permissions.
