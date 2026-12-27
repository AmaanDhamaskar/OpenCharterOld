# M4-T53 Qualify the pinned PDF writer against the strict layout reader

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T53-pdf-writer-qualification |
| Base | milestone/M4 |
| Depends on | T29, T39 |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Verify that the planned writer can produce a static classic revision in the supported profile from new trusted inputs.

## Scope

Only packages/signing/package.json, pnpm-lock.yaml, focused internal writer qualification tests in packages/signing/src/pdf/, docs/signing-writer.md and directly necessary licence documentation. Follow ADR 0028. No production API, browser bundle, processing of uploaded PDFs or changes to existing dependency versions. If local package tooling is unavailable, a temporary read-only job in the task branch may generate the minimal public lockfile delta from the public registry with scripts disabled. Remove the temporary job before review. Keep all normal CI gates intact.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Verify the official maintained @cantoo/pdf-lib release, licence and exact pin from ADR 0028. Use the repository’s pnpm version and lockfile. Check direct and transitive licences, notices, engine range, integrity and scripts. Record any material change in the decision record through the orchestrator before adopting it. No widening licence allowances or skipping release-age checks.
- [ ] Use newly created synthetic pages to exercise multi-page save, static image painting and a low-level object through Node 24. Disable object streams, avoid generated private metadata, reopen via T39 and assert actual page identities, ordering, stream boundaries and resource references. Show deterministic byte output for a repeat of the controlled input with fixed metadata and document what the real authoring path will need to fix.
- [ ] Document the exact APIs, output profile and remaining browser and sandbox qualification. Verify frozen installation and existing licence checks. No test artifacts, raw build logs or network activity during the tests.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Qualify new PDF authoring without admitting untrusted sources to the writer.

- in_progress — Qualify the ADR 0028 writer on Node 24 with a frozen install, independent layout checks and licence review. Keep any temporary lockfile generation in a read-only task job.

- in_review — PR #444 at 5477c3f. Hosted run 52050919307 passed. Independent review assigned. Check the pinned dependency and licences, raw stream assertions, repeatability and Node 24 CommonJS qualification.

- in_review — APPROVE. Hosted run 52050919307 passed. Round 1 approved. The pinned writer qualifies through its CommonJS entry on Node 24 for new synthetic input. Record remaining deployment gates in ADR 0028.

- done — PR #444 squash-merged at 06e902d. Round 1 approved. The pinned writer qualifies through its CommonJS entry on Node 24 for new synthetic input. Record remaining deployment gates in ADR 0028.
