# M2-T71 Decode complete Equity proposal responses without losing JSON tokens

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T71-proposal-json |
| Base | milestone/M2 |
| Depends on | T54, T48, T59 |
| Requirements | EQ-1, EQ-2, EQ-4, ROLE-3 |
| Security-sensitive | yes |

## Goal

Separate strict response decoding from the Zod contracts in T60 and T72. A complete proposal can contain approved OCF objects from several files, evidence, context and RPC metadata.

## Scope

Only internal packages/equity/src/ocf byte decoding, associated tests and docs/ocf-json.md. Share T54 scanner logic where appropriate. No public export, dependency, transport, OCF file budget or database changes.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Provide a bounded internal decoder for the T48 and T22 RPC response bytes. Preserve T54 protections against malformed input, unsafe properties, lossy numbers, invalid Unicode, duplicate keys and excessive work before JSON parsing. Allow the full T47 sections of 8 MiB for objects, 2 MiB for evidence, 64 KiB for context plus bounded wrappers. Allow the combined depth, text and node count of a valid multi-file response, and preserve T54 checks at each original file boundary. Return fixed diagnostics. T60 verifies each OCF object, the section limits, the full shape and the digests separately.
- [ ] Test a valid synthetic multi-file response larger than 8 MiB and one over the per-file node and text limits, bounded hostile inputs, duplicate and escaped fields, exact token and structural limits. Prove unchanged T54 file behavior. Document the internal API and limits for T60 and T72.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T54, T48, T59.

- in_progress — Executor assigned the T48 and T22 byte decoder. Preserve T54 file limits separately and test multi-file proposal envelopes near capacity.

- in_review — PR #136 at ae6ce3e. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49317089252 passed. Verified 16,000 numeric tokens against independent integer results and both full response envelopes at T47 limits.

- done — PR #136 squash-merged. Aggregate decoder accepts bounded multi-file proposals while preserving individual file limits. T72 and T60 verify the decoded shapes.
