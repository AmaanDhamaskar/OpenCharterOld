// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomBytes, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadGuestStartWorker } from "../../../../packages/signing/src/guest-start/worker.ts";
import {
  createSigningGuestStartQuery,
  maxSigningGuestStartFrameBytes,
  signingGuestStartSuccess,
} from "./guest-start-frame.ts";

type Creation = Parameters<Parameters<typeof loadGuestStartWorker>[2]>[0];

const companyId = "d1790000-0000-4000-8000-000000000001";
const flowId = "d1790000-0000-4000-8000-000000000002";
const operationId = "d1790000-0000-4000-8000-000000000003";
const otherId = "d1790000-0000-4000-8000-000000000004";
const longOrigin =
  "https://" + ("a".repeat(62) + ".").repeat(7) + "a".repeat(63);
const keyGeneration = 4_294_967_295;
const expiresAt = Number.MAX_SAFE_INTEGER;
const startedAt = expiresAt - 900_000;

// Same synthetic vector as signing_guest_start_frame.sql. The verifier
// placeholders have no associated credentials or keys.
function vector(origin = longOrigin) {
  return {
    operationId,
    companyId,
    origin,
    family: "viewer",
    flowId,
    keyGeneration,
    durable: {
      binding: {
        companyId,
        origin,
        family: "viewer",
        flowId,
        keyGeneration,
        bindingGeneration: 1,
        startedAt,
        expiresAt,
        cookieVerifier: "A".repeat(43),
        tabVerifier: "E".repeat(43),
      },
      current: {
        context: {
          stage: "redeem",
          flowId,
          generation: 1,
          issuedAt: startedAt,
          expiresAt,
        },
        redeem: "I".repeat(43),
        continue: "M".repeat(43),
        logout: "Q".repeat(43),
      },
    },
  };
}

afterEach(() => vi.unstubAllEnvs());

describe("private guest start bind", () => {
  it.each(["signer", "viewer"] as const)(
    "binds the real T155/T167 %s projection in a single unnamed binary query",
    async (family) => {
      vi.stubEnv(
        "APP_SIGNING_GUEST_PROOF_KEY",
        randomBytes(32).toString("base64"),
      );
      const origin = "https://start.example.test:8443";
      const now = Date.UTC(2026, 11, 28, 12);
      let calls = 0;
      const adapter = async (input: Creation) => {
        calls++;
        const query = createSigningGuestStartQuery(input);
        if (!query) return;
        const frame = query.values[0];
        try {
          const lines = frame.toString("utf8").split("\n");
          const { binding, current } = input.durable;
          const { context } = current;
          const matches = isDeepStrictEqual(lines, [
            "oc-guest-start-v1",
            companyId,
            origin,
            family,
            input.flowId,
            String(keyGeneration),
            binding.companyId,
            binding.origin,
            binding.family,
            binding.flowId,
            String(binding.keyGeneration),
            String(binding.bindingGeneration),
            String(binding.startedAt),
            String(binding.expiresAt),
            binding.cookieVerifier,
            binding.tabVerifier,
            context.stage,
            context.flowId,
            String(context.generation),
            String(context.issuedAt),
            String(context.expiresAt),
            current.redeem,
            current.continue,
            current.logout,
          ]);
          if (
            matches &&
            query.values.length === 1 &&
            Buffer.isBuffer(frame) &&
            query.text ===
              "SELECT opencharter_private.create_signing_guest_start_frame($1::bytea) AS outcome" &&
            query.queryMode === "extended" &&
            query.rowMode === "array" &&
            !Object.hasOwn(query, "name") &&
            !frame.includes(input.operationId) &&
            !frame.includes("gb1.") &&
            !frame.includes("gt1.") &&
            !frame.includes("gc1.")
          ) {
            return {
              operationId: input.operationId,
              flowId: input.flowId,
              creation: "create_signing_guest_start",
              outcome: "committed",
            };
          }
        } finally {
          frame.fill(0);
        }
      };
      const start = loadGuestStartWorker(
        { companyId, origin, keyGeneration },
        () => now,
        adapter,
      );
      const pending = start({
        command: "start",
        operationId: randomUUID(),
        family,
        origin,
      });
      const response = await pending?.complete();
      expect(calls).toBe(1);
      expect(Boolean(response)).toBe(true);
      expect(signingGuestStartSuccess).toBe("created");
    },
  );

  it("matches the maximum vector and owns each buffer", () => {
    const first = createSigningGuestStartQuery(vector());
    const second = createSigningGuestStartQuery(vector());
    const expected = [
      "oc-guest-start-v1",
      companyId,
      longOrigin,
      "viewer",
      flowId,
      "4294967295",
      companyId,
      longOrigin,
      "viewer",
      flowId,
      "4294967295",
      "1",
      "9007199253840991",
      "9007199254740991",
      "A".repeat(43),
      "E".repeat(43),
      "redeem",
      flowId,
      "1",
      "9007199253840991",
      "9007199254740991",
      "I".repeat(43),
      "M".repeat(43),
      "Q".repeat(43),
    ].join("\n");

    try {
      expect(longOrigin.length).toBe(512);
      expect(maxSigningGuestStartFrameBytes).toBe(1563);
      expect(first?.values[0].length).toBe(maxSigningGuestStartFrameBytes);
      expect(first?.values[0].toString("utf8") === expected).toBe(true);
      first?.values[0].fill(0);
      expect(second?.values[0].toString("utf8") === expected).toBe(true);
    } finally {
      first?.values[0].fill(0);
      second?.values[0].fill(0);
    }

    const tooLong = vector(longOrigin + "a");
    expect(Boolean(createSigningGuestStartQuery(tooLong))).toBe(false);
  });

  it.each([
    ["company", { companyId: otherId }],
    ["origin", { origin: "https://alternate.example.test" }],
    ["family", { family: "signer" }],
    ["flow", { flowId: otherId }],
    ["generation", { keyGeneration: keyGeneration - 1 }],
    ["operation", { operationId: "bad" }],
    ["surplus bearer field", { cookie: "" }],
  ] as const)("refuses an invalid or crossed %s", (_, change) => {
    const input = { ...vector(), ...change };
    expect(Boolean(createSigningGuestStartQuery(input))).toBe(false);
  });

  it("checks nested shapes, encodings and distinct verifiers", () => {
    const input = vector();
    const { binding, current } = input.durable;
    const { context } = current;
    for (const durable of [
      { binding, current, extra: true },
      { binding, current: { ...current, verify: current.redeem } },
      { binding, current: { ...current, logout: current.redeem } },
      { binding, current: { ...current, logout: "B".repeat(43) } },
      {
        binding,
        current: { ...current, context: { ...context, issuedAt: 0 } },
      },
      {
        binding,
        current: { ...current, context: { ...context, flowId: otherId } },
      },
      {
        binding,
        current: { ...current, context: { ...context, generation: 2 } },
      },
      {
        binding,
        current: { ...current, context: { ...context, stage: "code" } },
      },
      {
        binding: { ...binding, origin: "https://start.example.test:443" },
        current,
      },
      { binding: { ...binding, keyGeneration: keyGeneration + 1 }, current },
      { binding: { ...binding, expiresAt: expiresAt + 1 }, current },
    ]) {
      expect(Boolean(createSigningGuestStartQuery({ ...input, durable }))).toBe(
        false,
      );
    }

    const read = vi.fn();
    const accessor = { ...input };
    Object.defineProperty(accessor, "durable", { get: read });
    expect(Boolean(createSigningGuestStartQuery(accessor))).toBe(false);
    expect(read.mock.calls.length).toBe(0);
  });
});
