import "server-only";

import type { z } from "zod";
import { EquityReviewError, type ReviewRequest } from "./review-transport";

const deadlineMs = 10_000;

export async function withEquityReviewRequest<S extends z.ZodType, T>(
  schema: S,
  input: unknown,
  cancellation: AbortSignal | undefined,
  operation: (selection: z.output<S>, request: ReviewRequest) => Promise<T>,
) {
  const deadline = performance.now() + deadlineMs;
  const timeout = new AbortController();
  const signal = cancellation
    ? AbortSignal.any([cancellation, timeout.signal])
    : timeout.signal;
  const timer = setTimeout(() => timeout.abort(), deadlineMs);
  const abort = new EquityReviewError("cancelled");
  const check = () => {
    if (performance.now() >= deadline) timeout.abort();
    signal.throwIfAborted();
  };
  let onAbort: (() => void) | undefined;
  try {
    check();
    const parsed = schema.safeParse(input);
    check();
    if (!parsed.success) throw new EquityReviewError("invalid_request");
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(abort);
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const result = await Promise.race([
      interrupted,
      operation(parsed.data, { signal, check }),
    ]);
    check();
    return result;
  } catch (error) {
    if (timeout.signal.aborted || performance.now() >= deadline)
      throw new EquityReviewError("timeout");
    if (cancellation?.aborted) throw abort;
    if (error instanceof EquityReviewError) throw error;
    throw new EquityReviewError("unavailable");
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}
