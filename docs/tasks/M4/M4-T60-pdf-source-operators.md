# M4-T60 Check the drawing instructions on each source page

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T60-pdf-source-operators |
| Base | milestone/M4 |
| Depends on | T50, T59 |
| Requirements | SIG-1, SIG-5, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Give the isolated renderers only the bounded drawing subset checked against the resources of that exact page.

## Scope

Internal platform-neutral modules in packages/signing/src/pdf/ and focused tests. Follow decision 0028 and docs/signing-pdf.md. Keep parsing confined to isolated jobs when integrated. No package exports, new dependencies, secrets, network, process launcher, UI or production wiring. Use bounded synthetic inputs, fixed failures and no content diagnostics. Only the source content stream interpreter for admission and docs/signing-pdf-operators.md. Use T50 and T59 contracts. No external PDF interpreter, actual drawing, font engine or active features.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Accept an explicit subset of static drawing instructions for the T59 images and basic text. Use a bounded token parser with exact arity, operand types, safe numeric ranges, supported string encodings, and balanced graphics and text state. Check stream boundaries according to a documented conservative policy. Reject unsupported operators, malformed endings, leftover operands, inline images, invalid states and unbound resource names.
- [ ] Charge actual repeated drawing, text, transformations and object reuse to cumulative document work limits, including shared content across pages. Reject unsafe transformations and unbounded stacks before rendering. Preserve the original content. Describe any restrictions and required renderer agreement.
- [ ] Test synthetic single and multi-stream controls, shared streams with differing page resources, strings and comments resembling instructions, malformed operands, escaped names, incompatible text or image resources, invalid transforms, work and numeric limits, and incomplete sequences. Require fixed failures without content.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Validate resolved drawing instructions and cumulative work before either renderer runs.

- in_progress — Admit bounded drawing commands against the T59 page maps and streams. Enforce strict grammar, valid state and cumulative work across pages.

- in_review — PR #463 at 5cf2a91. Hosted run 52086838190 passed. Independent review assigned. Check token parsing, stream boundaries, effective graphics state, typed resource lookups and repeated drawing limits.

- in_review — APPROVE. Hosted run 52086838190 passed. Round 1 approved. Drawing admission checks page-local resources and budgets repeated work. Independent renderer qualification remains mandatory.

- done — PR #463 squash-merged at 002b738. Round 1 approved. Drawing admission checks page-local resources and budgets repeated work. Independent renderer qualification remains mandatory.
