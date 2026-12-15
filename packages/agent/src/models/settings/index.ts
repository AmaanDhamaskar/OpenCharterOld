import { z } from "zod";

const tasks = ["default", "extraction", "drafting", "reasoning"] as const;
const providerSchema = z.enum([
  "openai",
  "anthropic",
  "google",
  "openai-compatible",
]);
const modelSchema = z
  .string()
  .max(200)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:-]*)*$/);
const credentialSchema = z
  .string()
  .max(4096)
  .regex(/^[\x21-\x7e]+$/);
const endpointSchema = z
  .string()
  .max(2048)
  .regex(/^https:\/\/[A-Za-z0-9.:[\]-]+(?:\/[A-Za-z0-9._~/-]*)?$/);

const tokenSchema = z.string().regex(/^[1-9][0-9]{0,9}$/);
const usdSchema = z.string().regex(/^(?:0|[1-9][0-9]{0,6})(?:\.[0-9]{1,6})?$/);
// Keep limits in the same units and range as the agent run registry.
const maxTokens = 1_000_000_000;
const maxUsdMicros = 1_000_000_000_000n;
const usdMicros = 1_000_000n;

export type ModelTask = (typeof tasks)[number];
type ModelProvider = z.infer<typeof providerSchema>;
type Environment = Readonly<Record<string, string | undefined>>;
type ModelRoute = Readonly<
  {
    model: string;
    inputUsdMicrosPerMillionTokens: number;
    outputUsdMicrosPerMillionTokens: number;
  } & (
    | { provider: Exclude<ModelProvider, "openai-compatible"> }
    | { provider: "openai-compatible"; baseUrl: string }
  )
>;

export type EnabledModelSettings = Readonly<{
  enabled: true;
  routes: Readonly<Record<ModelTask, ModelRoute>>;
  maxInputTokens: number;
  maxOutputTokens: number;
  perRunUsdMicros: number;
  monthlyUsdMicros: number;
}>;
export type ModelSettings = EnabledModelSettings | Readonly<{ enabled: false }>;

const routeFields = [
  "PROVIDER",
  "MODEL",
  "API_KEY",
  "BASE_URL",
  "INPUT_USD_PER_MILLION_TOKENS",
  "OUTPUT_USD_PER_MILLION_TOKENS",
] as const;
type RouteField = (typeof routeFields)[number];

const enabledKey = "LLM_ENABLED";
const inputTokensKey = "LLM_MAX_INPUT_TOKENS";
const outputTokensKey = "LLM_MAX_OUTPUT_TOKENS";
const runLimitKey = "LLM_RUN_BUDGET_USD";
const monthlyLimitKey = "LLM_MONTHLY_BUDGET_USD";
const knownKeys = new Set([
  enabledKey,
  inputTokensKey,
  outputTokensKey,
  runLimitKey,
  monthlyLimitKey,
  ...tasks.flatMap((task) => routeFields.map((field) => routeKey(field, task))),
]);
const credentials = new WeakMap<
  EnabledModelSettings,
  Readonly<Record<ModelTask, string>>
>();

function routeKey(field: RouteField, task: ModelTask): string {
  const suffix = task === "default" ? "" : "_" + task.toUpperCase();
  return "LLM_" + field + suffix;
}

function read(env: Environment, key: string): string | undefined {
  const value = Object.hasOwn(env, key) ? env[key] : undefined;
  return value === "" ? undefined : value;
}

function invalid(key: string): never {
  throw new Error("Invalid model configuration for " + key + ".");
}

function validate<T>(env: Environment, key: string, schema: z.ZodType<T>): T {
  const parsed = schema.safeParse(read(env, key));
  if (!parsed.success) invalid(key);
  return parsed.data;
}

function readTokens(env: Environment, key: string): number {
  const tokens = Number(validate(env, key, tokenSchema));
  if (tokens > maxTokens) invalid(key);
  return tokens;
}

