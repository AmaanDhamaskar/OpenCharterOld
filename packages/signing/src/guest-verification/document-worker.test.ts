// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkDocumentPreviewFrame } from "../guest-browser/document-preview-frame.ts";
import { digest } from "../review-commitment.fixture.ts";
import { documentWorkerFixture } from "./document-worker.fixture.ts";

beforeEach(() => {
  vi.stubEnv(
    "APP_SIGNING_GUEST_LANDING_KEY",
    Buffer.alloc(32, 1).toString("base64"),
  );
  vi.stubEnv(
    "APP_SIGNING_GUEST_PROOF_KEY",
    Buffer.alloc(32, 2).toString("base64"),
  );
  vi.stubEnv("APP_SIGNING_GUEST_KEY", Buffer.alloc(32, 3).toString("base64"));
});

afterEach(() => vi.unstubAllEnvs());

async function unavailable(response: Response) {
  expect(response.status).toBe(400);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(await response.text()).toBe('{"error":"Unable to continue."}');
}

const transfers = [
  {
    mode: "standard",
    purpose: "sign",
    command: "preview",
    narrow: true,
    ordinal: 1,
  },
  {
    mode: "standard",
    purpose: "sign",
    command: "preview",
    narrow: true,
    ordinal: 2,
  },
  { mode: "standard", purpose: "view", command: "download", ordinal: 2 },
  {
    mode: "standard",
    purpose: "view",
    command: "preview",
    filtered: true,
    ordinal: 1,
  },
  { mode: "sealed", purpose: "sign", command: "preview", ordinal: 1 },
  { mode: "sealed", purpose: "sign", command: "download", ordinal: 2 },
] as const;

