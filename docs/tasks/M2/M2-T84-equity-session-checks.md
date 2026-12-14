# M2-T84 Reject anonymous Auth users at the web and worker boundaries

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T84-equity-session-checks |
| Base | milestone/M2 |
| Depends on | T26, T57, T68, T73, T80, T67 |
| Requirements | EQ-1, EQ-4, ROLE-3 |
| Security-sensitive | yes |

## Goal

Apply the T68 anonymous-session denial before authorizing Equity reads or dispatch on either server, including an anonymous identity with a matching current membership.

## Scope

Only web and worker Equity session verification, their tests and docs/equity-transport.md. May extend the existing Supabase user check for a strict Equity use without changing unrelated Vault behavior. No new endpoints, SQL, new package exports or UI.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Require non-anonymous identity on verified Auth user responses and deny anonymous sessions on the verified bearer. Preserve authenticated legacy support where safe. Do not infer authority from local token claims. Apply to the T26 authorizer, T57 caller and web and worker ledger reads including T80. Keep T68 independent and do not change authority on other routes.
- [ ] Verify positive and negative identity checks with matching grants, including inconsistent Auth and bearer claims, grant expiration and rechecks. Confirm no dispatch, ledger content or sensitive diagnostics on denial. Verify native Node 24, existing Vault and Equity reads and worker requests.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T26, T57, T68, T73, T80.

- todo — Use the T67 pre-fetch deadline guard inside T80 web session verification. Confirm no late Auth dispatch. Require non-anonymous sessions on review, ledger and transport paths before enabling the worker.

- in_progress — Executor assigned non-anonymous Equity sessions on both servers. Include the T67 review verifier and pre-fetch deadline guard for T80. Preserve existing Vault behavior and all API contracts. T88 owns SQL.

- in_review — PR #156 at 908d8d5. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49359719076 passed. All three browser suites and Node 24 worker imports passed. Verified exact bearer checks and the T80 Auth deadline.

- done — PR #156 squash-merged. Web and worker paths deny anonymous identities. Legacy bearer support requires live explicit non-anonymous Auth verification.
