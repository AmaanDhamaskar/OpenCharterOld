import { generateCompanyKey, loadMasterKey } from "@opencharter/signing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAgentJournalKeys } from "./company-keys.ts";

const companyId = "60000000-0000-4000-8000-000000000001";
const otherCompanyId = "60000000-0000-4000-8000-000000000002";
const setting = "WORKER_AGENT_WRAPPED_COMPANY_KEYS";

function wrappedKey() {
  const key = generateCompanyKey();
  try {
    return loadMasterKey().wrapCompanyKey(companyId, key);
  } finally {
    key.fill(0);
  }
}

beforeEach(() => {
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 17).toString("base64"));
});

afterEach(() => vi.unstubAllEnvs());

it("resolves the private wrapped key only for its exact company", async () => {
  const wrapped = wrappedKey();
  const keys = createAgentJournalKeys({
    [setting]: JSON.stringify({ [companyId]: wrapped }),
  });
  if (!keys) throw new Error("Could not configure the fictional journal key.");

  const signal = new AbortController().signal;
  await expect(keys.readWrappedCompanyKey(companyId, signal)).resolves.toEqual(
    wrapped,
  );
  await expect(
    keys.readWrappedCompanyKey(otherCompanyId, signal),
  ).rejects.toThrow("Agent journal key is unavailable.");
  await expect(
    keys.readWrappedCompanyKey(companyId, AbortSignal.abort()),
  ).rejects.toMatchObject({ name: "AbortError" });
});

it("rejects a wrapped key provisioned under a different company", () => {
  const config = JSON.stringify({ [otherCompanyId]: wrappedKey() });
  expect(createAgentJournalKeys({ [setting]: config })).toBeNull();
});

it("rejects missing and ambiguous provisioning", () => {
  const wrapped = JSON.stringify(wrappedKey());
  expect(createAgentJournalKeys({})).toBeNull();
  expect(
    createAgentJournalKeys({
      [setting]: `{"${companyId}":${wrapped},"${companyId}":${wrapped}}`,
    }),
  ).toBeNull();
});
