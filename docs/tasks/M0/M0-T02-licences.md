# M0-T02 Distribute the accepted licence texts

| Field | Value |
| --- | --- |
| Milestone | M0 |
| State | done |
| Branch | task/M0-T02-licences |
| Base | milestone/M0 |
| Depends on | none |
| Requirements | INV-1 |
| Security-sensitive | no |

## Goal and acceptance criteria

Fetch both exact texts from official sources, verify bytes and document provenance in the report. Explain coverage of code, docs, data and schema/tools. Verify existing package manifests have the code SPDX identifier (T01 and later tasks own new manifests). If an official source fails, try alternatives including upstream official source repository. Never reconstruct a licence. Report unavailable texts.

## Scope and permitted files

LICENSE, data/investors/LICENSE, README.md licence section and data/investors/README.md licence section. Stay within this scope. Follow AGENTS.md and the cited product requirements.

## Verification

Run lint, typecheck and unit tests. Run database or browser tests for affected paths. Record any bootstrap dependency explicitly and repeat all checks with the integrated workspace before merge. Follow docs/SECURITY.md section 5 on sensitive tasks.

## Log

See [build status](../STATUS.md) and the task review for lifecycle evidence.

- in_progress — Executor dispatched

- in_review — PR opened. Fresh reviewer assigned; integrated pnpm verification depends on T01.

- in_review — APPROVE, PR #1. Integrated checks passed on T01 8cfd14f; merge after scaffold.

- done — PR #1 squash-merged after publisher checks and integrated scaffold checks.
