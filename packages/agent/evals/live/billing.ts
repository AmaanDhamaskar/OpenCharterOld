import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { z } from "zod";
import {
  readModelCredential,
  readModelSettings,
  type EnabledModelSettings,
} from "../../src/models/settings/index.ts";
import { providerDestination } from "../../src/models/transport/destination.ts";
import {
  liveCaseIds,
  liveResponseSchema,
  type prepareLiveCases,
} from "./cases.ts";

export type Environment = Readonly<Record<string, string | undefined>>;
type Cases = ReturnType<typeof prepareLiveCases>;

const maxEvidenceBytes = 16 * 1024;
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const reference = z.string().trim().min(1).max(256);
const tokens = z.number().int().min(1).max(1_000_000_000);
const rate = z.number().int().min(1).max(1_000_000_000_000);
const billingEvidence = z.strictObject({
  version: z.literal(1),
  route: z.strictObject({
    provider: z.enum(["openai", "anthropic", "google", "openai-compatible"]),
    model: z.string(),
    destination: z.string(),
    inputUsdMicrosPerMillionTokens: rate,
    outputUsdMicrosPerMillionTokens: rate,
  }),
  pricingEvidence: reference,
  recoveryEvidence: reference.optional(),
  cases: z
    .array(
      z.strictObject({
        caseId: z.enum(liveCaseIds),
        requestSha256: digest,
        inputTokens: tokens,
        outputTokens: tokens,
        tokenEvidence: reference,
      }),
    )
    .length(liveCaseIds.length),
});

function parseBillingEvidence(source: string) {
  const value: unknown = JSON.parse(source);
  // Normalize whitespace and string escapes while preserving every key and number.
  // The round trip then detects overwritten keys and rounded numeric literals.
  const compact = source.replace(/"(?:[^"\\]|\\.)*"|[\t\n\r ]+/g, (token) => {
    if (token.startsWith('"')) return JSON.stringify(JSON.parse(token));
    return "";
  });
  if (JSON.stringify(value) !== compact) {
    throw new Error("Ambiguous evaluation billing evidence.");
  }
  return billingEvidence.parse(value);
}

export function readLiveEvalSettings(env: Environment) {
  return readModelSettings({
    LLM_ENABLED: env.LLM_ENABLED,
    LLM_PROVIDER: env.LLM_PROVIDER,
    LLM_MODEL: env.LLM_MODEL,
    LLM_API_KEY: env.LLM_API_KEY,
    LLM_BASE_URL: env.LLM_BASE_URL,
    LLM_INPUT_USD_PER_MILLION_TOKENS: env.LLM_INPUT_USD_PER_MILLION_TOKENS,
    LLM_OUTPUT_USD_PER_MILLION_TOKENS: env.LLM_OUTPUT_USD_PER_MILLION_TOKENS,
    LLM_MAX_BILLABLE_INPUT_TOKENS: env.LLM_MAX_BILLABLE_INPUT_TOKENS,
    LLM_MAX_BILLABLE_OUTPUT_TOKENS: env.LLM_MAX_BILLABLE_OUTPUT_TOKENS,
    LLM_MAX_INPUT_TOKENS: env.LLM_MAX_BILLABLE_INPUT_TOKENS,
    LLM_MAX_OUTPUT_TOKENS: env.LLM_MAX_BILLABLE_OUTPUT_TOKENS,
    LLM_RUN_BUDGET_USD: "10",
    LLM_MONTHLY_BUDGET_USD: "10",
  });
}

export async function describeLiveBilling(
  settings: EnabledModelSettings,
  cases: Cases,
) {
  const selected = settings.routes.default;
  const destination = providerDestination(selected);
  if (!destination || cases.length !== liveCaseIds.length) {
    throw new Error("Evaluation billing route refused.");
  }

  const route = {
    provider: selected.provider,
    model: selected.model,
    destination: destination.href,
    inputUsdMicrosPerMillionTokens: selected.inputUsdMicrosPerMillionTokens,
    outputUsdMicrosPerMillionTokens: selected.outputUsdMicrosPerMillionTokens,
  };
  const adapter =
    selected.provider === "openai-compatible" ? "openai" : selected.provider;
  // The adapters keep the serialized request private. Bind the approval to
  // their request builders, schema conversion and transport headers as well
  // as the exact inputs passed to the selected builder.
  const source = await Promise.all(
    [adapter + "/index.ts", adapter + "/schema.ts", "transport/index.ts"].map(
      (path) =>
        readFile(new URL("../../src/models/" + path, import.meta.url), "utf8"),
    ),
  );
  const credential = readModelCredential(settings, "default");
  return {
    route,
    cases: cases.map(({ caseId, request }) => ({
      caseId,
      requestSha256: createHash("sha256")
        .update(
          JSON.stringify({
            route,
            caseId,
            messages: request.messages,
            tools: request.tools,
            responseSchema: liveResponseSchema,
            outputLimit: settings.maxOutputTokens,
            source,
            credential,
          }),
        )
        .digest("hex"),
    })),
  };
}

export async function readVerifiedLiveBounds(
  directory: string,
  settings: EnabledModelSettings,
  cases: Cases,
  recoveryEvidence: string | undefined,
) {
  const file = await open(
    join(directory, "M3-billing.json"),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o777) !== 0o600 ||
      info.nlink !== 1 ||
      info.size > maxEvidenceBytes
    ) {
      return;
    }

    const evidence = parseBillingEvidence(await file.readFile("utf8"));
    const expected = await describeLiveBilling(settings, cases);
    if (
      evidence.recoveryEvidence !== recoveryEvidence ||
      JSON.stringify(evidence.route) !== JSON.stringify(expected.route) ||
      !evidence.cases.every(
        ({ caseId, requestSha256, inputTokens, outputTokens }, index) =>
          caseId === expected.cases[index].caseId &&
          requestSha256 === expected.cases[index].requestSha256 &&
          inputTokens >= cases[index].request.messages.length &&
          inputTokens <= settings.maxInputTokens &&
          outputTokens === settings.maxOutputTokens,
      )
    ) {
      return;
    }
    return evidence.cases.map(({ inputTokens, outputTokens }) => ({
      input: { source: "configured-worst-case", tokens: inputTokens },
      output: { source: "configured-worst-case", tokens: outputTokens },
    }));
  } finally {
    await file.close();
  }
}