describe("original guest document exchange", () => {
  it.each(transfers)("transfers $mode $purpose $command", async (settings) => {
    const setup = documentWorkerFixture(settings);
    const handoff = setup.admit();
    expect(handoff).toMatchObject({
      command: settings.command,
      ordinal: settings.ordinal,
    });
    const copy = structuredClone(handoff);
    await unavailable(await setup.execute(copy, setup.args));
    const response = await setup.execute(handoff, setup.args);
    expect(response.status).toBe(200);
    const type =
      settings.mode === "sealed"
        ? "application/octet-stream"
        : settings.command === "preview"
          ? "application/vnd.opencharter.guest-preview"
          : "application/pdf";
    const expectedHeaders = {
      "cache-control": "private, no-store",
      "content-security-policy":
        "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
      "content-type": type,
      "content-length": String(setup.payload.length),
      "content-digest":
        "sha-256=:" + digest(setup.payload).toString("base64") + ":",
      "opencharter-document-expires": String(setup.args.requestExpiresAt),
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      ...(type === "application/pdf"
        ? { "content-disposition": 'attachment; filename="document.pdf"' }
        : {}),
    };
    expect(Object.fromEntries(response.headers)).toEqual(expectedHeaders);
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(bytes).toEqual(new Uint8Array(setup.payload));
    if (type === "application/vnd.opencharter.guest-preview") {
      expect(checkDocumentPreviewFrame(bytes, setup.pages)).toBe(true);
    }
    expect(setup.calls).toEqual([
      "authorization",
      "prepare",
      "preparation commit",
      "preparation audit",
      "artifact",
      "read",
      "read",
      "dispose",
      "authorization",
      "release",
      "release commit",
      "release audit",
      "authorization",
    ]);
    expect(setup.privateOnly()).toBe(true);
    await unavailable(await setup.execute(handoff, setup.args));
  });

  it.each([2_147_483_648, Number.MAX_SAFE_INTEGER])(
    "transfers a standard download at key version %i",
    async (keyVersion) => {
      const setup = documentWorkerFixture({ command: "download", keyVersion });
      const response = await setup.execute(setup.admit(), setup.args);
      expect(response.status).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(
        new Uint8Array(setup.payload),
      );
      expect(setup.released()?.selection.rendition.keyVersion).toBe(keyVersion);
      expect(setup.privateOnly()).toBe(true);
    },
  );

  it("withholds output for a different command in the committed journal", async () => {
    const setup = documentWorkerFixture({
      command: "preview",
      recordedCommand: "download",
    });
    const input = setup.admit();
    await unavailable(await setup.execute(input, setup.args));
    expect(setup.released()?.selection.command).toBe("preview");
    expect(setup.calls.slice(-3)).toEqual([
      "release commit",
      "release audit",
      "authorization",
    ]);
    expect(setup.privateOnly()).toBe(true);
    await unavailable(await setup.execute(input, setup.args));
  });

  it("denies a narrower grant for the download command", async () => {
    const setup = documentWorkerFixture({ command: "download", narrow: true });
    await unavailable(await setup.execute(setup.admit(), setup.args));
    expect(setup.calls).toEqual(["authorization"]);
  });

  it.each([
    "proof",
    "disclosure",
    "review",
    "locked scope",
    "prepared artifacts",
    "preparation commit",
    "preparation audit",
    "artifact scope",
    "output kind",
    "output digest",
    "output framing",
    "overflow",
    "underflow",
    "fresh proof",
    "fresh authority",
    "fresh journal",
    "release journal",
    "release commit",
    "release audit",
    "stale postcommit",
    "expiry",
    "duplicate finish",
  ] as const)("withholds output on %s", async (fault) => {
    const setup = documentWorkerFixture({ fault });
    const input = setup.admit();
    await unavailable(await setup.execute(input, setup.args));
    await unavailable(await setup.execute(input, setup.args));
    if (setup.calls.includes("artifact")) {
      expect(setup.calls.filter((call) => call === "dispose")).toHaveLength(1);
    }
    if (
      [
        "preparation commit",
        "preparation audit",
        "prepared artifacts",
        "expiry",
      ].includes(fault)
    ) {
      expect(setup.calls).not.toContain("artifact");
    }
    if (fault === "release commit") {
      expect(setup.released()).toBeDefined();
      expect(setup.calls).not.toContain("release audit");
    }
  });

  it.each(["authorization", "artifact", "release commit"] as const)(
    "discards late completion when cancelled during %s",
    async (pause) => {
      const setup = documentWorkerFixture({ pause });
      const handoff = setup.admit();
      const response = setup.execute(handoff, setup.args);
      await setup.paused;
      setup.controller.abort();
      await unavailable(await response);
      setup.resume();
      await unavailable(await setup.execute(handoff, setup.args));
      if (pause === "artifact") {
        expect(setup.calls).toContain("dispose");
        expect(setup.calls).not.toContain("read");
      }
      if (pause === "release commit") {
        expect(setup.released()).toBeDefined();
        expect(setup.calls).not.toContain("release audit");
      } else {
        expect(setup.calls).not.toContain("release commit");
      }
    },
  );

  it.each(["abort", "expiry", "revocation", "response loss"] as const)(
    "closes a partial transfer on %s with the authorization spent",
    async (stop) => {
      const setup = documentWorkerFixture({ large: true });
      const handoff = setup.admit();
      const response = await setup.execute(handoff, setup.args);
      expect(response.status).toBe(200);
      const reader = response.body?.getReader();
      if (!reader) throw new Error("Missing synthetic response body.");
      const first = await reader.read();
      expect(first.value).toHaveLength(64 * 1024);
      expect(first.done).toBe(false);
      switch (stop) {
        case "abort":
          setup.controller.abort();
          break;
        case "expiry":
          setup.expired();
          break;
        case "revocation":
          setup.revoke();
          break;
        case "response loss":
          await reader.cancel();
          break;
      }
      if (stop === "response loss") {
        expect(await reader.read()).toEqual({ done: true, value: undefined });
      } else {
        await expect(reader.read()).rejects.toThrow(
          "Guest document unavailable.",
        );
      }
      expect(setup.released()).toBeDefined();
      await unavailable(await setup.execute(handoff, setup.args));
    },
  );
});
