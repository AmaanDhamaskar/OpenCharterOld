# Worker model settings

Agent model settings are disabled when `LLM_ENABLED` is absent, empty or `0`. The private
worker can pass its environment to `readModelSettings`. The reader takes an explicit environment
object and validates it without I/O or changes to the environment. Keep configuration disabled
until the worker has the guarded transport and atomic spend controls. Setting `LLM_ENABLED=1`
validates the configuration. All other flag values are errors.

Use the deployment's private worker environment or its local worker environment file. Use
[.env.example](../.env.example) as a list of variable names. Keep model credentials out of web
and browser environments, source control, and diagnostics. Inject credentials as deployment
secrets. Leave settings for SDK tracing, telemetry and proxies out of the model configuration.
The settings reader ignores them and reads no provider SDK keys.

## Routing

Use these fields for the default route. To override extraction, drafting or reasoning, append
`_EXTRACTION`, `_DRAFTING` or `_REASONING` to every field name in that route. A wholly absent
or empty override inherits the complete default route. A configured override needs its own
provider, model, credential and both prices, even when it uses the default provider or model.
The base URL follows the provider rule for that override. Unknown `LLM_` variable names and
partial overrides cause configuration validation to fail when enabled.

| Variable | Required value |
| --- | --- |
| `LLM_PROVIDER` | `openai`, `anthropic`, `google` or `openai-compatible` |
| `LLM_MODEL` | Provider-specific model ID, using a single identifier or slash-separated identifiers |
| `LLM_API_KEY` | Explicit credential for this route as a single value without whitespace |
| `LLM_BASE_URL` | HTTPS base URL for `openai-compatible` only |
| `LLM_INPUT_USD_PER_MILLION_TOKENS` | Positive USD bound for one million input tokens on the selected provider and model |
| `LLM_OUTPUT_USD_PER_MILLION_TOKENS` | Positive USD bound for one million output tokens on the selected provider and model |

For the three named providers, the worker adapter must use the selected provider's official
destination. For `openai-compatible`, provide the trusted endpoint's base URL, such as
`https://models.example.invalid/v1`. URL credentials, query strings, fragments, percent encoding
and dot segments are refused. Enter any required authorization value in the route credential field.
The worker transport owns destination resolution and enforcement. A failed route has no fallback.

The resulting settings can be serialized without the configured credentials. An adapter can
retrieve the credential for its selected task by passing the original validated settings object to
`readModelCredential`. A serialized or copied settings object cannot retrieve credentials. Validation
errors report the known variable name or a generic message and omit all configuration values.

## Per-attempt billing ceilings

| Variable | Unit and range |
| --- | --- |
| `LLM_MAX_BILLABLE_INPUT_TOKENS` | Worst-case whole billable input tokens per attempt, 1 to 1,000,000,000 |
| `LLM_MAX_BILLABLE_OUTPUT_TOKENS` | Worst-case whole billable output tokens per attempt, 1 to 1,000,000,000 |

Set both values in the private worker environment to attest that you verified the route's
billing contract. Use the same task suffixes as for the route fields. When both values are
blank or absent, configuration can still be checked offline and the route has no billing
evidence. A partial pair is invalid. Setting either suffixed field starts an explicit override
and requires all its routing fields. Only a task inheriting the whole default route inherits
its ceilings. A complete override with a blank pair has no billing evidence of its own.

For the configured provider, model, endpoint and credential account, verify the provider's
documented billing and enforcement for the exact request modes the adapter allows. Bound input
for the whole serialized request, including instructions, history, tools, schemas, tool results,
message wrappers, cached tokens and any provider-added tokens. Bound output for every candidate
and every billed token, including hidden reasoning and tool output. Verify that the route prices
cover the most expensive applicable token classes and any billing overhead represented in the
totals. Reverify the contract when the model, endpoint, account, pricing or request modes change.
Leave the pair blank for billing schemes whose full token usage or maximum charge cannot be
bounded by these counts and prices. A character estimate and the run allowances below are
insufficient evidence.

The worker guard in M3-T18 must call `readModelBillingEvidence` for the selected task using the
original validated settings and deny before I/O when the helper returns no evidence. Pass the
frozen evidence to `reserveModelUsage` for that same settings object and task. Provider adapters
in M3-T19 through M3-T21 must keep the actual request and all billable usage within the verified
contract, including enforcing applicable generation limits and refusing unsupported request modes.

## Spend limits

| Variable | Unit and range |
| --- | --- |
| `LLM_MAX_INPUT_TOKENS` | Whole input tokens per run, 1 to 1,000,000,000 |
| `LLM_MAX_OUTPUT_TOKENS` | Whole output tokens per run, 1 to 1,000,000,000 |
| `LLM_RUN_BUDGET_USD` | Maximum cost per run in USD |
| `LLM_MONTHLY_BUDGET_USD` | Maximum cost per month in USD, at least the per-run limit |

Use plain decimal USD with up to six decimal places. All money fields, including the per-million
token price fields, accept 0.000001 through 1,000,000 USD and are stored as exact integer
millionths of a US dollar. Token counts and cost units match the agent run registry. Fractional
tokens, leading zeros, whitespace, currency signs, exponent notation, excess decimal places and
out-of-range amounts are errors. The value `0` cannot disable a limit.

Set the input and output prices to conservative upper bounds for the selected model, account and
endpoint. Cover all applicable token classes, including cached inputs and reasoning output. If a
listed upper bound has finer precision, enter the next larger representable value. Use mocked
models when checking this configuration. See [per-call model usage](agent-usage.md) for the
reservation and settlement calculations.

The settings reader uses the agent package's existing Zod dependency (MIT). It introduces no
dependencies or provider SDK imports.
