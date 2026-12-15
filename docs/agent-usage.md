# Per-call model usage

The internal usage helpers use [worker model settings](agent-model-settings.md) from T06.
They calculate the maximum charge before an attempt and a settlement from complete usage.
The charge has three integer fields, `inputTokens`, `outputTokens` and `costUsdMicros`,
in the units of the agent run registry. One USD micro is one millionth of a US dollar.

## Before an attempt

Resolve the task's route from the validated settings. Give `reserveModelUsage` bounds from
the trusted adapter for that same route and the exact request it will send. For each direction,
supply either a hard provider-enforced token cap or a proven configured worst case. A provider
cap must apply to every billable token in that direction. For a configured bound, the adapter
must establish that it covers the full serialized request or maximum response, including any
provider additions. A run limit, a requested limit that a provider can ignore, and a text or
character estimate without a proven bound are insufficient. Unknown, unsupported or unbounded
billing modes must be refused before reaching transport.

The input bound covers instructions, history, message and tool wrappers, tools and schemas,
tool results, cached tokens and any extra billable prompt tokens. The output bound covers all
visible and hidden output, including reasoning and tool calls. The adapter must account for
every billable category on the selected model, endpoint and account. Configure the route's
input and output prices to cover the most expensive applicable token classes. If additional
fees, rounding at the provider, or independently billed operations cannot be covered by those
bounds and prices, the request is unbounded under this pricing model.

Multiply each direction's token count by its route price in USD micros per million tokens.
Add the products using integer arithmetic and divide by one million, rounding up to a whole
USD micro. No currency amount is rounded down. The result must fit the remaining input and
output tokens and USD micros for the run, the monthly balance, and the configured ceilings.
The next turn needs a new bound for its full request, including the history and tool results
it carries.

## After an attempt

Normalize complete and authoritative provider usage into total input and output tokens,
their combined total, and the cached input and reasoning output subsets. Use explicit zero
subsets only where the adapter can verify they are absent. Normalize any additional billed
input or output tokens into the corresponding totals. An optional provider charge must be
verified in whole USD micros. The adapter must preserve exact counts and amounts when reading
wire data and avoid truncation or lossy conversions. Normalized usage belongs to the exact
attempt and route on the reservation.

A complete, consistent report within the reservation settles at the same configured prices
using the actual token counts, or the verified reported cost if higher. The helper retains the
full maximum for timeouts, ambiguous failures and missing usage. Malformed reports and token
or cost overruns retain the full maximum and return a halt decision. For partial responses, the
adapter supplies an ambiguous outcome unless it can verify final authoritative usage.

Each attempt requires a separate reservation. Persistent accounting and the worker guard own
atomic balance changes, matching a response to its attempt, enforcing halt decisions, and
preventing a replay from calling a provider a second time. These helpers perform no I/O and
use the existing MIT-licensed Zod dependency. They add no dependencies or provider SDKs.