function readUsdMicros(env: Environment, key: string): number {
  const [whole, fraction = ""] = validate(env, key, usdSchema).split(".");
  const amount = BigInt(whole) * usdMicros + BigInt(fraction.padEnd(6, "0"));
  if (amount === 0n || amount > maxUsdMicros) invalid(key);
  return Number(amount);
}

function readEndpoint(env: Environment, key: string): string {
  const value = validate(env, key, endpointSchema);
  const url = URL.parse(value);
  if (
    !url ||
    !url.hostname ||
    value.split("/").some((segment) => segment === "." || segment === "..")
  ) {
    invalid(key);
  }
  return url.href;
}

function readRoute(env: Environment, task: ModelTask) {
  const baseUrlKey = routeKey("BASE_URL", task);
  const provider = validate(env, routeKey("PROVIDER", task), providerSchema);
  const model = validate(env, routeKey("MODEL", task), modelSchema);
  const credential = validate(env, routeKey("API_KEY", task), credentialSchema);
  const inputUsdMicrosPerMillionTokens = readUsdMicros(
    env,
    routeKey("INPUT_USD_PER_MILLION_TOKENS", task),
  );
  const outputUsdMicrosPerMillionTokens = readUsdMicros(
    env,
    routeKey("OUTPUT_USD_PER_MILLION_TOKENS", task),
  );

  const common = {
    model,
    inputUsdMicrosPerMillionTokens,
    outputUsdMicrosPerMillionTokens,
  };
  if (provider === "openai-compatible") {
    const baseUrl = readEndpoint(env, baseUrlKey);
    return {
      route: Object.freeze({ ...common, provider, baseUrl }),
      credential,
    };
  }
  if (read(env, baseUrlKey) !== undefined) invalid(baseUrlKey);
  return { route: Object.freeze({ ...common, provider }), credential };
}

export function readModelSettings(env: Environment): ModelSettings {
  const enabled = read(env, enabledKey);
  if (enabled === undefined || enabled === "0") {
    return Object.freeze({ enabled: false });
  }
  if (enabled !== "1") invalid(enabledKey);
  const unknownKey = Object.keys(env).some(
    (key) => key.startsWith("LLM_") && !knownKeys.has(key),
  );
  if (unknownKey) {
    throw new Error("Unknown model configuration variable.");
  }

  const maxInputTokens = readTokens(env, inputTokensKey);
  const maxOutputTokens = readTokens(env, outputTokensKey);
  const perRunUsdMicros = readUsdMicros(env, runLimitKey);
  const monthlyUsdMicros = readUsdMicros(env, monthlyLimitKey);
  if (perRunUsdMicros > monthlyUsdMicros) invalid(runLimitKey);

  const defaultRoute = readRoute(env, "default");
  function resolve(task: ModelTask) {
    const hasOverride = routeFields.some(
      (field) => read(env, routeKey(field, task)) !== undefined,
    );
    return hasOverride ? readRoute(env, task) : defaultRoute;
  }

  const extraction = resolve("extraction");
  const drafting = resolve("drafting");
  const reasoning = resolve("reasoning");
  const settings: EnabledModelSettings = Object.freeze({
    enabled: true,
    routes: Object.freeze({
      default: defaultRoute.route,
      extraction: extraction.route,
      drafting: drafting.route,
      reasoning: reasoning.route,
    }),
    maxInputTokens,
    maxOutputTokens,
    perRunUsdMicros,
    monthlyUsdMicros,
  });

  credentials.set(settings, {
    default: defaultRoute.credential,
    extraction: extraction.credential,
    drafting: drafting.credential,
    reasoning: reasoning.credential,
  });
  return settings;
}

// Worker adapters retrieve one credential from the original settings object.
export function readModelCredential(
  settings: EnabledModelSettings,
  task: ModelTask,
): string {
  const routes = credentials.get(settings);
  if (!routes || !Object.hasOwn(routes, task)) {
    throw new Error("Model credential is unavailable.");
  }
  return routes[task];
}
