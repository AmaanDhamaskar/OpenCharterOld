// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";

export function requireFixture(condition: unknown): asserts condition {
  if (!condition)
    throw new Error("Unexpected isolated redemption fixture result.");
}

// Only synthetic coordinates and durable projections cross this pipe. psql
// stderr is discarded and its stdout is never inherited by the harness.
export const guestCommitLogin = "oc_guest_commit_login";
export const guestCommitExecutor = "oc_guest_commit_executor";

export function fixtureSession(
  container: string,
  applicationName: string,
  splitCommitRoles = false,
) {
  requireFixture(/^[a-f0-9]{64}$/.test(container));
  requireFixture(/^[a-z_]+$/.test(applicationName));
  const child = spawn(
    "docker",
    [
      "--host",
      "unix:///var/run/docker.sock",
      "exec",
      "-i",
      "-u",
      "postgres",
      container,
      "env",
      "PGAPPNAME=" + applicationName,
      "PGCONNECT_TIMEOUT=3",
      "LC_ALL=C",
      splitCommitRoles
        ? "PGOPTIONS=-c statement_timeout=3000"
        : "PGOPTIONS=-c statement_timeout=3000 -c log_error_verbosity=terse -c log_min_error_statement=panic",
      "psql",
      "-XAtw",
      "-h",
      "/tmp",
      "-U",
      splitCommitRoles ? guestCommitLogin : "postgres",
      "-d",
      "postgres",
    ],
    { env: { PATH: process.env.PATH }, stdio: ["pipe", "pipe", "ignore"] },
  );
  let closed = false;
  let read: ((chunk: string) => void) | undefined;
  let interrupted: (() => void) | undefined;
  const exited = new Promise<void>((resolve) => {
    child.once("close", () => {
      closed = true;
      interrupted?.();
      resolve();
    });
  });
  child.on("error", () => interrupted?.());
  child.stdin.on("error", () => interrupted?.());
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => read?.(chunk));

  async function send(statement: string, guard?: () => void) {
    requireFixture(!closed && !read && Buffer.byteLength(statement) < 8192);
    return new Promise<{ body: string; state: string }>((resolve, reject) => {
      let output = "";
      const timer = setTimeout(fail, 3500);
      function clear() {
        clearTimeout(timer);
        read = undefined;
        interrupted = undefined;
      }
      function fail() {
        clear();
        child.stdin.destroy();
        child.kill();
        reject(new Error("Isolated redemption database reply unavailable."));
      }
      interrupted = fail;
      read = (chunk) => {
        output += chunk;
        if (Buffer.byteLength(output) > 16_384) return fail();
        const marker = /(?:^|\n)OC_T177 ([0-9A-Z]{5})\n$/.exec(output);
        if (!marker) return;
        clear();
        resolve({ body: output.slice(0, marker.index), state: marker[1] });
      };
      const calls = splitCommitRoles
        ? statement.replaceAll(
            /opencharter_private\.(\w+)\(/g,
            "signing_guest_commit_fixture.$1(",
          )
        : statement;
      const frame = calls + "\n\\echo OC_T177 :SQLSTATE\n";
      try {
        guard?.();
        child.stdin.write(frame);
      } catch {
        clear();
        reject(new Error("Isolated redemption submission denied."));
      }
    });
  }

  return {
    splitCommitRoles,
    async tag(statement: string, expected: string, guard?: () => void) {
      const result = await send(statement, guard);
      requireFixture(result.state === "00000" && result.body === expected);
    },
    async row<Value>(statement: string, guard?: () => void): Promise<Value> {
      const result = await send(statement, guard);
      if (result.state !== "00000") {
        throw new Error("Isolated fixture database query failed.", {
          cause: result.state,
        });
      }
      requireFixture(!result.body.includes("\n"));
      return JSON.parse(result.body) as Value;
    },
    async denied(statement: string, expected = "23514") {
      const result = await send(statement);
      requireFixture(result.state === expected && result.body === "");
    },
    async close() {
      child.stdin.end();
      const timer = setTimeout(() => child.kill("SIGKILL"), 500);
      try {
        await exited;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

export type FixtureSession = ReturnType<typeof fixtureSession>;

export async function assertFixtureDenial(
  db: FixtureSession,
  statement: string,
  inTransaction: boolean,
) {
  if (inTransaction) await db.tag("savepoint fixture_denial;", "SAVEPOINT");
  await db.denied(statement, "42501");
  if (inTransaction) {
    await db.tag("rollback to fixture_denial;", "ROLLBACK");
    await db.tag("release fixture_denial;", "RELEASE");
  }
}

export function fixtureSqlState(error: unknown) {
  const state = error instanceof Error ? error.cause : undefined;
  return typeof state === "string" && /^[0-9A-Z]{5}$/.test(state)
    ? state
    : undefined;
}

type Value = string | number | boolean | null | object;

// This fixture never sends bearer material. Encode projection text without
// depending on psql substitution or server string escaping configuration.
export function values(...args: Value[]) {
  return args
    .map((value) => {
      if (
        value === null ||
        typeof value === "number" ||
        typeof value === "boolean"
      ) {
        return String(value);
      }
      if (typeof value === "string" && /^[A-Za-z0-9-]+$/.test(value)) {
        return "'" + value + "'";
      }
      const text = typeof value === "string" ? value : JSON.stringify(value);
      const hex = Buffer.from(text).toString("hex");
      return `convert_from(decode('${hex}', 'hex'), 'UTF8')`;
    })
    .join(", ");
}
