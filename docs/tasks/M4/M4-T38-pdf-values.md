# M4-T38 Read bounded PDF values and preserve their exact byte locations

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T38-pdf-values |
| Base | milestone/M4 |
| Depends on | T19, T29 |
| Requirements | SIG-1, SIG-5, SIG-6 |
| Security-sensitive | yes |

## Goal

Give source inspection and export checks a common byte reader for a narrow static PDF subset. Prevent ambiguous dictionaries and retain original spans for later signature coverage checks.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Limit this task to direct PDF values, indirect references and docs/signing-pdf-values.md. Reuse T19 PDF_SEAL_TOKEN_LENGTH in limits.ts for the shared byte bound. File layout and streams follow separately.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Read values from a stable bounded byte view with explicit cursor and end bounds. Preserve original token offsets. Handle names, arrays, dictionaries, references, strings, finite decimal numbers and the fixed literal subset needed by the static profile. Document supported syntax and reject unsupported constructs. Distinguish direct integers from other numeric forms for later structural checks. Check the relevant PDF specification and the chosen writer's serialization.
- [ ] Reject ambiguous or duplicate dictionary keys, including escaped aliases, malformed tokens, excessive depth, counts or byte lengths, unsafe integer references and unterminated values. Bound total work across repeated reads from a file. Skip only legal separators and comments outside tokens. Provide exact end positions. No parser repair or implicit decoding of stream data.
- [ ] Test nested values, references versus numbers in arrays, literal escapes and delimiters, names, comments, invalid trailing characters, exact spans and resource limits. Include the full T19 token and array spelling needed for the final ByteRange. Document the distinction between parsing one value and validating a document.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Build a shared bounded reader before structural validation.

- todo — Use the single T19 reservation bound across T29 admission and value parsing.

- in_progress — Implement the static PDF value reader with exact spans and shared work limits. Keep the subset explicit and reject syntax outside it.

- in_review — PR #429 at d2f8ce9. Hosted run 52020337914 passed. Independent review assigned. Verify value spans, bounded syntax, duplicate key rejection, reference detection and independent tests.

- in_review — APPROVE. Hosted run 52020337914 passed. Round 1 approved. Bounded static values retain exact byte spans. T19 supplies the shared reservation size.

- done — PR #429 squash-merged at d7a8091. Round 1 approved. Bounded static values retain exact byte spans. T19 supplies the shared reservation size.
