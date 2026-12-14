import { beforeEach, expect, it, vi } from "vitest";
import { getVaultSession } from "../../../../lib/auth/session";
import { VaultError } from "../../../../lib/vault";
import { searchVault } from "../../../../lib/vault/search";
import { POST } from "./route";

vi.mock("server-only", () => ({}));
vi.mock("../../../../lib/auth/config", () => ({
  appOrigin: () => new URL("https://fictional.example.test"),
}));
vi.mock("../../../../lib/auth/session", () => ({
  getVaultSession: vi.fn(),
}));
vi.mock("../../../../lib/vault/search", () => ({
  searchVault: vi.fn(),
}));

const origin = "https://fictional.example.test";
const companyId = "a0000000-0000-4000-8000-000000000001";
const userId = "a0000000-0000-4000-8000-000000000002";
const cursor = "a0000000-0000-4000-8000-000000000003";
const input = {
  query: "fictional consent",
  afterDocumentId: cursor,
  expectedCompanyId: companyId,
  expectedUserId: userId,
};
const searched = vi.mocked(searchVault);
const auth = vi.mocked(getVaultSession);
const emptyWindow = {
  nextAfterDocumentId: "a0000000-0000-4000-8000-000000000004",
  results: [],
};

function request(
  body: unknown = input,
  overrides: Record<string, string> = {},
) {
  return new Request(`${origin}/api/vault/search`, {
    method: "POST",
    headers: {
      Origin: origin,
      Host: new URL(origin).host,
      "Sec-Fetch-Site": "same-origin",
      Accept: "application/json",
      "Content-Type": "application/json",
      ...overrides,
    },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({
    status: "authorized",
    companyId,
    userId,
    bearer: "Bearer synthetic.session.only",
    expiry: Date.now() + 1000,
  });
  searched.mockResolvedValue(emptyWindow);
});

it("uses a fresh verified identity, propagates cancellation and returns an uncached empty window with its continuation", async () => {
  const post = request();
  const response = await POST(post);

  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  await expect(response.json()).resolves.toEqual(emptyWindow);
  expect(auth).toHaveBeenCalledWith(post.signal);
  expect(searched).toHaveBeenCalledWith(
    { companyId, userId },
    { query: input.query, afterDocumentId: cursor },
    post.signal,
  );
});

it.each([
  ["Origin", "https://another.example.test"],
  ["Origin", ""],
  ["Host", "another.example.test"],
  ["Sec-Fetch-Site", "same-site"],
])("denies an untrusted request before authorizing %#", async (name, value) => {
  const response = await POST(request(input, { [name]: value }));
  expect(response.status).toBe(403);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(auth).not.toHaveBeenCalled();
  expect(searched).not.toHaveBeenCalled();
});

it.each([
  { query: "???" },
  { query: "\uD800" },
  { query: "q".repeat(513) },
  { query: "q".repeat(4096) },
  { afterDocumentId: "not an ID" },
  { extra: true },
])(
  "rejects invalid or oversized payloads before reading any workspace data %#",
  async (change) => {
    const response = await POST(request({ ...input, ...change }));
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ code: "invalid_request" });
    expect(auth).not.toHaveBeenCalled();
    expect(searched).not.toHaveBeenCalled();
  },
);

it("denies a form from an earlier session even when the current user is authenticated", async () => {
  const response = await POST(request({ ...input, expectedUserId: cursor }));
  expect(response.status).toBe(403);
  expect(searched).not.toHaveBeenCalled();
});

it("maps a worker failure to a fixed response without diagnostics", async () => {
  searched.mockRejectedValue(new VaultError("invalid_response"));
  const response = await POST(request());
  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toEqual({ code: "unavailable" });
});
