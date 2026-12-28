# M4-T149 Project bounded serialized values for independent native PDF comparison

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T149-signing-qpdf-preflight-values |
| Base | milestone/M4 |
| Depends on | T61, T75, T94, T99, T131, T139, T146 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Give T146 the exact T139 expectations for an ordered slot including every direct value and string byte. Preserve the existing pikepdf comparison and the staging denial.

## Scope

Private standard-library preflight under apps/worker/src/signing/pdf_inspector_*.py, synthetic qualification under scripts/signing/pdf_inspector_*.py, scripts/signing/pdf_renderer* and docs/signing-inspector-release.md. Include new source modules in both pull request and push paths in .github/workflows/pdf-inspector.yml if needed. No native implementation, new dependencies, release staging, persistent documents or service wiring.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Retain the exact contents of each validated PDF string in the T139 scan. Handle nested literal syntax, admitted escapes, octal bytes, line endings and continuation, hex whitespace and odd nibble padding within the existing grammar and bounds. Preserve the existing distinction of names, literal and hex strings, booleans, nulls, numeric tokens, indirect references, arrays and dictionaries. Include both trailer ID strings and detached values. Keep all existing denials.
- [ ] Produce a private, deterministic, versioned binary projection from the same preflight result for a subsequent native comparator. Include all T146 layout expectations, the original frame's source digest and slot, stream payload spans, the complete trailer and each object value in object number order. Retain raw name octets, exact numeric tokens, explicit nulls, reference identity and dictionary keys. Bound the total size and work before allocation, use unambiguous lengths and document byte order, tags, limits and exact termination. Keep the source itself in the original private slot. No general serialization framework, paths, logging, IDs from outside the frame or public inputs.
- [ ] Test literal and hex variants including binary bytes, escaped names, nested direct and indirect values, nulls, alternate numeric tokens, different same-shape ID strings, object order, truncation and bounds. Check exact independent expected bytes and a real T61 to T94 fixture through T139 in the site-free interpreter. Verify no partial output or diagnostic content on failure. Run the existing isolated inspector including pikepdf and staging denials on x86-64 and arm64. Record that native reading, exact authenticated handoff and all later agreement checks are still required.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Retain exact string evidence and serialize the checked values for the private native comparator.

- in_progress — Project the exact bounded PDF values for native comparison on both architectures. Keep user PDFs disabled.

- in_review — PR #544 at 71a970c. Hosted run 52375285633 passed. Independent review assigned. Round 1 checks exact string bytes, ordered layout evidence, bounds and both native inspector lanes.

- in_review — APPROVE. Hosted run 52375285633 passed. Round 1 approved. The private projection preserves exact strings and slot evidence. Both inspector jobs passed independent reruns with the staging denial intact.

- done — PR #544 squash-merged at 8e58055. Round 1 approved. The private projection preserves exact strings and slot evidence. Both inspector jobs passed independent reruns with the staging denial intact.
