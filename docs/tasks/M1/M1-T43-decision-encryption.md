# M1-T43 Authenticate each term decision independently

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T43-decision-encryption |
| Base | milestone/M1 |
| Depends on | T02, T40 |
| Requirements | REC-5, REC-6, ADM-2 |
| Security-sensitive | yes |

## Goal

Extend document encryption for the immutable human decision described in decision 0011.

## Scope

packages/signing/src/document-payloads.ts and related tests, signing exports if needed, technical documentation. No worker or SQL work.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use the existing encryption primitives and envelope format. Add a strict decision context binding tenant, document, version, decision UUID, zero-based proposal index, action and actor UUID. Reject invalid or incomplete contexts, extra properties and attempted substitutions. Keep the four existing payload purposes byte-compatible and their context shapes strict.
- [ ] Demonstrate isolation across all decision dimensions and purposes, authentication failure, cleanup, round trips and backward compatibility with existing synthetic fixtures. Keep errors free of source text and key material.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T40. T14 will seal and read human decisions with this context.

- in_progress — Executor assigned the decision encryption context under decision 0011. Preserve the existing document format and all four purpose bindings.

- in_review — PR #47 at 606c3c7. Fresh independent review assigned to verify decision field binding, key cleanup and compatibility with all four existing purposes.

- in_review — APPROVE. Hosted run 49073270882 passed. The reviewer passed 614 unit tests and 32 bidirectional compatibility checks with the prior format.

- done — PR #47 squash-merged. The decision context binds company, document, version, proposal, actor, action and decision ID. T14 will use it.
