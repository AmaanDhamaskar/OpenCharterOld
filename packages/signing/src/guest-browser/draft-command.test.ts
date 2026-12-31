// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { takeAdmittedDraft } from "./request-admission.ts";
import { sessionCommandFixture } from "./session-command.fixture.ts";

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

it("admits canonical commands on the exact guest session boundary", () => {
  const f = sessionCommandFixture();
  const now = f.live.issuedAt;
  const { flowId } = f;
  const inputs = [
    ["field-plan", { flowId }],
    ["submit-draft", { flowId, values: ["J. Example", false] }],
    ["confirm-draft", { flowId, confirmed: true }],
  ] as const;
  for (const [command, input] of inputs) {
    const wire = f.request("open-notice", JSON.stringify(input));
    wire.path = "/signing/guest/" + command;
    const admitted = f.broker.readGuestCommand(wire, now);
    expect(admitted?.command).toBe(command);
    expect(takeAdmittedDraft({ ...admitted })).toBeUndefined();
    expect(takeAdmittedDraft(admitted)?.command).toBe(command);
    expect(takeAdmittedDraft(admitted)).toBeUndefined();

    expect(
      f.broker.readGuestCommand(
        {
          ...wire,
          headers: { ...wire.headers, cookie: [f.cookie, f.pendingCookie] },
        },
        now,
      ),
    ).toBeUndefined();
    expect(
      f.broker.readGuestCommand(
        {
          ...wire,
          headers: {
            ...wire.headers,
            origin: ["https://other.example.test"],
          },
        },
        now,
      ),
    ).toBeUndefined();
    expect(
      f.broker.readGuestCommand({ ...wire, redirected: true }, now),
    ).toBeUndefined();
  }
});

it("rejects alternate JSON, malformed UTF-8, and oversized metadata", () => {
  const f = sessionCommandFixture();
  const now = f.live.issuedAt;
  const { flowId } = f;
  const prefix = '{"flowId":"' + flowId + '"';
  const malformed = [
    " " + prefix + ',"values":["X"]}',
    "\uFEFF" + prefix + ',"values":["X"]}',
    prefix + ',"values":["X"],"values":["Y"]}',
    prefix + ',"values":["\\u0058"]}',
    prefix + ',"values":["\\ud800"]}',
    prefix + ',"values":[null]}',
    prefix + ',"values":[1]}',
    prefix + ',"values":[{"value":"X"}]}',
    prefix + ',"values":[]}',
    prefix + ',"values":["' + "X".repeat(1_025) + '"]}',
    JSON.stringify({ flowId, values: Array(64).fill("X".repeat(1_024)) }),
    JSON.stringify({ values: ["X"], flowId }),
    JSON.stringify({ flowId, values: ["X"], assignmentId: flowId }),
  ];
  for (const raw of malformed) {
    const observation = f.request("open-notice", raw);
    observation.path = "/signing/guest/submit-draft";
    expect(f.broker.readGuestCommand(observation, now)).toBeUndefined();
  }

  const invalidUtf8 = f.request("open-notice", prefix + ',"values":["XY"]}');
  invalidUtf8.path = "/signing/guest/submit-draft";
  invalidUtf8.body[invalidUtf8.body.length - 5] = 0xc0;
  expect(f.broker.readGuestCommand(invalidUtf8, now)).toBeUndefined();

  for (const body of [
    JSON.stringify({ flowId }),
    JSON.stringify({ flowId, confirmed: false }),
    JSON.stringify({ flowId, accepted: true }),
    JSON.stringify({ flowId, confirmed: true, draftVersion: flowId }),
  ]) {
    const observation = f.request("open-notice", body);
    observation.path = "/signing/guest/confirm-draft";
    expect(f.broker.readGuestCommand(observation, now)).toBeUndefined();
  }
});
