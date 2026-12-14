import { z } from "zod";

export const storedId = z
  .guid()
  .refine((value) => value === value.toLowerCase());

const messages = {
  invalid_request: "Choose a company and a user for the Equity ledger.",
  unauthenticated: "Sign in to access the Equity ledger.",
  forbidden: "Equity ledger access is unavailable.",
  changed: "The Equity ledger or your access changed. Reload and try again.",
  timeout: "The Equity ledger read timed out.",
  unavailable: "The Equity ledger is unavailable.",
};

export class EquityLedgerReadError extends Error {
  readonly code: keyof typeof messages;

  constructor(code: keyof typeof messages) {
    super(messages[code]);
    this.code = code;
    this.name = "EquityLedgerReadError";
  }
}

export function unavailable() {
  return new EquityLedgerReadError("unavailable");
}

export type RowBounds = {
  offset: number;
  limit: number;
  totalLimit: number;
  bytes: number;
};

// PostgreSQL jsonb emits plain decimals and preserves trailing fractional zeros.
const integerToken = /^-?(?:0|[1-9]\d*)(?:\.0+)?$/u;

function expectedRows(
  response: Response,
  { offset, limit, totalLimit }: RowBounds,
) {
  if (response.status === 401)
    throw new EquityLedgerReadError("unauthenticated");
  if (response.status === 403) throw new EquityLedgerReadError("forbidden");
  const applied = response.headers
    .get("preference-applied")
    ?.split(",")
    .map((value) => value.trim())
    .filter(
      (value) => value.startsWith("count=") || value.startsWith("timezone="),
    );
  const range = response.headers.get("content-range");
  const count = range && /\/(0|[1-9]\d*)$/u.exec(range)?.[1];
  const total = count ? Number(count) : NaN;
  if (
    !Number.isSafeInteger(total) ||
    total > totalLimit ||
    total < offset ||
    applied?.length !== 2 ||
    !applied.includes("count=exact") ||
    !applied.includes("timezone=UTC")
  ) {
    throw unavailable();
  }
  const size = Math.min(limit, total - offset);
  const expectedRange = size
    ? `${offset}-${offset + size - 1}/${total}`
    : "*/0";
  if (
    range !== expectedRange ||
    response.status !== (size < total ? 206 : 200)
  ) {
    throw unavailable();
  }
  return { size, total };
}

export async function readExactRows<S extends z.ZodType>(
  response: Response,
  shape: S,
  bounds: RowBounds,
  signal: AbortSignal,
) {
  try {
    const { size, total } = expectedRows(response, bounds);
    const mime = response.headers.get("content-type")?.split(";")[0].trim();
    const length = response.headers.get("content-length");
    if (
      !response.body ||
      mime?.toLowerCase() !== "application/json" ||
      (length !== null &&
        (!/^\d+$/u.test(length) || Number(length) > bounds.bytes))
    ) {
      throw unavailable();
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
    const parts: string[] = [];
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        signal.throwIfAborted();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > bounds.bytes) throw unavailable();
        parts.push(decoder.decode(value, { stream: true }));
      }
    } finally {
      reader.releaseLock();
    }
    const encoding = response.headers.get("content-encoding");
    if (
      length !== null &&
      (encoding === null || encoding === "identity") &&
      Number(length) !== bytes
    ) {
      throw unavailable();
    }

    parts.push(decoder.decode());
    const data: unknown = JSON.parse(
      parts.join(""),
      (_key, value: unknown, context?: { source?: string }) => {
        // Check Node 24's original JSON token before accepting a parsed integer.
        if (
          typeof value === "number" &&
          (!Number.isSafeInteger(value) ||
            !integerToken.test(context?.source ?? ""))
        ) {
          throw unavailable();
        }
        return value;
      },
    );
    return { rows: z.array(shape).length(size).parse(data), bytes, total };
  } catch (error) {
    void response.body?.cancel().catch(() => {});
    throw error instanceof EquityLedgerReadError ? error : unavailable();
  }
}
