# M4-T203 Compare every preview pixel and bind checked display evidence

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T203-signing-mark-pixels |
| Base | milestone/M4 |
| Depends on | T86, T92, T145, T150, T188, T193, T202 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Verify that the actual preview renderer painted only the intended ink over the exact matching unmarked background.

## Scope

Internal browser-compatible modules and synthetic tests in packages/signing/src/pdf/ and docs/signing-marks.md. No public exports, new dependencies, UI, deployment, document release or signing authority.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use the exact T202 preview and paired authenticated background for the authorized slot. Accept bounded private renderer observations for the exact same job, runtime and fixed settings. Independently derive every planned ink position and compare every RGBA channel of each complete top-down 144 DPI page as specified by T86. Require the precise T92 page and mark digests and protect them inside the live job.
- [ ] Limit outstanding buffers and aggregate work. Reject stale, crossed, duplicate, partial, resized, aliased or detached observations and discard partial state on any mismatch, expiry, edit or cancellation. Clear owned pixel buffers and prevent post-revocation release. Return no confirmation authority.
- [ ] Test independent synthetic rendered pairs for multiple pages and signers, fractional edges and abutting fields, ink omission, displacement, transparency, extra ink, outside background change, changed renderer identity, digest agreement and cancellation. Document remaining real renderer, sealed isolation and display checks.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check every rendered pixel before display.

- in_progress — Use the T202 checked pair to verify all rendered pixels before display.

- in_review — PR #598 at 3fa6bd4. Hosted run 52665430638 passed. Independent review assigned. Check every RGBA channel, live runtime binding, cancellation and remaining allowances.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #598. The RGBA buffers and their provenance can come from separate observation snapshots.

- changes_requested — Fix 1 assigned at 3fa6bd4. Use a single descriptor snapshot for checking, ownership transfer and cleanup. Add denial and cleanup coverage for inconsistent observations.

- in_review — PR #598 at 5e2f47c. Hosted run 52671676883 passed. Independent review assigned. Round 2 checks buffer ownership, validation and cleanup from one snapshot.

- in_review — APPROVE. Round 2 on PR #598. Round 2 approved. Checked RGBA pairs and mark digests remain private to the live job. Display and actual renderer checks remain.

- done — PR #598 squash-merged at d141e9c. Round 2 approved. Checked RGBA pairs and mark digests remain private to the live job. Display and actual renderer checks remain.
