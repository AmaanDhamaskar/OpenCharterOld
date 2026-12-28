# M4-T125 Pin the existing SMTP client for private delivery qualification

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T125-signing-smtp-pin |
| Base | milestone/M4 |
| Depends on | T98, T101, T109 |
| Requirements | SIG-2, SIG-7, SIG-9, SIG-10 |
| Security-sensitive | yes |

## Goal

Apply the unsupported-version branch of the original pin check. Establish whether the existing Nodemailer 10.6.6 release can still receive fixes and identify the work needed before signing delivery can use a supported version.

## Scope

Evidence only in docs/signing-smtp-qualification.md. No manifest, lockfile, workflow or runtime changes. Keep signing delivery disabled. No connections, live sending or real inputs.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify the web and worker manifests and lockfile, the upstream support policy, exact releases, registry, licence and notice evidence and relevant published advisory status using official sources. Distinguish loss of support from any known issue and state any unavailable checks.
- [ ] Record why adding 10.6.6 to the worker is unsuitable, the current web use and the API, configuration, licence, packaging and test work required for qualification. Link primary sources and keep delivery blocked. Select no new release in this task.
- [ ] Identify the follow-up migration, private handler and isolated TLS tests. The original supported-pin implementation and synthetic handler checks are assigned to T152 and T153 before T126.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify the T98 callback behavior before introducing any network path.

- in_progress — Pin the reviewed client for private worker tests and qualify the T98 callback with synthetic inputs. Keep deployment disabled.

- in_progress — Nodemailer v11.4.1 SECURITY.md confirms 10.x is unsupported. Apply the evidence-only branch and leave signing delivery disabled pending T152 and T153.

- in_review — PR #542 at d591218. Hosted run 52367188995 passed. Independent review assigned. Round 1 checks the unsupported-pin evidence and qualification gates.

- changes_requested — Round 1 on PR #542. Round 1 requested the remaining published support and upgrade evidence for the existing web pin.

- changes_requested — Fix 1 assigned at d591218. Document upstream authentication and recipient address notices for both profiles using published upgrade notes. Keep signing delivery disabled.

- in_review — PR #542 at f2ad44d. Hosted run 52373315098 passed. Independent review assigned. Round 2 checks the published authentication and recipient-address fixes against the configured profiles.

- in_review — APPROVE. Hosted run 52373315098 passed. Round 2 approved the support assessment. Leave signing delivery off until T152, T153 and T126 qualify the supported pin.

- done — PR #542 squash-merged at e4cb02b. Round 2 approved the support assessment. Leave signing delivery off until T152, T153 and T126 qualify the supported pin.
