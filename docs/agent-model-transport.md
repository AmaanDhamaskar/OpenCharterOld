# Worker model transport

The internal `requestModelJson` function takes the original enabled settings from
[`readModelSettings`](agent-model-settings.md), a task, a serialized JSON body and an optional
abort signal. The caller supplies the provider's request format and validates the returned JSON
against its expected response schema. The transport selects the destination and credential together.

| Provider | HTTPS destination | Credential header |
| --- | --- | --- |
| OpenAI | `api.openai.com/v1/chat/completions` | `Authorization: Bearer` |
| Anthropic | `api.anthropic.com/v1/messages` | `x-api-key` |
| Google | `generativelanguage.googleapis.com/v1beta/models/<model>:generateContent` | `x-goog-api-key` |
| OpenAI-compatible | Append `/chat/completions` to the configured `LLM_BASE_URL` path | `Authorization: Bearer` |

Google accepts a model ID or a `models/<id>` resource name. For a compatible provider, configure
the exact trusted origin and base path. A DNS name needs at least two labels. The URL can specify
an explicit port. The transport excludes URL credentials, query strings, fragments, encoded
characters and ambiguous paths.

The transport resolves both A and AAAA records, validates every returned address and connects to
one validated literal. A literal in the configuration goes through the same address checks. Private,
loopback, link-local, mapped and other special-use addresses are denied. HTTP Host, TLS SNI for
DNS names and certificate identity verification retain the configured hostname. Connections use a
fresh HTTPS agent with no environment proxy, socket reuse, retries, redirects or telemetry.

Requests have a 1 MiB UTF-8 body limit. Responses have a 16 KiB header limit and a 4 MiB body
limit. The 30-second deadline and caller cancellation cover DNS, connection setup, sending,
receiving and JSON decoding. Responses must be successful and contain valid UTF-8 JSON.
The transport requests identity encoding and closes compressed responses without decompressing
them. The result contains either the decoded JSON or a fixed error code. URLs, credentials,
request data, response data and underlying exception text are excluded from errors.

The transport uses Node.js built-ins (MIT, with third-party notices in Node.js's distribution).
It adds no package dependencies. Tests mock the resolver and HTTPS request and use synthetic data.

## Response usage for T19 through T21

The transport checks a response before converting JSON numbers. It rejects duplicate keys
throughout the response, including names that are equal after decoding escapes. Objects and
arrays may nest up to 64 levels. The scanner and native decoder each make a bounded pass over
the response bytes. The raw response and numeric tokens remain inside the transport.

In the top-level `usage` (OpenAI, compatible chat and Anthropic) and `usageMetadata` (Google)
fields, every numeric value, including values in nested objects or arrays, must use unsigned
integer JSON syntax and fit within JavaScript's safe integer range. On the configured Google
route, the same rule applies to `tokenCount` on objects directly within the top-level
`candidates` array. Rejected forms include negative zero, fractions, scientific notation and
integers above `Number.MAX_SAFE_INTEGER`. Decimals elsewhere decode normally, including in
unrelated metadata with the same field names. Invalid JSON, duplicate keys, excessive nesting
and invalid usage numbers all return `invalid_json`.

Adapters should validate authoritative usage in the provider's documented container using
strict numeric fields. The transport preserves valid integers but leaves strings, null and
other non-numeric values for schema validation. Never coerce those values to numbers or use
figures from outside the supported containers as billing evidence. A JSON rejection leaves
the attempt ambiguous and retains the full reservation. Schema validation, consistency
checks and settlement use the [per-call usage contract](agent-usage.md).

The decoding rules require no additional configuration or dependencies.
