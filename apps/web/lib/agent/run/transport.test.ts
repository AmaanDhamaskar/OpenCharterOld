import { expect, test, vi } from "vitest";
import { requestAgentRunJson } from "./transport.ts";

const { requestFetch } = vi.hoisted(() => ({
  requestFetch: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@opencharter/core/server/agent-verified-fetch", () => ({
  createAgentSupabaseFetch: () => requestFetch,
}));

const connection = {
  url: "https://supabase.example",
  key: "test-key",
  bearer: "Bearer synthetic-test-session",
};
const firstRow = [{ ledger_revision: "1" }];

function read(range: string, value: unknown) {
  requestFetch.mockResolvedValueOnce(
    Response.json(value, { headers: { "content-range": range } }),
  );
  return requestAgentRunJson(connection, "/rest/v1/ocf_objects?limit=1", {
    signal: new AbortController().signal,
    check: () => {},
  });
}

test("accepts the PostgREST empty range for an empty collection", async () => {
  await expect(read("*/*", [])).resolves.toEqual([]);
});

test.each(["0-0/*", "0-0/1"])(
  "accepts a single row with range %s",
  async (range) => {
    await expect(read(range, firstRow)).resolves.toEqual(firstRow);
  },
);

test.each([
  ["an empty range with a row", "*/*", firstRow],
  ["an empty range with an object", "*/*", {}],
  ["an empty range with null", "*/*", null],
  ["an empty range with a string", "*/*", "[]"],
  ["an unsupported range", "0-1/*", []],
] as const)("rejects %s", async (_description, range, value) => {
  await expect(read(range, value)).rejects.toMatchObject({
    code: "unavailable",
  });
});
