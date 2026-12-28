# 0070 Encode the deployment owner's exact certificate decision

| Field       | Value                                                         |
| ----------- | ------------------------------------------------------------- |
| Status      | proposed                                                      |
| Date        | 2026-12-28                                                    |
| Proposed by | M4-T103 executor                                              |
| Task        | [M4-T103](../tasks/M4/M4-T103-owner-decision-encoding.md)     |
| Related     | [0046 Certificate activation](0046-certificate-activation.md) |

## Context

The offline owner confirms a certificate change and the private control service later
imports it. Both need to agree on its exact scope, history and material commitments.

## Decision

Use [one bounded ASCII JSON object](../signing-owner-record.md#record-encoding) with a
fixed domain and version, a closed operation shape and lexically ordered members.
Use canonical decimal strings for exact UTC millisecond and history arithmetic. Snapshot
inputs before validation. On import, require exact equality with the canonical bytes.
Retain the frozen decision with its canonical text for the subsequent confirmation,
signature or import steps.

Commit to the qualified certificate path with a domain, a certificate count, and
unsigned big-endian lengths preceding exact leaf-to-root DER. The native report
producer must reproduce the published framing vector and carry that exact commitment
through to owner confirmation.

## Consequences

This format anchors future signature verification, clock and replay checks, and the
scoped state transition. Certificate selection and signing remain subject to the
independent controls in decision 0046. The format uses the existing Zod and Node platform
APIs and introduces no configuration, dependencies or licence changes.
