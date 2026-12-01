import { describe, expect, it } from "vitest";
import { GET, HEAD } from "./route";

describe("web health route", () => {
  it("reports liveness as uncached JSON", async () => {
    const response = GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Type")).toContain("application/json");
    await expect(response.json()).resolves.toEqual({ status: "ok" });
  });

  it("answers HEAD without a body", async () => {
    const response = HEAD();

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    await expect(response.text()).resolves.toBe("");
  });
});
