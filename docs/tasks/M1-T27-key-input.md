# M1-T27 Validate company-key input lengths consistently

| Field | Value |
| --- | --- |
| Milestone | M1 |
| State | done |
| Branch | task/M1-T27-key-input |
| Base | milestone/M1 |
| Depends on | T02 |
| Requirements | ADM-2, SIG-4, REC-3 |
| Security-sensitive | yes |

## Goal

Use the same validated native byte spans for wrapping a company key and for sealing a document. The M0 wrapper currently relies on the length reported by an input property. A mismatch can produce a wrapped key that cannot be opened.

## Scope

Only packages/signing, tests and relevant encryption documentation. Reuse T02’s fixed-length byte validation privately. Preserve both published APIs, the M0 envelope, document wire format and all key derivation parameters. No storage or worker changes.

## Acceptance criteria

- [ ] Check exactly 32 native bytes before company-key wrapping. Never return a malformed envelope. Preserve the existing safe errors and support valid offset subarrays and Buffers. Keep the raw bytes and any keys out of logs.
- [ ] Reproduce rejection of invalid native spans even when the length property looks valid. Cover detached or out-of-bounds views and valid slices. Confirm wrapping, unwrapping and the T02 round trip with synthetic ephemeral keys.
- [ ] Frozen install, lint, typecheck and unit suite pass. Check the applicable SECURITY.md section 5 items. No live models or real data.

## Log

- todo — Wait for T02. Follow-up from PR #22 on the M0 company-key wrapper.

- in_progress — Executor assigned the wrapper follow-up using T02’s reviewed byte validation. Preserve the M0 key format.

- in_review — PR #28 at 4bdef1b. Fresh reviewer assigned to verify the shared key check and M0 compatibility.

- in_review — APPROVE. Hosted run 49045620896 passed. The independent Web Crypto checks passed in both directions, as did 357 unit tests after an unchanged rerun.

- done — PR #28 squash-merged. The M0 wrapper and document API now share private native byte validation. M0 format compatibility verified.
