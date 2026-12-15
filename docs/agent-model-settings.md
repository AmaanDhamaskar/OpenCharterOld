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
listed upper bound has finer precision, enter the next larger representable value. Verify that any
other billable usage can be bounded before using that provider. Update the bounds before a change
in model or pricing. Usage arithmetic, durable metering and network requests are subsequent worker
features. Use mocked models when checking this configuration.

The settings reader uses the agent package's existing Zod dependency (MIT). It introduces no
dependencies or provider SDK imports.
