// SPDX-License-Identifier: AGPL-3.0-or-later
// Fixture entry point for the disposable PostgreSQL guest start race.

import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { loadGuestProofs } from "./worker.ts";

const key = randomBytes(32);
const origin = "https://signing.example.test";
const keyGeneration = 7;
const frameLimit = 2048;

type Worker = ReturnType<typeof loadGuestProofs>;
type Start = ReturnType<Worker["issueStart"]>;
type Operation = "redeem" | "logout";
const starts = new Map<string, { worker: Worker; start: Start }>();

function requireResult(result: unknown): asserts result {
  if (!result) throw new Error("Unexpected guest proof fixture result.");
}

function configure(companyId: string, generation: number) {
  const setting = "APP_SIGNING_GUEST_PROOF_KEY";
  process.env[setting] = key.toString("base64");
  try {
    return loadGuestProofs({ companyId, origin, keyGeneration: generation });
  } finally {
    delete process.env[setting];
  }
}

function issue(name: string, coordinates: string) {
  const [companyId, family, now] = coordinates.split(" ");
  requireResult(companyId && (family === "signer" || family === "viewer"));
  requireResult(now && /^\d+$/.test(now) && !starts.has(name));
  const worker = configure(companyId, keyGeneration);
  const start = worker.issueStart(family, Number(now));
  starts.set(name, { worker, start });
  const projection = Buffer.from(JSON.stringify(start.durable)).toString("hex");
  return start.tab.flowId + " " + projection;
}

function request(start: Start, operation: Operation) {
  return {
    origin,
    flowId: start.tab.flowId,
    cookie: start.cookie,
    tab: start.tab.proof,
    proof: start.tab.commands[operation],
    challengeId: null,
  };
}

function verify(name: string, snapshot: string) {
  const issuance = starts.get(name);
  requireResult(issuance);
  const { durable, checkedAt } = JSON.parse(snapshot) as {
    durable: Start["durable"] | null;
    checkedAt: number;
  };
  requireResult(Number.isSafeInteger(checkedAt));
  if (name === "loser") {
    requireResult(durable === null);
    return "ok";
  }

  requireResult(durable && isDeepStrictEqual(durable, issuance.start.durable));
  const { binding, current } = durable;
  const live = { expiresAt: binding.expiresAt + 1, challenge: null };
  const { worker, start } = issuance;
  const redeem = request(start, "redeem");
  const logout = request(start, "logout");
  requireResult(
    worker.verifyCurrent(binding, current, redeem, "redeem", live, checkedAt),
  );
  requireResult(
    worker.verifyCurrent(binding, current, logout, "logout", live, checkedAt),
  );
  requireResult(
    !worker.verifyCurrent(binding, current, logout, "redeem", live, checkedAt),
  );
  requireResult(
    !worker.verifyCurrent(
      binding,
      current,
      { ...redeem, proof: start.tab.commands.continue },
      "redeem",
      live,
      checkedAt,
    ),
  );

  const other = starts.get(
    name === "first" ? "winner" : name === "winner" ? "loser" : "first",
  );
  requireResult(other);
  requireResult(
    !worker.verifyCurrent(
      binding,
      current,
      request(other.start, "redeem"),
      "redeem",
      live,
      checkedAt,
    ),
  );
  requireResult(
    !worker.verifyCurrent(
      binding,
      current,
      { ...redeem, tab: other.start.tab.proof },
      "redeem",
      live,
      checkedAt,
    ),
  );
  const swapped = {
    ...current,
    redeem: current.logout,
    logout: current.redeem,
  };
  requireResult(
    !worker.verifyCurrent(binding, swapped, redeem, "redeem", live, checkedAt),
  );

  // Hold the key bytes constant to isolate generation binding from key changes.
  const newer = configure(binding.companyId, keyGeneration + 1);
  requireResult(
    !newer.verifyCurrent(binding, current, redeem, "redeem", live, checkedAt),
  );
  requireResult(
    worker.verifyCurrent(
      binding,
      current,
      redeem,
      "redeem",
      live,
      binding.expiresAt - 1,
    ),
  );
  requireResult(
    !worker.verifyCurrent(
      binding,
      current,
      redeem,
      "redeem",
      live,
      binding.expiresAt,
    ),
  );
  return "ok";
}

async function run() {
  let frame = "";
  const input = process.stdin.setEncoding("utf8") as AsyncIterable<string>;
  for await (const chunk of input) {
    frame += chunk;
    requireResult(frame.length < frameLimit);
    const end = frame.indexOf("\n");
    if (end < 0) continue;

    // The harness waits for one response before sending the next frame.
    requireResult(end === frame.length - 1);
    const match = /^(issue|verify) ([a-z]+) ([^\n]+)\n$/.exec(frame);
    requireResult(match);
    const [, operation, name, payload] = match;
    requireResult(name && payload);
    const response =
      operation === "issue" ? issue(name, payload) : verify(name, payload);
    requireResult(response.length + 1 < frameLimit);
    process.stdout.write(response + "\n");
    frame = "";
  }
  requireResult(frame === "");
}

try {
  await run();
} catch {
  process.exitCode = 1;
} finally {
  key.fill(0);
}
