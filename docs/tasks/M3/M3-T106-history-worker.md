# M3-T106 Verify current resource access before releasing interactive history

| Field | Value |
| --- | --- |
| Milestone | M3 |
| State | done |
| Branch | task/M3-T106-history-worker |
| Base | milestone/M3 |
| Depends on | T40, T92, T104, T105, T60, T93, T121, T123, T124, T120, T126, T127, T130, T133 |
| Requirements | AG-5, AG-9, ROLE-4, ROLE-5 |
| Security-sensitive | yes |

## Goal

Combine verified history with fresh resource authorization and committed decision evidence on the private worker.

## Scope

Integration of T130 authority and audit with T124 recovery, T126 and T127 validation and a private worker function returning only a filtered, validated projection, tests and docs/agent-history-worker.md. No HTTP or shared API changes, new public listener, blanket service reads, invocation or grant expansion.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use T105 and T60 with an independently verified bearer. Check the exact original grant and recheck live source eligibility, including versions, revisions, privileges and replacement evidence, before releasing T104 results. Bind T92 continuations, decisions and committed execution outcomes to the same run. Audit sensitive reads. Verify current head and authority after waits. Preserve the T36 active invocation restriction. Never resume a graph to read history.
- [ ] Exercise the production encrypted path, including terminal runs, paused proposals, edits, rejected and executed actions, changed sources, T93 large output, stale access, mixed tenants, corrupted or partial pages, cancellation, limits and unconfirmed audit. Use the existing production journal and service adapters with explicit configuration. T131 owns the transport. Return only validated user-facing data. Clear plaintext buffers.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate T50 worker authorization and audit from browser integration.

- todo — Also depends on M3-T121. Use the T121 read-only path for verified historical runs. Never initialize keys on a history read.

- todo — Also depends on M3-T123. Match closure history to the T123 receipts under the initiating grant, including the replacement chain. Never acquire a lease or reuse the reviewer session to inspect history.

- todo — Also depends on M3-T124. Supply a verified viewer and independently confirmed T105 registration to T124 using a read-only T120 journal. Treat all returned data as private until the resource, receipt and audit checks pass.

- todo — T124 owns reconstruction from the encrypted journal. T106 owns verification and release on the private worker.

- todo — Wait for the T120 production resolver before integrating read-only recovery. Keep the current viewer session separate from the original T93 frame context.

- todo — Also depends on M3-T126. Bind the T126 validator to T123 with verified viewer claims and compare fresh receipts before release.

- todo — Also depends on M3-T127. Apply T127 to assistant history before release, including terminal runs. Preserve existing active reader restrictions.

- todo — Integrate verified resources and receipts, then verify authority, independent audit confirmation and final head before release.

- todo — Also depends on M3-T130. Use T130 for current viewer verification, scoped T123 transport, exact T105 binding and independent audit confirmation.

- todo — T130 owns authority and audit operations. T106 owns their sequencing at release, validation and private transport.

- todo — Check current resources before audit and again before handoff. Release assistant results only with verified successful settlement. Do not expose closure inputs without verified proposal and evidence receipts. T131 owns the private HTTP adapter.

- in_progress — Integrate T130 verification and audit with T124 recovery and T126 and T127 rechecks before releasing a filtered history. Keep HTTP wiring in T131.

- in_review — PR #372 at 329f7c4. Hosted run 51771702901 passed. Independent review assigned. Encrypted recovery checks include settled, interrupted, edited, rejected and executed states and changes during audit.

- changes_requested — Round 1 on PR #372. Resources or receipts may change during the final full journal recovery.

- changes_requested — Fix 1 assigned at 329f7c4. Check sources and receipts after full recovery. Preserve the final head and current authority assurances and cover changes during recovery.

- in_review — PR #372 at 24c0ab7. Hosted run 51775752796 passed. Independent review assigned. Round 2 checks resources after recovery and verifies current grant, head and status with a final bounded manifest read.

- changes_requested — Round 2 on PR #372. Sources can change during the final manifest request. Fix 2 queued behind a scoped database release snapshot covering authority, head, status and resource freshness.

- changes_requested — Also depends on M3-T133. After T133, bind its release snapshot to the T130 confirmed audit and exact T124, T126 and T127 checks. Exercise changes during the final request and preserve denial on changed head or status.

- changes_requested — Fix 2 assigned at 7137fb4. Use T133 to confirm the audited head, grant, status and source or decision state in a single release snapshot. Exercise changes during the last request.

- in_review — PR #372 at 25dee00. Hosted run 51790452940 passed. Independent review assigned. Round 3 uses T133 for the final snapshot, compares the full closure receipt and tests changes during the last request.

- in_review — APPROVE. Hosted run 51790452940 passed. Round 3 approved. One T133 request confirms the audited head, grant, status and resource state. The worker checks the entire T123 closure receipt against verified history.

- done — PR #372 squash-merged at 9572512. Round 3 approved. One T133 request confirms the audited head, grant, status and resource state. The worker checks the entire T123 closure receipt against verified history.
