import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, rmdir } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { z } from "zod";
import { liveCaseIds } from "./cases.ts";

export const milestoneLimit = 10_000_000;
const maxJournalBytes = 256 * 1024;
const amount = z.number().int().min(0).max(milestoneLimit);
const caseId = z.enum(liveCaseIds);
export const attemptId = z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/);
const opening = z.strictObject({
  version: z.literal(1),
  milestone: z.literal("M3"),
  priorUsdMicros: amount,
});
const event = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("attempt"),
    id: attemptId,
    budgetUsdMicros: amount.min(1),
  }),
  z.strictObject({
    kind: z.literal("reserve"),
    caseId,
    costUsdMicros: amount.min(1),
  }),
  z.strictObject({
    kind: z.literal("reconcile"),
    caseId,
    costUsdMicros: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    billingEvidence: z.string().trim().min(1).max(256),
  }),
  z.strictObject({
    kind: z.literal("result"),
    caseId,
    passed: z.boolean(),
    status: z.enum(["verified", "retained", "halted"]),
    costUsdMicros: amount,
  }),
]);
type Event = z.infer<typeof event>;
type Reserved = Extract<Event, { kind: "reserve" }>;
type RuntimeEvent = Exclude<Event, { kind: "reconcile" }>;

function reject(): never {
  throw new Error("Evaluation journal refused.");
}

function readLine(line: string): unknown {
  const value: unknown = JSON.parse(line);
  if (JSON.stringify(value) !== line) reject();
  return value;
}

function replay(content: string) {
  if (!content.endsWith("\n")) reject();
  const [header, ...lines] = content.slice(0, -1).split("\n");
  let spent = opening.parse(readLine(header)).priorUsdMicros;
  let halted = false;
  let recoveryEvidence: string | undefined;
  const attempts = new Set<string>();
  let current:
    | {
        remaining: number;
        next: number;
        reserved?: Reserved;
        stopped: boolean;
      }
    | undefined;

  for (const line of lines) {
    const record = event.parse(readLine(line));
    if (halted) reject();

    if (record.kind === "attempt") {
      if (current?.reserved || attempts.has(record.id)) reject();
      attempts.add(record.id);
      current = {
        remaining: Math.min(record.budgetUsdMicros, milestoneLimit - spent),
        next: 0,
        stopped: false,
      };
      continue;
    }

    if (
      !current ||
      current.stopped ||
      record.caseId !== liveCaseIds[current.next]
    ) {
      reject();
    }

    if (record.kind === "reserve") {
      if (current.reserved || record.costUsdMicros > current.remaining) {
        reject();
      }
      current.reserved = record;
      current.remaining -= record.costUsdMicros;
      spent += record.costUsdMicros;
    } else if (record.kind === "reconcile") {
      const reserved = current.reserved;
      if (!reserved || record.costUsdMicros < reserved.costUsdMicros) {
        reject();
      }
      spent += Math.min(
        milestoneLimit - spent,
        record.costUsdMicros - reserved.costUsdMicros,
      );
      current.reserved = undefined;
      current.stopped = true;
      recoveryEvidence = record.billingEvidence;
    } else {
      const reserved = current.reserved;
      if (
        !reserved ||
        record.costUsdMicros > reserved.costUsdMicros ||
        (record.status !== "verified" &&
          (record.passed || record.costUsdMicros !== reserved.costUsdMicros))
      ) {
        reject();
      }
      const refund = reserved.costUsdMicros - record.costUsdMicros;
      spent -= refund;
      current.remaining += refund;
      current.reserved = undefined;
      current.next += 1;
      current.stopped = !record.passed;
      halted = record.status === "halted";
    }
  }
  return {
    spent,
    halted: halted || current?.reserved !== undefined,
    attempts,
    recoveryEvidence,
  };
}

type Journal = ReturnType<typeof replay> & {
  append(event: RuntimeEvent): Promise<void>;
};

export async function withEvalJournal<T>(
  directory: string,
  run: (journal: Journal) => Promise<T>,
): Promise<T> {
  const owner = process.getuid?.();
  const info = await lstat(directory);
  if (
    owner === undefined ||
    !info.isDirectory() ||
    info.uid !== owner ||
    (info.mode & 0o777) !== 0o700 ||
    (await realpath(directory)) !== directory
  ) {
    reject();
  }

  const lock = join(directory, "M3.lock");
  await mkdir(lock, { mode: 0o700 });
  let releaseLock = true;
  try {
    const file = await open(
      join(directory, "M3.ndjson"),
      constants.O_RDWR |
        constants.O_APPEND |
        constants.O_NOFOLLOW |
        constants.O_NONBLOCK,
    );
    try {
      const info = await file.stat();
      if (
        !info.isFile() ||
        info.uid !== owner ||
        (info.mode & 0o777) !== 0o600 ||
        info.nlink !== 1 ||
        info.size > maxJournalBytes
      ) {
        reject();
      }
      const content = await file.readFile("utf8");
      let size = info.size;
      return await run({
        ...replay(content),
        async append(record) {
          const line = JSON.stringify(record) + "\n";
          if (size + line.length > maxJournalBytes) reject();
          releaseLock = false;
          await file.appendFile(line, "utf8");
          await file.sync();
          size += line.length;
          releaseLock = true;
        },
      });
    } finally {
      await file.close();
    }
  } finally {
    if (releaseLock) await rmdir(lock);
  }
}
