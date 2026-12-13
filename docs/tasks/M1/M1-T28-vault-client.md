# M1-T28 Server-side vault client for the web app

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T28-vault-client |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | REC-3, ADM-2, ROLE-3 |
| Security-sensitive | yes |

## Goal

Implement the web half of T07 using M0 Auth and the [internal transport contract](../../decisions/0009-vault-transport.md). T07 owns the other end, deployment configuration and environment allowlists.

## Scope

Only apps/web/lib/vault and its tests, a small server-only helper in apps/web/lib/auth if necessary, and docs/vault-client.md. No manifests, environment files, UI routes, worker code or database changes.

## Acceptance criteria

- [ ] Provide a server-only typed API for JSON and binary vault responses. Use a verified session, rechecking the user associated with the forwarded token and deriving default company and verified membership. Never accept caller-provided credentials, user, company or endpoint. No service or master key. Deny missing, stale or mismatched credentials.
- [ ] Enforce the protocol with bounded request and response, timeout, redirect rejection, no cache and explicit destination rules. Validate inputs and JSON response using strict Zod schemas supplied by trusted action code. Reject wrong response kinds and unsafe origins. Emit safe fixed errors. No sensitive information in logs or browser bundles.
- [ ] Cover authorized and denied cases with mocked authentication and synthetic HTTP fixtures, including streamed oversize and timeout. Document the server API. Follow SECURITY.md section 5. Frozen install, lint, typecheck and unit suite pass. No live models, secrets or real data.

## Log

- todo — Split from T07 to review the web caller separately. M0 Auth and decision 0009 are available.

- in_progress — Executor assigned the web caller only. T07 owns the worker and environment allowlists.

- in_review — PR #27 at 9e03f70. Fresh reviewer assigned to verify the token, company and response checks against decision 0009. The client and its tests are separate from T07.

- changes_requested — First fix executor assigned. Bypass development response caching, stop the underlying transfer at the limit and check the verified token expiry after membership lookup.

- in_review — PR #27 at 8d7f926. Fresh reviewer assigned to verify expiry from the authenticated token and cancellation of oversized responses on the Node transport. Recovered the status write after verifying both branch heads.

- changes_requested — Second fix executor assigned. Keep vault authorization reads fresh in development, check expiry immediately before sending, and reject compressed transfer coding. May adjust the server client configuration and relevant tests.

- in_review — PR #27 at 2c6d956. Fresh reviewer assigned after the second fix. Verify uncached authorization, the final expiry check and transfer framing.

- in_review — APPROVE. Hosted run 49051444299 passed. The reviewer passed all 402 tests. Development HMR caching is disabled to avoid replaying authorization reads.

- done — PR #27 squash-merged. Round 3 verified fresh membership and expiry checks, uncached transport and rejection of compressed responses.
