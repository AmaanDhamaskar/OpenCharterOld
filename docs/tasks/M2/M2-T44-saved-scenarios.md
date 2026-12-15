# M2-T44 Save, duplicate and compare named scenarios

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T44-saved-scenarios |
| Base | milestone/M2 |
| Depends on | T41, T43, T93, T102, T104, T124, T125, T135 |
| Requirements | EQ-13, EQ-15, EQ-16 |
| Security-sensitive | yes |

## Goal

Let users save a private simulation, reopen it, make a separate copy and compare exact results.

## Scope

Server-only scenario data adapter, simulator library and comparison UI, tests and docs/saved-scenarios.md. No grant mutation or ledger posting.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Validate complete saved inputs, revision and owner in the server. Preserve the baseline and engine version. Show named private copies, explicit duplicate and comparison of two scenarios side by side with exact differences computed by packages/equity. Handle missing or superseded records without substituting a current ledger. Separate sharing and posting.
- [ ] Use browser tests for reopen, edit a duplicate, compare, lost access, invalid data, keyboard support and narrow screens. Assert unchanged ledger and original snapshot.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T41, T43.

- todo — Pass two authorized snapshots on comparable bases to T93. Show changed and absent rows separately from the underlying baseline.

- todo — Use T102 for private snapshots. Validate and recompute through T40 before saving and on reopening with the recorded source revision.

- todo — Use T104 for audited private reads and the exact immutable ledger prefix. Verify the complete T40 contract and engine version before recomputation or display.

- todo — Use T124 with the trusted worker. Require explicit separate confirmation for each save or duplicate and recover uncertain saves by reading private copies.

- todo — Use T125 for confirmed private saves. Show uncertain outcomes distinctly and keep the original copy immutable.

- todo — Use T135 for audited private replay and paired differences. Keep saving and explicit duplicate confirmation separate from opening the original.

- in_progress — Assigned named saves and explicit duplication with T125, private T104 reads, T135 paired replay and T41 controls. Do not silently replace historical inputs or replay uncertain saves. No shell or question edits.

- in_review — PR #229 at a1c2eb3. Hosted run 49565404980 passed. Independent review assigned to verify historical replay, approval of separate copies, exact differences and unchanged source and ledger.

- changes_requested — Review 1 requests fresh access and audit on history restoration plus compact duplicates at the form size limit.

- changes_requested — Fix 1 assigned on PR #229 at dc8a4da with T136 available. Guard browser history and test large valid duplicates.

- in_review — PR #229 at 89f99d7. Hosted run 49572312709 passed. Round 2 assigned to verify the history protection after revocation, audited reread and a 64-note duplicate that preserves the original.

- in_review — APPROVE. Hosted run 49572312709 passed. Verified audited Back, denial after revocation, a large 64-note copy and 17,946,273 versus 18,394,930 shares without changing the original or ledger.

- done — PR #229 squash-merged at 88d4016. Verified audited Back, denial after revocation, a large 64-note copy and 17,946,273 versus 18,394,930 shares without changing the original or ledger.
