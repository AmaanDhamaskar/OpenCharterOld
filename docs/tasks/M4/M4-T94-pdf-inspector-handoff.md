# M4-T94 Encode the exact admitted source and page facts for independent inspection

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T94-pdf-inspector-handoff |
| Base | milestone/M4 |
| Depends on | T39, T48, T50, T59, T60, T61, T74 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Give T75 a bounded, deterministic private exchange that binds its independent check to the same verified T61 source and interpretation.

## Scope

Internal modules and tests under packages/signing/src/pdf/, directly related scripts/signing/ synthetic fixture generation, docs/signing-inspector-handoff.md and proposed decision 0065. No package exports, new dependencies, launcher, Python implementation, production access or changes to admission policy.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept one document selected from a complete successful standard T61 admission, require trusted slot order and exact immutable bytes. Bind the same reader snapshot and recheck T39, T48 and T60 where needed. Document the isolated job's ownership, per-document and aggregate work including any repeat parsing, T29 lower caps, cancellation and discarded partial results. Reject sealed inputs. No paths, raw diagnostics or credentials.
- [ ] Define a tightly bounded versioned binary frame with an unambiguous, canonical facts section and exact source length and bytes. Bind source digest, root, complete object identities, page order, exact effective boxes, orientation and pixel sizes, ordered contents, page-local resource mappings for fonts and images and stream identities, lengths and decoded digests. Address shared resources, duplicate occurrences and representability of decoded names. Keep all content and measurements confined to the isolated inspector. Limit lengths before allocation and reject trailing data.
- [ ] Exercise real T61 admissions for static text, a shared resource, ordered multipage, crop and rotation. Provide a reproducible synthetic frame generator for T75 and check an independently decoded control. Test changes to source or projection, wrong slot, unsupported input, mutation, bounds and cancellation. Keep the live Python agreement and renderer checks separate.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — T61 returns geometry and private copies. Supply the missing agreed source facts before the independent reader.

- in_progress — Bind the T75 independent reader to the exact admitted standard PDF and measured T61 page facts.

- in_review — PR #478 at 20ae80d. Hosted run 52126184705 passed. Independent review assigned. Verify the exact private frame, single-use selection, representation and work limits.

- in_review — APPROVE. Hosted run 52126184705 passed. Round 1 approved. Private handoff binds ordered T61 admissions and page facts. T99 will release the first synthetic frame before requesting the second.

- done — PR #478 squash-merged at eb061d8. Round 1 approved. Private handoff binds ordered T61 admissions and page facts. T99 will release the first synthetic frame before requesting the second.
