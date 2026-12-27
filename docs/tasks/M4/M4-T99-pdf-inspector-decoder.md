# M4-T99 Read one bounded standard PDF frame inside the offline inspector

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T99-pdf-inspector-decoder |
| Base | milestone/M4 |
| Depends on | T29, T48, T74, T94 |
| Requirements | SIG-1, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Make the independent inspection boundary reject malformed T94 frames before handing their facts and source to T75.

## Scope

Only a private Python decoder under apps/worker/src/signing/, synthetic scripts/signing/ tests and required T74 qualification harness changes, .github/workflows/pdf-inspector.yml and docs/signing-inspector-handoff.md. Use the existing offline runtime and existing repository pins. Keep T75 responsible for all live pikepdf interpretation. No production launcher, network, new dependencies, storage or changes to source admission.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Read exactly one T94 frame on a private channel. Apply the exact fixed header and source, facts, object, name, stream, page and aggregate bounds before allocation and throughout decoding. Reject early EOF, excess input, noncanonical order or IDs, invalid references, invalid enum values and sizes, duplicate or unused names and inconsistent geometry. Preserve repeated content occurrences, raw non-ASCII name bytes, shared resources and shadowed images. Verify the source digest and the independently expected ordinal and document count.
- [ ] Return only immutable private data or a fixed failure. Never accept a path, command, credential or option from the frame. Document memory and execution bounds, external deadline and job disposal. Passing the frame checks grants no authority to render. Independent PDF interpretation remains required.
- [ ] Run real synthetic T94 frames generated at test time through the decoder inside the offline T74 sandbox on both native architectures. Apply the T94 reviewer’s follow-up in scripts/signing/pdf-inspector-fixtures.mjs. Release the reference to the first frame before requesting the second. Check exact expected decoded facts on both fixtures. Exercise malformed counts and lengths, truncated reads, trailing data, ordering, name bytes, invalid references and role bindings, changed source, wrong slot and fixed failure behavior. Publish no artifacts or document or parser logs. Preserve the T73 and T74 checks and isolation limits. Trigger qualification for the new decoder and fixture code.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Separate bounded exchange parsing from the independent PDF interpretation in T75.

- todo — Apply the single-frame lifetime rule to the T94 generator while testing the decoder.

- in_progress — Decode the T94 private exchange and test both control frames in the T74 offline sandbox on x86-64 and arm64.

- in_review — PR #481 at ac2c78e. Hosted run 52136995944 passed. Independent review assigned. Both native lanes of run 52136995930 passed the offline T94 controls. Review exact decoding, budgets and sandbox.

- in_review — APPROVE. Hosted run 52136995944 passed. Round 1 approved. Inspector run 52136995930 verified both T94 frames inside the offline runtime on x86-64 and arm64, including malformed frames and budget controls.

- done — PR #481 squash-merged at ecaacf8. Round 1 approved. Inspector run 52136995930 verified both T94 frames inside the offline runtime on x86-64 and arm64, including malformed frames and budget controls.
