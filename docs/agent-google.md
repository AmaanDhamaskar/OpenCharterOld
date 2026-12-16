# Worker Google chat adapter

The internal adapter prepares a single Gemini Developer API `generateContent` attempt for the
selected worker task. Give its billing evidence to the [spend guard](agent-usage.md) before invoking
the attempt. The invocation uses the private LangChain runtime and the
[guarded HTTPS transport](agent-model-transport.md). It has no SDK retries, streaming, redirects,
fallback routes or separate token-count requests.

## Configuration

Use the [worker model settings](agent-model-settings.md) with `LLM_PROVIDER=google`.
Set `LLM_MODEL` to a model ID or `models/<id>`. The ID starts with an ASCII letter or digit and
may contain ASCII letters, digits, periods, underscores and hyphens. The transport binds the request
to `generativelanguage.googleapis.com/v1beta/models/<id>:generateContent` and sends the route's
`LLM_API_KEY` in the `x-goog-api-key` header. A task override uses its own model, key, prices
and verified billing ceilings.

Select a model that supports system instructions, JSON Schema structured output and bounded
text generation. Set both `LLM_MAX_BILLABLE_INPUT_TOKENS` and `LLM_MAX_BILLABLE_OUTPUT_TOKENS`
only after verifying the exact route and account. The output limit becomes `maxOutputTokens`
on the request. The independent configured ceiling and prices must cover hidden thoughts and
all other billable tokens, including cached prompt tokens. The adapter leaves provider safety
settings and model thinking defaults in effect. Its request enables no tools or explicit caching
and asks for one candidate.

## Request and reply

The adapter sends the input boundary's fixed instructions as `systemInstruction` and the labelled
untrusted sources in order as text parts of the user turn. It requests `application/json` using
`responseJsonSchema` and validates the returned JSON again against the original Zod schema.
The supported schema starts with a strict object and uses strict nested objects, arrays, primitives,
single-type string or finite numeric enums, unions, nullable values, optional properties, finite
numeric ranges and nonnegative safe-integer array length bounds. Minimums must not exceed
maximums. The adapter allows up to 63 nested object, array or union schema nodes along each
path, reserving one level for the decoder's outer array. Unsupported constructs such as open
objects, tuples, recursion and string patterns are refused before dispatch.

Replies require one stopped model candidate with nonempty text and no safety block. Text parts
are concatenated in order. Thought text, tool calls, unrequested tool output and non-text parts
deny the answer. Opaque thought signatures are discarded. Only the validated structured value
can leave the adapter as a successful answer.

Billing uses exact top-level `usageMetadata`. The reported total must match prompt tokens,
candidate tokens, tool-use prompt tokens and hidden thought tokens. Cached tokens are a subset
of prompt tokens, and thought tokens count toward output. The adapter preserves verified usage
independently of the answer, including blocked, incomplete and malformed completions.
Reported per-candidate counts use exact unsigned integer JSON syntax and must agree with the
aggregate candidate count when all are present. For partial reports, subtract the reported counts
first. Every uncounted candidate with visible text or non-text output needs at least one token in
the remainder. Every candidate with nonempty thought text needs at least one token in the separate
thought aggregate, including candidates that also contain visible output. Contradictory counts
retain the full reservation. A prompt-only safety block can settle from verified prompt usage.
Verified overruns are passed to the spend guard even when the answer is denied. Missing,
inconsistent or unsupported billing metadata cannot authorize an answer. Transport and
validation failures return fixed error codes.

The adapter uses the existing MIT-licensed LangChain Core and Zod dependencies and Node.js
built-ins. It adds no dependencies. Tests use fictional data and mocked DNS and HTTPS.

References

- [Google Gemini GenerateContent API](https://ai.google.dev/api/generate-content)
- [Google Gemini structured outputs](https://ai.google.dev/gemini-api/docs/structured-output)
- [LangChain BaseChatModel](https://reference.langchain.com/javascript/classes/_langchain_core.language_models_chat_models.BaseChatModel.html)
