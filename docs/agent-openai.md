# Worker OpenAI chat

The internal `prepareOpenAIChat(settings, task, turn, schema)` accepts the original
[worker model settings](agent-model-settings.md), a [prepared input turn](agent-inputs.md) and
a trusted Zod result schema. The selected route must be `openai` or `openai-compatible` and carry
the verified per-attempt input and output ceilings. Use a strict object schema with required
properties. Use nullable fields to represent absent values. The adapter returns
`invalid_schema` for unsupported schemas during preparation, before exposing a reservable
attempt or performing DNS, HTTPS or model work.

A prepared attempt contains the original route evidence and an `invoke(signal?)` function.
The worker budget guard must commit a reservation for this evidence before invoking the
attempt. Each prepared attempt allows one invocation, including replays, concurrent calls and
calls that end in an uncertain outcome. The internal LangChain chat model is invoked with
[the agent privacy guard](agent-privacy.md), explicit non-streaming settings, caching disabled
and zero retries. It uses no provider SDK. The credential stays in the
[guarded HTTPS transport](agent-model-transport.md).

## Result schemas

Both routes validate the final Zod input JSON Schema against the same inline subset.

- Use a strict, non-nullable object at the root. Every object requires all declared
  properties exactly once and sets `additionalProperties: false`. Use `z.strictObject`
  for nested objects too. The property name `__proto__` is unsupported.
- Use homogeneous arrays with one item schema, or string, finite number, integer,
  boolean and null values. Nested `anyOf` has at least two inline alternatives.
  Type arrays pair exactly one supported type with null.
- Use string titles and descriptions, distinct scalar enum values or one scalar const
  matching the node's type. A nullable type array with an enum includes null and at least
  one non-null value. Use safe integers for integer literals. Annotations, property names,
  and string literals must be well-formed Unicode.
- Arrays may have nonnegative integer `minItems` and `maxItems`. Numeric nodes may
  have finite inclusive or exclusive bounds or a positive `multipleOf`. Bounds must admit
  a finite JavaScript number or a safe integer for integer nodes. Use bounds, `multipleOf`,
  and scalar literals as separate schema forms.
- Use local Zod refinements for checks outside this subset, including string lengths
  and patterns. Optional keys, tuples, untyped values, references, definitions,
  `oneOf`, formats and other keywords are rejected when emitted.

The schema can have 10 levels including the root, property schemas, item schemas and union
alternatives. Even at that limit the result and its wrapper use at most 11 of the JSON
decoder's 64 object or array levels. The adapter allows up to 5,000 properties and 1,000
enum values across the entire schema. Property names, string enum values and string
constants share a budget of 120,000 UTF-16 code units. An enum with more than 250
values may use at most 15,000 units. The serialized schema is capped at 256 KiB.
Preparation budgets space for a compact result embedded in the completion's JSON string.
The check adds all required fields, multiplies nested array minima, and takes the
smallest budget among alternatives. It counts string escapes and budgets 32 bytes for
each number without a literal constraint. The limit is 4 MiB minus 1 KiB of headroom
for the response envelope.

Select a model that accepts the keywords used by the result schema. Fine-tuned models
and compatible endpoints can have additional restrictions. Configuration continues to use
the existing worker model settings. The adapter sends the checked schema and applies the
original Zod parser to the result, including local refinements.

## Protocol

The request uses one non-streaming Chat Completions choice, a strict `json_schema` response
format and `max_completion_tokens` set to the verified output ceiling. OpenAI defaults to one
choice when `n` is omitted, as newer models require. Compatible endpoints receive `n: 1`.
The ceiling covers visible and hidden tokens, including reasoning. `store: false` opts out
of storage for distillation and evaluation when the provider supports the OpenAI flag. The
deployer must verify the endpoint's data handling and billing for the configured model and account.

System instructions and each ordered untrusted user envelope retain their original text and
roles. Configure a model that accepts server instructions in the `system` role. Models that
require the `developer` role for these instructions are outside the supported dialect.
The request disables parallel tool calls and sends no native tool declarations. Use a schema
that describes the allowed result. For a read or draft proposal, describe the relevant
tool intents in the trusted schema and validate the proposal with the same prepared turn's
`parseIntent` before dispatch. The schema does not grant authority. All native tool and legacy
function calls receive a denial.

Only one final assistant choice at index zero with a `stop` finish reason can produce a value.
The adapter denies refusals, incomplete or filtered choices, unsupported message fields,
duplicate JSON keys and locally invalid results. Result numbers use normal JavaScript number
semantics. Use strings in the result schema when a field needs exact decimal or integer
representation. Each result passes the original Zod schema before release.

A compatible endpoint must support this request dialect and response envelope, including
structured outputs, a hard completion cap, storage opt-out, and authoritative whole-token
usage totals. The adapter accepts a provider's resolved model identifier in the response.
Verify aliases, price limits, both ceilings, and usage behavior for the entire route. Omitted
or null usage detail containers and omitted cache-read or reasoning counters mean zero for
those categories. Leave billing evidence unset when this interpretation or the overall usage
contract cannot be verified. The adapter sends one request and has no downgrade or fallback.

## Usage for the budget guard

- `complete` carries the exact normalized [T09 usage](agent-usage.md) from the final response and
  an independent `output` result. The adapter verifies billing for a final completion even if
  its choice count, finish reason, assistant message or structured result fails validation.
  Apply settlement first, including its halt decision on reported overruns, before using output.
- `invalid-usage` indicates inconsistent or unsupported reported billing fields. Retain the full
  reservation and halt the run through the worker guard.
- `missing-usage`, `timeout` and `ambiguous` retain the reservation. These include cancellation,
  failed HTTP requests and JSON whose usage numbers cannot be decoded exactly.

The usage decoder checks the combined total and verifies cached input and reasoning output
against their respective totals. The transport preserves integer syntax and rejects duplicate
keys before the adapter sees the report. Usage uses text input and output rates. Schemes that
report nonzero audio, image, cache-write, or predicted-output counters are outside this contract.
Unknown usage fields are invalid. Routes whose verified prices cannot cover all billed
categories must remain disabled.

## Sources and licences

The adapter uses the existing MIT-licensed LangChain Core and Zod packages and the Node.js
standard library (MIT with third-party notices). OpenCharter code is AGPL-3.0-or-later.
Tests use synthetic fixtures with mocked DNS, HTTPS and diagnostic sinks. This task adds
no dependencies.

- [OpenAI Chat Completions reference](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)
- [OpenAI structured outputs guide](https://developers.openai.com/api/docs/guides/structured-outputs)
- [OpenAI CLI structured output checks and limits](https://github.com/openai/openai-cli/blob/748c41157600a955127701ed5e4914516f1fd6cc/docs/schema.md#what-the-checks-cover)
- [OpenAI Java SDK strict schema keyword tests](https://github.com/openai/openai-java/blob/920875b9fb1a47c8c5f50170f706dd096cbc8d69/openai-java-core/src/test/kotlin/com/openai/core/StructuredOutputsTest.kt)
- [OpenAI Chat Completions types](https://github.com/openai/openai-node/blob/main/src/resources/chat/completions/completions.ts)
- [OpenAI completion usage types](https://github.com/openai/openai-node/blob/main/src/resources/completions.ts)
- [LangChain Core 1.5.5 BaseChatModel](https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/language_models/chat_models.ts)
- [Zod JSON Schema conversion](https://zod.dev/json-schema)
