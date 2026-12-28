# M4-T139 Run standard PDF layout checks without the synthetic wheelhouse

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | done |
| Branch | task/M4-T139-pdf-independent-preflight |
| Base | milestone/M4 |
| Depends on | T61, T73, T74, T75, T82, T94, T99, T131, T138 |
| Requirements | SIG-1, SIG-3, SIG-4, SIG-6, SIG-9 |
| Security-sensitive | yes |

## Goal

Share T99 and T75's bounded serialized preflight between synthetic pikepdf qualification and the planned Pillow-free qpdf adapter. Preserve the independent comparison with native facts.

## Scope

Factor the standard-library-only portion of apps/worker/src/signing/pdf_inspector_agreement.py into a sibling private module. Limit remaining changes to directly related scripts/signing/pdf_inspector_* tests, scripts/signing/pdf_renderer_inputs.py, scripts/signing/pdf_renderer.Dockerfile, .github/workflows/pdf-inspector.yml and docs/signing-inspector-release.md. Preserve T94, T99, T75, T76 and T138 interfaces and all existing denials. No deployment, user PDF input, new dependency or new release approval.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use one implementation of the existing gated classic layout checks, including the bounded serialized value reader, trailer, exact object offsets and payload spans. Allow the isolated job to apply it to the very same T99 frame. Maintain the independent native xref, resource, page, stream and warning checks on the synthetic route. Expose no external entry point, caller-selected file or unchecked native result. Keep the private preflight result and its source together until complete inspection or disposal.
- [ ] Exercise the same T61→T94 synthetic frames in a separate interpreter process without site packages or third-party imports on both native Linux targets. Demonstrate successful bounded parsing of the admitted frames, including repeated resources, indirect IDs and detached nulls, plus the existing pre-open denials. Verify no loading of PIL, pikepdf or wheelhouse code, no raw exception or private diagnostics, and rejection of crossed slot, length or byte evidence. Keep the T99 budget and exact EOF checks.
- [ ] Run the existing pikepdf, native C++, renderer and staging-denial suites on both architectures with no lost controls. Include the new module in path triggers, copy only fixed required files into the synthetic build and document interpreter, input custody, remaining adapter agreement, package and sandbox gates. A successful preflight alone must never authorize processing, rendering or release.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Reuse the serialized checks without loading the affected synthetic Python dependencies.

- in_progress — Run the T75 classic layout preflight without site packages on the T138 native targets. Keep release staging blocked.

- in_review — PR #522 at 19c03a4. Hosted run 52268940438 passed. Independent review assigned. Inspector runs passed on both native targets with a separate interpreter without site packages. Verify no lost controls.

- in_review — APPROVE. Hosted run 52268940438 passed. Round 1 approved. Serialized preflight passed independently of site packages on x86-64 and arm64. Native agreement and release gates remain required.

- done — PR #522 squash-merged at c2811a1. Round 1 approved. Serialized preflight passed independently of site packages on x86-64 and arm64. Native agreement and release gates remain required.
