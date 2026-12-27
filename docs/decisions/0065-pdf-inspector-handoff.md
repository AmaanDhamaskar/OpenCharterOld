# 0065 Bind independent PDF inspection to the admitted snapshot

| Field | Value |
| ----- | ----- |
| Status | accepted |
| Date | 2026-12-27 |
| Decided by | Orchestrator after [M4-T94 review](../reviews/tasks/M4-T94.md) |
| Task | [M4-T94](../tasks/M4/M4-T94-pdf-inspector-handoff.md) |

## Context

T61 admits an entire ordered source set with immutable document snapshots
and bounded geometry. Independent inspection needs the exact bytes that
passed admission and the expected facts for each page and stream.

## Decision

Use a versioned, bounded binary frame for the isolated standard PDF
job. Bind its source section with SHA-256. Encode identities, names,
ordered page facts, exact decimal boxes and stream commitments as
specified in the [private inspector handoff](../signing-inspector-handoff.md).
Retain one immutable snapshot per admitted slot and replay T39, T48 and
T60 once for the current slot. Carry the original T29 and T61 budgets
into the job and account for that extra pass before deploying it.
Sealed PDFs continue through their browser flow.

## Consequences

The independent inspector can compare its own interpretation with a
canonical, length-bounded description of the same source. Source and
facts stay within isolation. The job releases one document's frame and
parser state before advancing to the next. T75 owns the independent
pikepdf interpretation and offline qualification. Renderer agreement
and launcher isolation remain separate gates. The exchange adds no
configuration, runtime assets or dependencies.
