# M4-T39 Validate a single classic cross-reference revision

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T39-pdf-layout |
| Base | milestone/M4 |
| Depends on | T38 |
| Requirements | SIG-1, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Prove that a supported PDF has one complete, unambiguous file layout before resolving document semantics.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Implement the classic xref layout reader and docs/signing-pdf-layout.md using T38. No rendering, content stream interpretation or CMS validation.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Require a supported header, unique object identities, one consistent classic xref, exact trailer root, startxref offset and final EOF boundary. Reject encryption, incremental or hybrid revisions, xref and object streams, unsupported generations, gaps containing hidden data, unindexed objects, offset disagreements and references without matching targets. Do not locate structural tokens by searching inside payloads.
- [ ] Read indexed objects under shared limits, using exact bounded direct lengths for streams in the supported profile. Skip streams by checked byte length. Require valid delimiters, exact non-overlapping spans, and reject ambiguous lengths, duplicate keys and hidden revisions. Expose a stable bounded layout including offsets to downstream checks without authorizing content.
- [ ] Test a synthetic static control with binary streams and structural-looking payload bytes. Cover wrong counts, duplicate and missing entries, unindexed objects, overflows, appended revisions, unsupported features and malformed boundaries. Explain separation from graph policy, renderer agreement and the independent PDFBox pass.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Check layout and stream boundaries before inspecting pages or signatures.

- in_progress — Build the bounded single-revision layout reader on T38. Verify actual token and comment boundaries across indexed spans and reject unindexed data.

- in_review — PR #433 at ee7ba9f. Hosted run 52024981273 passed. Independent review assigned. Check coverage, xref rows, exact stream spans and current-file boundaries.

- in_review — APPROVE. Hosted run 52024981273 passed. Round 1 approved. Classic xref, object and stream bounds verified. Strengthen the empty stream assertion in T40.

- done — PR #433 squash-merged at 7e33154. Round 1 approved. Classic xref, object and stream bounds verified. Strengthen the empty stream assertion in T40.
