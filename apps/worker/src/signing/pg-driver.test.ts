import { createRequire } from "node:module";
import { setImmediate } from "node:timers/promises";
import { Client, DatabaseError } from "pg";
import type { QueryResult } from "pg";
import { describe, expect, it } from "vitest";
import {
  PgFixture,
  command,
  cString,
  diagnostic,
  frame,
  int16,
  int32,
  projectedText,
  ready,
  simpleQuery,
  startup,
} from "./pg-driver.fixture.ts";

const begin = "BEGIN ISOLATION LEVEL READ COMMITTED";
const project =
  "SELECT replace(encode($1::bytea, 'base64'), chr(10), '')::text AS frame";
const requireFromTest = createRequire(import.meta.url);

type Session = {
  client: Client;
  wire: PgFixture;
  events: { errors: number; notices: number; ends: number };
};

type Outcome = "confirmed" | "rollback" | "wrong-state" | "db-error" | "failed";

async function settle(action: Promise<unknown>): Promise<boolean> {
  return action.then(
    () => true,
    () => false,
  );
}

async function withTransaction(
  run: (session: Session) => Promise<void>,
): Promise<void> {
  const wire = new PgFixture();
  const config = {
    host: "fixture.invalid",
    port: 5432,
    user: "fixture",
    database: "fixture",
    application_name: "fixture",
    options: "-c TimeZone=UTC",
    replication: "false",
    ssl: false,
    sslnegotiation: "postgres" as const,
    pipeline: false,
    stream: () => wire,
    password: () => {
      throw new Error("Unexpected fixture authentication request");
    },
  };
  const client = new Client(config);
  const events = { errors: 0, notices: 0, ends: 0 };
  client.on("error", () => events.errors++);
  client.on("notice", () => events.notices++);
  client.on("end", () => events.ends++);

  try {
    wire.expectWrite(
      startup(
        "user",
        "fixture",
        "database",
        "fixture",
        "application_name",
        "fixture",
        "replication",
        "false",
        "options",
        "-c TimeZone=UTC",
        "client_encoding",
        "UTF8",
      ),
    );
    const connected = settle(client.connect());
    await setImmediate();
    wire.reply(frame("R", int32(0)), ready("I"));
    expect(await connected).toBe(true);
    expect(client.getTransactionStatus() === "I").toBe(true);

    wire.expectWrite(simpleQuery(begin));
    const started = client.query(begin).then(
      (result) =>
        result.command === "BEGIN" && client.getTransactionStatus() === "T",
      () => false,
    );
    wire.reply(command("BEGIN"), ready("T"));
    expect(await started).toBe(true);

    await run({ client, wire, events });
    if (!wire.destroyed) {
      wire.expectWrite(frame("X"));
      const ended = settle(client.end());
      wire.assertWritten();
      wire.destroy();
      expect(await ended).toBe(true);
    }
  } finally {
    wire.destroy();
  }
}

function commit({ client, wire }: Session) {
  let outcome: "pending" | Outcome = "pending";
  wire.expectWrite(simpleQuery("COMMIT"));
  const settled = client.query("COMMIT").then(
    (result: QueryResult): Outcome => {
      if (client.getTransactionStatus() !== "I") return "wrong-state";
      if (result.command === "ROLLBACK") return "rollback";
      if (
        result.command === "COMMIT" &&
        result.rowCount === null &&
        result.fields.length === 0 &&
        result.rows.length === 0
      ) {
        return "confirmed";
      }
      return "failed";
    },
    (error: unknown): Outcome =>
      error instanceof DatabaseError && error.code === "23514"
        ? "db-error"
        : "failed",
  );
  return {
    settled: settled.then((result) => (outcome = result)),
    current: () => outcome,
  };
}

