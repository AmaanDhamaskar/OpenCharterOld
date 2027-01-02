# M4-T287 Gate sealed envelope intake before the browser accepts any content

| Field | Value |
| --- | --- |
| Milestone | M4 |
| State | changes_requested |
| Branch | task/M4-T287-signing-sealed-setting |
| Base | milestone/M4 |
| Depends on | T08, T11, T16, T20, T30, T69, T71, T77, T92, T109, T265 |
| Requirements | SIG-1, SIG-4, SIG-5, SIG-7, SIG-9 |
| Security-sensitive | yes |

## Goal

Make sealed mode an explicit default-off deployment setting with a separate live administrator selection for a single envelope. Enforce the choice before content enters the signing flow.

## Scope

Private policy and tests under packages/signing/src/sealed/, T265 broker and browser fixtures, .env.example, docs/signing.md and docs/signing-sealed-confidentiality.md. No public exports, live activation, SQL, Vault writes, raw PDF handling on the server, deployment grants, new dependencies or guest UI.

## May touch

Only the paths above, directly related tests and documentation.

## Must not touch

Other tasks, applied migrations, unrelated modules, reviews or the build ledger.

## Acceptance criteria

- [ ] Use authenticated broker state to bind selection and preflight to one initiating page and at most one content read. The same selection must stay closed after a denial, cancellation, navigation or reload, including with refreshed observations or duplicate concurrent calls. Require a fresh selection on a new page. Keep the broker free of key material and the browser free of persistent or URL state. Prove the denied reload before the callback, a new successful attempt, and the complete request and storage inventory in Chromium.
- [ ] Apply signing_reviewed_pdfs_ids from migration 05410 in full on normalized UUIDs at selection and admission. Each artifact resource and ciphertext version must differ from each other, the document and its source version. An original upload must differ from all four. Keep category uniqueness and slot, version, purpose and plan checks. Exercise all equality cases on original and normalized rows as applicable, including case variants.

- [ ] Read a server-only setting under the repository configuration rules. Require exact opt-in and independently qualified release, browser, custody and current administrator facts for the same deployment, tenant, envelope and operation. Missing, stale or ambiguous facts keep sealed intake closed. Retain the production release block until qualified. Keep environment access outside the browser.
- [ ] Require deliberate selection and acknowledgement of the documented sealed warnings before adding content. Bind only a fresh signing draft with the exact common T16 document set and valid administrator and signer scopes. Deny viewer-only, mixed, converted, narrower and linked grant plans. Retire on change, expiry or cancellation. Recheck at upload admission before accepting ciphertext. Never fall back to standard processing or expose secrets to the broker.
- [ ] Use the real gate on both sides of T265 with synthetic authenticated observations. Prove default and invalid settings, selection alone, setting alone, unqualified release, revoked scope and changed plan deny intake without effects. Rerun the full two-context confidentiality test. Document configuration and remaining activation gates.
- [ ] Frozen install, `pnpm lint`, `pnpm typecheck` and `pnpm test` pass. Run isolated database and browser suites for relevant changes.
- [ ] Document the changed behavior, configuration and licences. No live models, real data, credential output or raw logs.

## Notes for the executor

See [product requirements](../../PRODUCT.md), [architecture](../../ARCHITECTURE.md) and the [security checklist](../../SECURITY.md#5-security-review-checklist-reviewer). The orchestrator maintains the [ledger](../STATUS.md).

## Log

- todo — Replace the T265 fixture-only enable switch with the real default-off intake policy.

- in_progress — Require the server setting and a separate current administrator selection on both sides of T265. Keep unqualified deployments closed.

- in_review — PR #685 at 857370a. Hosted run 53288242266 passed. Independent review assigned. Check default-off selection, exact artifact scope and two-context denial before content.

- changes_requested — REQUEST_CHANGES. Round 1 on PR #685. Bind the same attempt and exact draft before any content. Reject closed uploads before the body read.

- changes_requested — Fix 1 assigned at 857370a. Tie the authenticated preflight and every upload to the original attempt and selected plan. Exercise replacement, edits before admission and post-commit denial on both sides.

- in_review — PR #685 at 6408e10. Hosted run 53295177089 passed. Independent review assigned. Verify exact attempt and draft selection before accepting content and closed upload behavior.

- changes_requested — REQUEST_CHANGES. Round 2 on PR #685. Preserve browser retirement across repeated calls. Require distinct source versions and canonical UUID uniqueness before intake.

- changes_requested — Fix 2 assigned at 6408e10. Give each attempt lasting retirement in the browser and test retries with fresh evidence after denial. Enforce T71 identity constraints before binding.

- in_review — PR #685 at 7b9f80a. Hosted run 53301519573 passed. Independent review assigned. Check browser attempt retirement and T71 identity constraints under repeated and concurrent calls.

- changes_requested — REQUEST_CHANGES. Round 3 on PR #685. Reassess page reload retirement and every T71 per-row identity check before rewriting the task.

- changes_requested — Rewrite assigned at 7b9f80a on PR #685. Keep each broker attempt to a single content preflight and bind it to the initiating page through upload. Enforce all T71 row identity constraints before intake. I compared the broker and browser with the T71 insert trigger after the second fix. A page-local set cannot retain retirement through navigation and the broker still admits repeated preflights. The current category sets also miss differences required between IDs on one row. These are admission failures even with the production block, so I am rewriting the task before merge. Require fresh independent approval before merge.
