# M0-T19 Verify credential ownership across invitation enrollment

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T19-enrollment |
| Base | milestone/M0 |
| Depends on | T07, T15 and T16 |
| Requirements | ROLE-1, ROLE-3, ADM-2 |
| Security-sensitive | yes |

## Goal

Address M0 audit finding 2 in docs/reviews/M0.md. Email confirmation alone leaves an assurance question about credentials configured before mailbox verification. No unauthorized access was observed. Establish a verified enrollment policy for the configured Auth provider and a regression for it.

## Scope

Auth enrollment configuration, associated launcher checks, sign-in flow, invitation browser tests and fixtures and docs/decisions/0006-membership-invitations.md. Do not change session.ts, workspace or admin UI, access actions, docs/DATABASE.md, T17's migration or any existing migration. Do not add service credentials to web code. T17 owns the migration sequence. If a new migration is necessary, identify the narrow dependency and return a blocked report for sequencing.

## Acceptance criteria

- Establish the supported Supabase Auth behavior from official documentation and the pinned provider. Ensure the only credentials usable for company access are controlled by the verified recipient. Credentials set before ownership verification must not grant subsequent access. If existing provider behavior enforces this property, document the exact reliance and test it. Otherwise implement a safe supported enrollment policy and document hosted prerequisites.
- Keep confirmed password sign-in, verified new-user PKCE invitation access, refusal before verification, replay denial, and administrator revocation working. Add a defensive regression with fictional identities in a disposable local project that checks the intended credential lifecycle and retained membership protections. Never test with real accounts or remote services.
- Document required settings and handling of legacy Auth projects. Preserve the existing approval boundary, RLS, token redaction and gateway safeguards. Run frozen install, lint, typecheck, units, rollback-only DB and browser checks including production auth with runtime-only settings.

## Log

- in_progress — Executor assigned to M0 security audit finding 2. Verify the provider's enrollment guarantees and enforce verified credential ownership. No unauthorized access was observed.

- in_progress — Scope decision after inspecting the pinned provider. T19 owns the verified invitation PKCE flow and its lifecycle regression only. T20 owns the separate provider-wide first-confirmation guard, including ordinary signup. Both must pass before closing M0.

- in_review — PR #19 includes the merged T18 dependency. The old drawer check failed in the executor's initial run. Fresh reviewer assigned to rerun the full suite and verify PKCE credential ownership. T20 owns other first confirmations.

- in_review — APPROVE. Hosted run 49035735731 and all 41 independent development and 14 production browser checks passed with the T18 fix.

- done — PR #19 squash-merged after independent verification of PKCE invitation enrollment. T20 remains required for ordinary signup.
