# Worker Anthropic chat

The internal `prepareAnthropicChat(settings, task, turn, schema)` takes the original
[worker model settings](agent-model-settings.md), a [prepared input turn](agent-inputs.md)
and a trusted Zod result schema. It returns the route evidence and a single-use
`invoke(signal?)` function. The worker budget guard must reserve that evidence before
invocation. A cancelled, failed or concurrent invocation cannot reuse the attempt.

## Configuration

Select `LLM_PROVIDER=anthropic`. Set `LLM_MODEL` to a Claude model that supports non-streaming
Messages with native JSON structured output, standard service and disabled thinking on
Anthropic API version `2023-06-01`. Set `LLM_API_KEY` to the private worker credential and
leave `LLM_BASE_URL` unset. Task-specific overrides inherit or replace the full route as
described in the model settings guide. Set both `LLM_MAX_BILLABLE_INPUT_TOKENS` and
`LLM_MAX_BILLABLE_OUTPUT_TOKENS` for the selected route. The input bound must cover the entire
request, including the system instructions, user envelopes, output schema and provider-added
tokens. The output bound becomes the request's `max_tokens`.

The input price must cover the highest billed input rate for the configured route, including
cache creation and reads. Verify both bounds and both prices for the model and account.
Leave the evidence unset when the provider contract cannot fit the two configured token rates.
Review the provider's data handling for the account before enabling that route.

## Protocol

The [guarded transport](agent-model-transport.md) posts once to
`https://api.anthropic.com/v1/messages` with `x-api-key` and `anthropic-version: 2023-06-01`.
The private LangChain chat model runs through [the privacy guard](agent-privacy.md) with
caching, retries and streaming disabled. A cancellation or transport deadline stops the request.
Provider status failures, including API version or model incompatibility, return fixed failure
codes without provider diagnostics. The adapter sends no beta headers and has no fallback.

The adapter sends trusted instructions in the top-level `system` field. It keeps every
ordered, labelled data envelope in a `user` message and requires at least one such message.
The request has no tools, media, caching directives or stop sequences. Use a strict object
schema with required properties and strict nested objects. The adapter accepts primitives,
scalar literals and enums, homogeneous arrays and unions of supported shapes. Literal and
enum values must match the declared scalar type, and numbers must be finite. Mixed enums
are written as unions of typed enums. Use nullable fields to represent absent values.

The adapter allows up to 16 union schema nodes across the entire normalized request schema.
Each `anyOf` schema node counts once, including unions generated from mixed literals or type
arrays and unions inside object properties, array items and union branches. A request above
this limit returns `invalid_schema` during preparation, before DNS or HTTP.

A schema path may contain up to 63 objects and arrays combined, counting the root object.
Union alternatives share their parent's depth. The decoder uses one additional array level
around the answer. Tuples, unconstrained values, open records, schema references and
invalid keyword values return `invalid_schema` during preparation, before DNS or HTTP.

The request passes the supported JSON Schema to `output_config.format`. Array size bounds
must be nonnegative safe integers. Only `minItems` values of 0 or 1 go to the provider.
Larger minima, array maxima and common string and number constraints stay in local validation.

The reply must be a final assistant message stopped by `end_turn` with exactly one text
block containing a single JSON value. Tool blocks, citations, incomplete stops, refusals,
unknown content and duplicate JSON keys receive a denial. The original Zod schema validates
the value before release. For read or draft proposals, apply the prepared turn's `parseIntent`
before dispatch. Use strings for answer fields that need exact decimal or integer representation.

## Usage

`inputTokens` adds Anthropic's uncached input, cache creation and cache read counts.
`cachedInputTokens` reports cache reads. `outputTokens` already includes billed reasoning
tokens. `reasoningOutputTokens` reports the optional thinking count from the output breakdown.
Optional or null cache counters and an absent or null thinking breakdown represent zero for
those categories. When present, the cache creation breakdown must sum to the reported creation
count. Positive server-tool usage, nonstandard service or speed, unknown fields, and inexact
or inconsistent counts are denied. The transport checks whole-token syntax before JSON
number conversion.

- `complete` carries exact [normalized usage](agent-usage.md) and a separate output result.
  Settle the usage and apply the guard's halt decision before using output. Verified overrun
  counts are returned with the output denied.
- `invalid-usage` signals unsupported or inconsistent billing evidence. The worker guard
  retains the reservation and halts the run.
- `missing-usage`, `ambiguous` and `timeout` retain the reservation. Cancellation, a denied
  request and malformed wire JSON can leave the provider charge uncertain.

## Sources and licences

The adapter uses the existing MIT-licensed LangChain Core and Zod dependencies and the
Node.js standard library (MIT with third-party notices). OpenCharter code is AGPL-3.0-or-later.
Tests mock the network and diagnostics with synthetic data. This task adds no dependencies.

- [Anthropic Messages reference](https://platform.claude.com/docs/en/api/messages/create)
- [Anthropic structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)
- [Anthropic TypeScript SDK schema transformer](https://github.com/anthropics/anthropic-sdk-typescript/blob/sdk-v0.137.0/src/lib/transform-json-schema.ts)
- [Anthropic prompt caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)
- [Anthropic Messages types for the pinned API version](https://github.com/anthropics/anthropic-sdk-typescript/blob/sdk-v0.137.0/src/resources/messages/messages.ts)
- [Anthropic client version header](https://github.com/anthropics/anthropic-sdk-typescript/blob/sdk-v0.137.0/src/client.ts#L1952)
- [LangChain Core 1.5.5 BaseChatModel](https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/language_models/chat_models.ts)
- [Zod JSON Schema conversion](https://zod.dev/json-schema)
