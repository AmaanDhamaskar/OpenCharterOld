# Equity arithmetic

`@opencharter/equity` provides exact arithmetic for share counts, money, prices and ownership ratios.
Use `bigint` for whole shares and decimal strings for money, prices and rates. Callers choose the
units and when to round. Every `ExactValue` is immutable and stores a reduced ratio with a positive
denominator. Zero is always `0n / 1n`.

```ts
import { ExactValue } from "@opencharter/equity";

const shares = ExactValue.fromInteger(3n);
const amount = ExactValue.fromDecimal("100.00");
const price = amount.divide(shares); // exactly 100 / 3

price.format(2, "half-even"); // "33.33"
amount.round(2, "exact"); // 10000n cents
price.multiply(shares).compare(amount); // 0
```

## API

| API | Result |
| --- | --- |
| `ExactValue.fromInteger(value)` | Exact value from a `bigint`. |
| `ExactValue.fromRatio(numerator, denominator)` | Reduced ratio from two `bigint` components. A negative denominator moves its sign to the numerator. |
| `ExactValue.fromDecimal(text)` | Exact value parsed from a decimal string. |
| `value.numerator`, `value.denominator` | Read-only reduced `bigint` components. A denominator of `1n` identifies an integer. |
| `value.compare(other)` | `-1`, `0` or `1` for values respectively less than, equal to or greater than `other`. |
| `value.add(other)`, `value.subtract(other)`, `value.multiply(other)`, `value.divide(other)` | New exact value. Dividing `1` by `3` preserves the ratio `1 / 3`. |
| `value.round(scale, mode)` | `bigint` count of units of `10^-scale`. A scale of `0` yields whole units. |
| `value.format(scale, mode)` | Fixed-point decimal text with exactly `scale` fractional digits, ASCII digits and a decimal point at positive scales. Rounded zero has no sign. |

## Decimal grammar and limits

Decimal strings match `[+-]?[0-9]+(?:\.[0-9]+)?` in full. A sign and a fractional part are optional.
Leading and trailing zeros are allowed and count toward the digit limit. Whitespace, separators,
exponents and special values are invalid. The maximum is `MAX_DECIMAL_DIGITS` (128) digits total,
including at most `MAX_SCALE` (64) digits after the decimal point. Rounding and formatting also
accept integer scales from 0 through 64.

Each integer or ratio component supplied as a `bigint` can have up to `MAX_COMPONENT_DIGITS` (512)
decimal digits by magnitude. Arithmetic applies that limit to each component after reducing the
result. An intermediate value can be larger when the exact result reduces to within the limit.

| Error | When it is thrown |
| --- | --- |
| `TypeError` | An input has the wrong type, an operand is not an `ExactValue`, or the rounding mode is missing or unknown. Inputs are never coerced. |
| `SyntaxError` | A decimal string within the preliminary length limit fails the grammar. |
| `RangeError` | A string exceeds the preliminary length limit of 130 characters or the digit or fractional limits, a scale is outside the supported integers, a ratio component is too large, a divisor is zero, or `exact` cannot represent the value at the requested scale. |

## Rounding modes

Rounding occurs only through `round` and `format`. Both require the caller to supply a mode.

| Mode | Rule | `2.5` at scale 0 | `-2.5` at scale 0 |
| --- | --- | --- | --- |
| `exact` | Require an exactly representable value. | Error | Error |
| `toward-zero` | Discard the fractional remainder. | `2` | `-2` |
| `floor` | Choose the next unit toward negative infinity. | `2` | `-3` |
| `ceil` | Choose the next unit toward positive infinity. | `3` | `-2` |
| `half-away-from-zero` | Choose the nearest unit and move away from zero on a tie. | `3` | `-3` |
| `half-even` | Choose the nearest unit and select the even scaled integer on a tie. | `2` | `-2` |

The package uses platform `BigInt` with no runtime dependencies or configuration. See
[decision 0015](../../docs/decisions/0015-equity-arithmetic.md) for the toolchain and licence.

## Testing exact values

Use `expect(actual.compare(expected)).toBe(0)` to compare two `ExactValue` instances, or assert
their reduced `numerator` and `denominator` directly. Vitest's object equality can treat different
`ExactValue` instances as equal because their ratio components are private.

For nested results, use a test-local projection that converts each `ExactValue` to its reduced
ratio before deep comparison. Check for `ExactValue` before walking arrays and plain record fields
so exact values in nested allocations and optional fields are included.
