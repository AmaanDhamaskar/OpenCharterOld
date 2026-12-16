# Worker OpenAI chat

The internal `prepareOpenAIChat(settings, task, turn, schema)` accepts the original
[worker model settings](agent-model-settings.md), a [prepared input turn](agent-inputs.md) and
a trusted Zod result schema. The selected route must be `openai` or `openai-compatible` and carry
the verified per-attempt input and output ceilings. Use a strict object schema with required
properties. Use nullable fields to represent absent values. Nested objects also need strict
schemas. Use the subset supported by the configured endpoint and model.

A prepared attempt contains the original route evidence and an `invoke(signal?)` function.
The worker budget guard must commit a reservation for this evidence before invoking the
attempt. Each prepared attempt allows one invocation, including replays, concurrent calls and
calls that end in an uncertain outcome. The internal LangChain chat model is invoked with
[the agent privacy guard](agent-privacy.md), explicit non-streaming settings, caching disabled
and zero retries. It uses no provider SDK. The credential stays in the
[guarded HTTPS transport](agent-model-transport.md).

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
- [OpenAI Chat Completions types](https://github.com/openai/openai-node/blob/main/src/resources/chat/completions/completions.ts)
- [OpenAI completion usage types](https://github.com/openai/openai-node/blob/main/src/resources/completions.ts)
- [LangChain Core 1.5.5 BaseChatModel](https://github.com/langchain-ai/langchainjs/blob/%40langchain/core%401.5.5/libs/langchain-core/src/language_models/chat_models.ts)
- [Zod JSON Schema conversion](https://zod.dev/json-schema)
