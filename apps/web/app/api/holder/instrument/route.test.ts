import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openHolderWorkspace } from "../../../../lib/equity/holder-view";
import { downloadHolderChoice } from "../../../../lib/equity/holder-view-choices";
import { GET, POST } from "./route";

vi.mock("server-only", () => ({}));
vi.mock("../../../../lib/auth/config", () => ({
  appOrigin: () => new URL("https://fictional.example"),
}));
vi.mock("../../../../lib/equity/holder-view", () => ({
  openHolderWorkspace: vi.fn(),
}));
vi.mock("../../../../lib/equity/holder-view-choices", () => ({
  downloadHolderChoice: vi.fn(),
}));

const choice = randomUUID();
const workspace = {
  selection: {
    company_id: randomUUID(),
    actor_id: randomUUID(),
    membership_id: randomUUID(),
    membership_updated_at: "2020-01-02T07:08:09.123456+00:00",
  },
  bearer: "fictional bearer",
  expiry: 1000,
};

function request(body = `choice=${choice}`, headers = {}, search = "") {
  const endpoint = "https://fictional.example/api/holder/instrument";
  return new Request(`${endpoint}${search}`, {
    method: "POST",
    headers: {
      Host: "fictional.example",
      Origin: "https://fictional.example",
      "Content-Type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(openHolderWorkspace).mockResolvedValue(workspace);
  vi.mocked(downloadHolderChoice).mockResolvedValue({ status: "stale" });
});

describe("holder document requests", () => {
  it("accepts an opaque choice and serves a private attachment", async () => {
    const bytes = Buffer.from("fictional document");
    vi.mocked(downloadHolderChoice).mockResolvedValue({
      status: "authorized",
      bytes,
    });

    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(response.headers.get("Content-Disposition")).toBe(
      'attachment; filename="holder-document.bin"',
    );
    expect(await response.text()).toBe("fictional document");
    expect(downloadHolderChoice).toHaveBeenCalledWith(
      workspace,
      choice,
      expect.any(AbortSignal),
    );
  });

  it("rejects requests outside the form and origin contract", async () => {
    expect(GET().status).toBe(405);
    const malformed = [
      request(""),
      request(`choice=${choice}&choice=${choice}`),
      request(`choice=${choice}&documentId=${randomUUID()}`),
      request("a".repeat(1024)),
      request(undefined, { "Sec-Purpose": "prefetch" }),
      request(undefined, {}, "?choice=ignored"),
    ];
    for (const input of malformed) expect((await POST(input)).status).toBe(400);
    const foreign = request(undefined, { Origin: "https://outside.example" });
    expect((await POST(foreign)).status).toBe(403);
    expect(openHolderWorkspace).not.toHaveBeenCalled();
    expect(downloadHolderChoice).not.toHaveBeenCalled();
  });

  it.each([
    ["stale", 404],
    ["forbidden", 404],
    ["unavailable", 503],
  ] as const)(
    "withholds bytes when the choice is %s",
    async (status, expected) => {
      vi.mocked(downloadHolderChoice).mockResolvedValue({ status });
      const response = await POST(request());
      expect(response.status).toBe(expected);
      expect(response.headers.get("Content-Disposition")).toBeNull();
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(await response.text()).not.toContain(choice);
    },
  );
});
