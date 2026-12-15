# 0015 Exact arithmetic for equity

| Field | Value |
| --- | --- |
| Status | accepted |
| Date | 2026-12-14 |

## Context

Ownership allocations and per-share prices can produce recurring decimal values. The engine must
preserve those values exactly across calculations and choose a rounding policy at each output
boundary. [Decision 0013](0013-equity-boundaries.md) requires pure TypeScript, exact ratios and
bounded work.

## Decision

The private workspace package `@opencharter/equity` starts at version `0.0.0`. Its `ExactValue`
type stores a numerator and a positive denominator as reduced native `bigint` values. Construction
accepts bounded decimal strings and `bigint` components. `round` returns a scaled integer and
`format` returns decimal text. Both take an explicit scale and rounding mode. `exact` can enforce
integral shares or reject a loss of precision at a decimal boundary. The full API and limits are in
the [package README](../../packages/equity/README.md).

Decimal input is bounded before matching or `BigInt` conversion. Direct ratio components are
checked before reduction. Arithmetic starts from components of at most 512 decimal digits and
forms at most two products in any numerator or denominator, so the Euclidean reduction processes
at most 1,025-digit intermediates. The Euclidean loop reduces the larger operand by at least half
every two remainder steps. Powers of ten used in parsing and rounding have exponents from 0 to 64.
Invalid inputs produce fixed error messages that omit the input value.

## Toolchain and licence

The package inherits the workspace TypeScript 6.0.3 configuration with target ES2022 and the
project's Node.js 24 and pnpm 12.25.1 versions. Tests use the workspace's Vitest 5.1.2. Native
`BigInt` provides the integer operations, so the lockfile records only a new workspace importer.
No dependencies or runtime settings are added. The package manifest uses SPDX
`AGPL-3.0-or-later`, consistent with [decision 0001](0001-licences.md). Existing tooling pins are
documented in [decision 0002](0002-versions.md).
