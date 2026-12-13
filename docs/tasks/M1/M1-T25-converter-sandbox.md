# M1-T25 Isolated process for document conversion

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T25-converter-sandbox |
| Base | milestone/M1 |
| Depends on | none |
| Requirements | REC-3, REC-4, REC-5 |
| Security-sensitive | yes |

## Goal

Split the operating system isolation from T08's file-format handling to keep the security boundary reviewable on its own.

## Scope

Only apps/worker/src/documents/sandbox* modules, synthetic isolation tests, matching fixtures and docs/converter-sandbox.md. No manifests, bootstrap, parsing, public package surface or transport changes.

## Acceptance criteria

- [ ] Expose a worker-only Node helper for T08. Pass up to 8 MiB on stdin, a fixed inspect or convert mode, and no user file names. Launch a trusted, fixed Python entry script (T08 supplies conversion.py beside the helper). Return bounded bytes from stdout for validation by T08. Never disclose inputs, outputs, paths, diagnostics or secrets on failure.
- [ ] Enforce Linux process, filesystem and network isolation with an empty environment except fixed safe runtime values. No host home, worktree, sockets or credentials. Provide read-only system dependencies, local Python 3, Poppler and an optional trusted LibreOffice installation, private bounded scratch, safe resource and time limits, child termination and cleanup. Fail closed if isolation fails.
- [ ] Demonstrate real isolation locally using synthetic test scripts. Check denied network and filesystem access, no inherited secrets, cleanup, timeout, oversized input and output, missing dependencies, and successful bytes. Provide a documented command for environment-dependent integration checks in addition to portable unit tests. Document contracts, versions, licences and prerequisites. Keep changes around 600 lines or less.
- [ ] Frozen install, lint, typecheck, unit tests and real sandbox checks pass. Follow SECURITY.md section 5. Use fictional data and no live models.

## Log

- todo — Split from T08 to review isolation independently. Ready for assignment.

- in_progress — Executor assigned the process isolation boundary. T08 owns the trusted parser and converter entry point.

- in_review — PR #29 at 0498166. Fresh security reviewer assigned. The executor passed all eight real sandbox checks with synthetic input. Production requires a supported, patched Office installation.

- changes_requested — First fix executor assigned to bound memory across the conversion job and prove invalid input stops before launch. Keep real converter checks.

- in_review — PR #29 at 121c4d1. Fresh reviewer assigned for the aggregate memory bound, pre-launch denials and actual Office conversion.

- in_review — APPROVE. Hosted run 49049822495 passed. All seven real sandbox checks passed with LibreOffice. The separate Poppler-only smoke check passed. The unchanged unit rerun passed all 336 portable tests.

- done — PR #29 squash-merged. Fresh reviewer verified aggregate limits, cleanup and pre-launch guards. Consider numeric PID sorting in future test maintenance. T08 supplies the parser.
