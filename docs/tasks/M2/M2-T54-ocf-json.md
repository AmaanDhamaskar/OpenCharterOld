# M2-T54 Decode strict lossless OCF JSON bytes

| Field | Value |
| --- | --- |
| Milestone | M2 |
| State | done |
| Branch | task/M2-T54-ocf-json |
| Base | milestone/M2 |
| Depends on | T01, T02 |
| Requirements | EQ-1, EQ-2, REC-8 |
| Security-sensitive | yes |

## Goal

Separate byte decoding from T12 package assembly. Handle untrusted bytes before JSON parsing can lose duplicate keys or round numeric tokens.

## Scope

Only internal packages/equity/src/ocf/json-bytes.ts, related tests and docs/ocf-json.md. No public exports, schema or package file changes. T05 performs decoded shape and schema checks.

Work only in these areas, their tests and directly related documentation. Follow [decision 0013](../../decisions/0013-equity-boundaries.md) and the [product requirements](../../PRODUCT.md). Do not edit applied migrations, other tasks’ code, review files or the build ledger.

## Acceptance criteria

- [ ] Return one stable JSON value from a bounded buffer of strict UTF-8. Reject malformed text, lone surrogates, NUL, duplicate keys after escape decoding, unsafe property names, lossy or nonintegral number tokens, negative zero and out-of-budget inputs. Check depth and resource limits before expensive work. Keep decimal strings exact. Return only fixed diagnostics. No callbacks, filesystem or network.
- [ ] Test syntax errors, invalid UTF-8 and byte boundaries, escaped and nested duplicates, safe integer boundaries, fractions rounded to integers, huge exponents, underflow, malformed escapes, extra roots, precise strings and allocation limits. Document the function, byte and decoded limits, and how to use it before T05 validation. Match T05 limits of 40 edges, 100,000 values, 10,000 array entries, 128 object fields, 16,384 UTF-16 units per string and 4,194,304 total. Permit up to 8 MiB per file subject to those limits.
- [ ] Frozen install, lint, typecheck and unit tests pass. Run isolated database tests on SQL changes and browser tests on interactive paths. Test expected denials as well as success. Apply SECURITY.md section 5 on sensitive changes. No live model calls, real data or credential output.
- [ ] Document any configuration or API changes, including dependency versions and licensing.

## Log

- todo — Wait for T01, T02.

- in_progress — Executor assigned strict byte decoding for T12. Check duplicate keys and original numeric tokens before JSON loses information. Internal code only.

- in_review — PR #115 at 070559c. Fresh independent review assigned.

- in_review — APPROVE. Hosted run 49277625414 passed. Independent checks included 16,000 exact numeric tokens, decoding limits, UTF-8 and escaped duplicate keys.

- done — PR #115 squash-merged. Bounded UTF-8 and JSON decoder before T05 application. T12 owns collection integrity.
