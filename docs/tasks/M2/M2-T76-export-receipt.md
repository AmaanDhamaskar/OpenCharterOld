# M2-T76 Verify an authorized export receipt and manifest context

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T76-export-receipt |
| Base | milestone/M2 |
| Depends on | T53, T60, T66, T80 |
| Requirements | EQ-1, EQ-2, EQ-11, REC-9, ROLE-3, ROLE-5 |
| Security-sensitive | yes |

## Goal

Supply T31 with an audited authorization for a single export of the selected format and revision.

## Scope

Only apps/web/lib/equity export authorization module and tests plus docs/equity-download-client.md. No browser action, archive, file delivery, storage mutation or changes to the RPC.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Use T53 through a single no-store authenticated POST with verified current session and workspace. Bind the authorized company, actor, exact grant, format and ledger revision to the matching T66 snapshot. Validate the entire scalar result with bounded exact decoding and Zod, including preserved OCF context when applicable. Recheck access and revision before release and explain the final T31 check. Do not expose data when the audit result is ambiguous.
- [ ] Exercise native and imported histories with later postings, no ledger, grant changes, cross-tenant denial, stale revision, substitutions, truncated or duplicate fields, cancellation, timeouts, redirects and audit failure. Keep credentials and data out of errors, URLs and logs.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T53, T60, T66.

- todo — Use T80 to bind export to the exact read and recheck before release. Clarify the direct caller in docs/equity-export-authorization.md.

- in_progress — Executor assigned exact T53 receipt validation using T80 and T84 and bounded server-side reads. Recheck the original session, grant and revision before release. T31 handles delivery.

- in_review — PR #161 at c2d7fe1. Fresh independent review assigned.

- in_review — PR #161 at c2d7fe1. Fresh reviewer assigned after interruption. Verify export authority and the audit receipt.

- in_review — APPROVE. Hosted run 49368914007 passed. Verified one export audit, exact import context, bounded receipt decoding and post-preparation session, grant and revision checks under normal Data API commit mode.

- done — PR #161 squash-merged at fbe6948. Verified one export audit, exact import context, bounded receipt decoding and post-preparation session, grant and revision checks under normal Data API commit mode.
