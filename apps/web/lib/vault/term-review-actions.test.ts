import { headers } from "next/headers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { decideVaultTerm, readVaultTermReviewForDisplay } from "./term-review";
import { decideFromAction, readReviewFromAction } from "./term-review-actions";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("./term-review", () => ({
  decideVaultTerm: vi.fn(),
  readVaultTermReviewForDisplay: vi.fn(),
}));

const origin = "https://example.test";
const companyId = "8aced280-1d86-45a9-ae60-62496325c3c3";
const userId = "6aced280-1d86-45a9-ae60-62496325c3c3";
const documentId = "3aced280-1d86-45a9-ae60-62496325c3c3";
const versionId = "4aced280-1d86-45a9-ae60-62496325c3c3";
const target = {
  companyId,
  userId,
  documentId,
  versionId,
  workspaceScope: "record",
} as const;
const submitted = {
  proposalIndex: 2,
  action: "correct",
  correction: "Fictional value",
};

beforeEach(() => {
  vi.stubEnv("APP_URL", origin);
});
afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

function request(overrides: Record<string, string | null> = {}) {
  const values = new Headers({
    Origin: origin,
    Host: "example.test",
    "Sec-Fetch-Site": "same-origin",
  });
  for (const [name, value] of Object.entries(overrides)) {
    if (value === null) values.delete(name);
    else values.set(name, value);
  }
  vi.mocked(headers).mockResolvedValue(values);
}

it.each(["same-origin", null])(
  "passes only the explicit submission and bound target for fetch site %j",
  async (site) => {
    request({ "Sec-Fetch-Site": site });
    await decideFromAction(target, submitted);
    expect(decideVaultTerm).toHaveBeenCalledExactlyOnceWith(target, submitted);
    await readReviewFromAction(target, 2);
    expect(readVaultTermReviewForDisplay).toHaveBeenCalledExactlyOnceWith(
      target,
      2,
    );
  },
);

const rejectedHeaders: Record<string, string | null>[] = [
  { Origin: null },
  { Origin: "http://example.test" },
  { Origin: "https://another.example.test" },
  { Host: null },
  { Host: "another.example.test", "X-Forwarded-Host": "example.test" },
  { "Sec-Fetch-Site": "cross-site" },
  { "Sec-Fetch-Site": "same-site" },
  { "Sec-Fetch-Site": "none" },
];
it.each(rejectedHeaders)(
  "rejects %j before any review or decision lookup",
  async (overrides) => {
    request(overrides);
    await expect(decideFromAction(target, submitted)).resolves.toEqual({
      ok: false,
      code: "forbidden",
    });
    await expect(readReviewFromAction(target, 2)).resolves.toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(readVaultTermReviewForDisplay).not.toHaveBeenCalled();
    expect(decideVaultTerm).not.toHaveBeenCalled();
  },
);

it("fails closed when the configured public origin is unavailable", async () => {
  vi.stubEnv("APP_URL", "");
  request();
  await expect(decideFromAction(target, submitted)).resolves.toEqual({
    ok: false,
    code: "unavailable",
  });
  expect(decideVaultTerm).not.toHaveBeenCalled();
});