describe("private signing PostgreSQL driver qualification", () => {
  it("uses the pinned pure JavaScript client", () => {
    expect(requireFromTest("pg/package.json").version === "8.23.1").toBe(true);
    expect(Client === requireFromTest("pg/lib/client.js")).toBe(true);
  });

  it("binds exact bytea bytes and reads canonical text", async () => {
    await withTransaction(async ({ client, wire }) => {
      const expected = Buffer.from("00ff80c328275c00", "hex");
      const values: [Buffer] = [Buffer.from([0, 255, 128, 195, 40, 39, 92, 0])];
      const text = "AP+AwygnXAA=";
      wire.expectWrite(
        frame(
          "P",
          cString(""),
          cString(
            "SELECT replace(encode($1::bytea, 'base64'), chr(10), '')::text AS frame",
          ),
          int16(0),
        ),
        frame(
          "B",
          int16(0),
          int16(1),
          int16(1),
          int16(1),
          int32(8),
          expected,
          int16(1),
          int16(0),
        ),
        frame("D", cString("P")),
        frame("E", cString(""), int32(0)),
        frame("S"),
      );

      const read = client
        .query<{ frame: unknown }, [Buffer]>({ text: project, values })
        .then(
          (result) => {
            const value = result.rows[0]?.frame;
            return (
              result.command === "SELECT" &&
              result.rowCount === 1 &&
              result.rows.length === 1 &&
              result.fields.length === 1 &&
              result.fields[0]?.dataTypeID === 25 &&
              result.fields[0]?.format === "text" &&
              value === text &&
              Buffer.from(value, "base64").equals(expected) &&
              client.getTransactionStatus() === "T"
            );
          },
          () => false,
        );
      wire.reply(
        frame("1"),
        frame("2"),
        ...projectedText(text),
        command("SELECT 1"),
        ready("T"),
      );
      expect(await read).toBe(true);

      wire.expectWrite(simpleQuery("ROLLBACK"));
      const rolledBack = client.query("ROLLBACK").then(
        (result) => {
          const idle = client.getTransactionStatus() === "I";
          return result.command === "ROLLBACK" && idle;
        },
        () => false,
      );
      wire.reply(command("ROLLBACK"), ready("I"));
      expect(await rolledBack).toBe(true);
    });
  });

  it("waits for idle ReadyForQuery and handles notices separately", async () => {
    await withTransaction(async (session) => {
      const { wire, client, events } = session;
      const pending = commit(session);
      wire.reply(diagnostic("N", "00000"), command("COMMIT"));
      await setImmediate();
      expect(pending.current()).toBe("pending");
      expect(client.getTransactionStatus() === "T").toBe(true);
      expect(events.notices).toBe(1);
      expect(events.errors).toBe(0);

      wire.reply(ready("I"));
      expect(await pending.settled).toBe("confirmed");
    });
  });

  it("distinguishes a rollback response to COMMIT", async () => {
    await withTransaction(async (session) => {
      const pending = commit(session);
      session.wire.reply(command("ROLLBACK"), ready("I"));
      expect(await pending.settled).toBe("rollback");
    });
  });

  it("rejects a COMMIT result with non-idle status", async () => {
    await withTransaction(async (session) => {
      const pending = commit(session);
      session.wire.reply(command("COMMIT"), ready("T"));
      expect(await pending.settled).toBe("wrong-state");
    });
  });

  it.each(["before", "after"] as const)(
    "rejects a disconnect %s CommandComplete without ReadyForQuery",
    async (when) => {
      await withTransaction(async (session) => {
        const pending = commit(session);
        if (when === "after") session.wire.reply(command("COMMIT"));
        session.wire.assertWritten();
        session.wire.destroy();
        expect(await pending.settled).toBe("failed");
        await setImmediate();
        expect(session.events.errors).toBe(1);
        expect(session.events.ends).toBe(1);
      });
    },
  );

  it("rejects a commit error before and after ReadyForQuery", async () => {
    await withTransaction(async (session) => {
      const pending = commit(session);
      session.wire.reply(diagnostic("E", "23514"));
      expect(await pending.settled).toBe("db-error");
      expect(session.client.getTransactionStatus() === "T").toBe(true);
      expect(session.events.errors).toBe(0);

      session.wire.reply(ready("I"));
      await setImmediate();
      expect(session.client.getTransactionStatus() === "I").toBe(true);
      expect(pending.current()).toBe("db-error");
    });
  });
});
