# M1-T40 Clear provisional company key material

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T40-unwrap-cleanup |
| Base | milestone/M1 |
| Depends on | T02, T27 |
| Requirements | ADM-2, SIG-4 |
| Security-sensitive | yes |

## Goal

Address the T34 follow-up in the existing wrapper. Ensure a failed GCM authentication leaves no provisional company key in an application-owned buffer. Preserve the key format and public API.

## Scope

packages/signing/src/company-keys.ts and its tests, documentation in decision 0003. No new dependencies, export changes or worker edits.

Work only in these areas, their tests and directly related documentation. Follow the [M1 integration decisions](../../decisions/0007-record-vault.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Clear intermediate plaintext containing a company key on successful and unsuccessful authentication, including exceptions. Return only the authenticated key to callers and document the caller’s cleanup responsibility. Keep error messages fixed. Scope assurances to buffers the application controls.
- [ ] Use synthetic tests that actually observe provisional buffer cleanup on success and an invalid tag. Verify a successful return still contains the exact key and remains usable. Preserve all existing authentication and substitution checks. Never expose key bytes in assertion messages.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Ready for assignment. T34 found a provisional plaintext key copy retained by the M0 wrapper.

- in_progress — Executor assigned to clear temporary key bytes retained by the M0 unwrap operation. T34 review confirmed the cleanup gap.

- in_review — PR #46 at b1ff5fa. Fresh independent review assigned to verify cleanup on both authentication paths and returned key usability.

- in_review — APPROVE. Hosted run 49069255954 passed. The reviewer passed 562 unit tests and independently verified cleanup after success, failed authentication and a copy exception.

- done — PR #46 squash-merged. Provisional company keys are cleared before returning control to the caller. T43 can proceed.
