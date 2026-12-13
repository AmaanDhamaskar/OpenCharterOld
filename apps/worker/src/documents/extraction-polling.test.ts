import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  runExtractionPolling,
  type ExtractionProcessor,
} from "./extraction-polling.ts";
import type {
  ExtractionClaim,
  ExtractionCompletion,
  ExtractionFailureCode,
  ExtractionRpc,
} from "./extraction-rpc.ts";

const instant = "2026-12-13T12:00:00.000Z";
const now = Date.parse(instant);
const leaseMs = 120_000;
const claim = Object.freeze({
  company_id: "10000000-0000-4000-8000-000000000001",
  document_id: "20000000-0000-4000-8000-000000000002",
  document_version_id: "30000000-0000-4000-8000-000000000003",
  actor_id: "40000000-0000-4000-8000-000000000004",
  attempt: 1,
  lease_expires_at: new Date(now + leaseMs).toISOString(),
}) satisfies ExtractionClaim;

function envelope(bytes: number) {
  return {
    formatVersion: 1 as const,
    nonce: "A".repeat(16),
    ciphertext: Buffer.alloc(bytes).toString("base64url"),
    tag: "A".repeat(22),
  };
}

const receipt = {
  company_id: claim.company_id,
  document_id: claim.document_id,
  document_version_id: claim.document_version_id,
  created_by: claim.actor_id,
  version_number: 1,
  media_type: "application/pdf",
  size_bytes: 1,
  created_at: instant,
  content_sha256: "a".repeat(64),
  encrypted_payload: envelope(1),
  wrapped_key: { ...envelope(32), masterKeyVersion: 1 },
};

function publication(): ExtractionCompletion {
  return {
    p_text_status: "text",
    p_page_count: 1,
    p_proposal_count: 0,
    p_text_envelope: envelope(25),
    p_suggestions_envelope: envelope(2),
    p_pdf_envelope: null,
  };
}

function success<Data>(data: Data) {
  return { ok: true, data } as const;
}

const serialization = { ok: false, error: "serialization" } as const;
const unavailable = { ok: false, error: "unavailable" } as const;
const inaccessible = { ok: false, error: "inaccessible" } as const;
const empty = success(null);

function completion(job: ExtractionClaim, result: ExtractionCompletion) {
  return success({
    company_id: job.company_id,
    document_id: job.document_id,
    document_version_id: job.document_version_id,
    attempt: job.attempt,
    status: "succeeded" as const,
    finished_at: instant,
    text_status: result.p_text_status,
    page_count: result.p_page_count,
    proposal_count: result.p_proposal_count,
    has_pdf: result.p_pdf_envelope !== null,
  });
}

function failure(job: ExtractionClaim, code: ExtractionFailureCode) {
  if (
    job.attempt < 3 &&
    (code === "processing_failed" || code === "conversion_failed")
  ) {
    return success({
      status: "queued" as const,
      finished_at: null,
      available_at: new Date(Date.now() + job.attempt * 30_000).toISOString(),
      last_error_code: code,
    });
  }
  return success({
    status: "failed" as const,
    finished_at: instant,
    available_at: null,
    last_error_code: code,
  });
}

function fixture() {
  const rpc = {
    claim: vi
      .fn<ExtractionRpc["claim"]>()
      .mockResolvedValue(empty)
      .mockResolvedValueOnce(success(claim)),
    readOriginal: vi
      .fn<ExtractionRpc["readOriginal"]>()
      .mockResolvedValue(success(receipt)),
    complete: vi.fn<ExtractionRpc["complete"]>(async (job, result) =>
      completion(job, result),
    ),
    fail: vi.fn<ExtractionRpc["fail"]>(async (job, code) => failure(job, code)),
  };
  const result = { ok: true, publication: publication() } as const;
  const process = vi.fn<ExtractionProcessor>().mockResolvedValue(result);
  const shutdown = new AbortController();
  return {
    rpc,
    process,
    result,
    shutdown,
    start: () => runExtractionPolling(rpc, process, shutdown.signal),
  };
}

function afterAbort<Data>(signal: AbortSignal, data: Data) {
  return new Promise<Data>((resolve) => {
    signal.addEventListener("abort", () => resolve(data), { once: true });
  });
}

function deferred<Data>() {
  let resolve!: (value: Data) => void;
  const promise = new Promise<Data>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date", "performance", "setTimeout", "clearTimeout"],
  });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("extraction polling", () => {
  it("does not poll when shutdown is already requested", async () => {
    const { rpc, start, shutdown } = fixture();
    shutdown.abort();
    await start();
    expect(rpc.claim).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("paces empty polls, RPC failures and unexpected request rejections", async () => {
    const { rpc, start, shutdown } = fixture();
    rpc.claim
      .mockReset()
      .mockResolvedValue(empty)
      .mockResolvedValueOnce(empty)
      .mockResolvedValueOnce(serialization)
      .mockRejectedValueOnce(new Error("synthetic diagnostic"));
    const done = start();
    for (const calls of [1, 2, 3]) {
      await tick(999);
      expect(rpc.claim).toHaveBeenCalledTimes(calls);
      await tick(1);
      expect(rpc.claim).toHaveBeenCalledTimes(calls + 1);
    }
    expect(rpc.readOriginal).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("passes the same frozen claim and the audited receipt through a successful attempt", async () => {
    const { rpc, process, result, start, shutdown } = fixture();
    const done = start();
    await tick();
    const [{ claim: processed, receipt: original, signal }] =
      process.mock.calls[0];
    const [[, , canDispatch]] = rpc.readOriginal.mock.calls;
    expect(canDispatch).toEqual(expect.any(Function));
    expect(rpc.claim).toHaveBeenCalledExactlyOnceWith(shutdown.signal);
    expect(rpc.readOriginal).toHaveBeenCalledExactlyOnceWith(
      claim,
      signal,
      canDispatch,
    );
    expect(rpc.readOriginal.mock.calls[0][0]).toBe(claim);
    expect(processed).toBe(claim);
    expect(original).toBe(receipt);
    expect(signal).not.toBe(shutdown.signal);
    expect(rpc.complete).toHaveBeenCalledExactlyOnceWith(
      claim,
      result.publication,
      signal,
      canDispatch,
    );
    expect(rpc.complete.mock.calls[0][0]).toBe(claim);
    expect(rpc.fail).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it("discards a claim delivered inside the lease margin", async () => {
    const lateClaim = Object.freeze({
      ...claim,
      lease_expires_at: new Date(now + 1_400).toISOString(),
    });
    const { rpc, start, shutdown } = fixture();
    rpc.claim
      .mockReset()
      .mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(resolve, 500, success(lateClaim)),
          ),
      );
    const done = start();
    await tick(500);
    expect(rpc.readOriginal).not.toHaveBeenCalled();
    expect(rpc.fail).not.toHaveBeenCalled();
    expect(rpc.complete).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it("charges claim response time against the monotonic limit even when the database clock is ahead", async () => {
    const aheadClaim = Object.freeze({
      ...claim,
      lease_expires_at: new Date(now + leaseMs + 20_000).toISOString(),
    });
    const { rpc, start, shutdown } = fixture();
    rpc.claim
      .mockReset()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) =>
            setTimeout(resolve, 8_000, success(aheadClaim)),
          ),
      );
    rpc.readOriginal.mockImplementationOnce((_job, signal) =>
      afterAbort(signal, success(receipt)),
    );
    const done = start();
    await tick(8_000);
    const signal = rpc.readOriginal.mock.calls[0][1];
    await tick(110_999);
    expect(signal.aborted).toBe(false);
    await tick(1);
    expect(signal.aborted).toBe(true);
    expect(rpc.complete).not.toHaveBeenCalled();
    expect(rpc.fail).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it("rejects a late processor result even before the timer callback runs", async () => {
    const { rpc, process, result, start, shutdown } = fixture();
    process.mockImplementationOnce(async () => {
      vi.setSystemTime(now + leaseMs);
      return result;
    });
    const done = start();
    await tick();
    expect(process.mock.calls[0][0].signal.aborted).toBe(true);
    expect(rpc.complete).not.toHaveBeenCalled();
    expect(rpc.fail).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it("recovers with the new attempt after a lost claim response and restart", async () => {
    const { rpc, process, start, shutdown } = fixture();
    rpc.claim.mockReset().mockResolvedValueOnce(unavailable);
    const interrupted = start();
    shutdown.abort();
    await interrupted;
    expect(process).not.toHaveBeenCalled();

    const reclaimed = Object.freeze({
      ...claim,
      attempt: 2,
      lease_expires_at: new Date(now + 2 * leaseMs).toISOString(),
    });
    const restarted = new AbortController();
    rpc.claim.mockImplementation(async () =>
      Date.now() < now + leaseMs ? empty : success(reclaimed),
    );
    const done = runExtractionPolling(rpc, process, restarted.signal);
    await tick(leaseMs - 1);
    expect(process).not.toHaveBeenCalled();
    await tick(1);
    expect(process).toHaveBeenCalledTimes(1);
    expect(process.mock.calls[0][0].claim).toBe(reclaimed);
    expect(rpc.complete.mock.calls[0][0]).toBe(reclaimed);
    restarted.abort();
    await done;
  });

  it("retries source serialization and replays the identical encrypted result after a lost commit response", async () => {
    const { rpc, process, start, shutdown } = fixture();
    const output = { ...publication(), p_pdf_envelope: envelope(20) };
    process.mockResolvedValueOnce({ ok: true, publication: output });
    rpc.readOriginal.mockResolvedValueOnce(serialization).mockResolvedValueOnce(
      success({
        ...receipt,
        media_type:
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      }),
    );
    rpc.complete
      .mockResolvedValueOnce(serialization)
      .mockImplementationOnce(async () => {
        output.p_text_envelope.nonce = "B".repeat(16);
        output.p_pdf_envelope.tag = "B".repeat(22);
        output.p_suggestions_envelope.ciphertext = "BBA";
        output.p_page_count = 99;
        return unavailable;
      });
    const done = start();
    await tick(249);
    expect(process).not.toHaveBeenCalled();
    await tick(1);
    expect(rpc.readOriginal).toHaveBeenCalledTimes(2);
    expect(rpc.complete).toHaveBeenCalledTimes(1);
    await tick(500);
    expect(process).toHaveBeenCalledTimes(1);
    expect(rpc.complete).toHaveBeenCalledTimes(3);
    const [[attempt, first], [, second], [, third]] = rpc.complete.mock.calls;
    expect(attempt).toBe(claim);
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(first).toEqual({
      ...publication(),
      p_pdf_envelope: envelope(20),
    });
    expect(rpc.fail).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it("bounds ambiguous completion retries without reporting processing failure", async () => {
    const { rpc, process, start, shutdown } = fixture();
    rpc.complete.mockResolvedValue(unavailable);
    const done = start();
    await tick(1_499);
    expect(rpc.complete).toHaveBeenCalledTimes(3);
    expect(rpc.claim).toHaveBeenCalledTimes(1);
    expect(rpc.fail).not.toHaveBeenCalled();
    await tick(1);
    expect(rpc.claim).toHaveBeenCalledTimes(2);
    expect(process).toHaveBeenCalledTimes(1);
    shutdown.abort();
    await done;
  });

  it("reports a bounded retryable failure after transient source errors", async () => {
    const { rpc, process, start, shutdown } = fixture();
    rpc.readOriginal.mockResolvedValue(unavailable);
    const done = start();
    await tick(500);
    expect(rpc.readOriginal).toHaveBeenCalledTimes(3);
    expect(rpc.fail).toHaveBeenCalledExactlyOnceWith(
      claim,
      "processing_failed",
      rpc.readOriginal.mock.calls[0][1],
      rpc.readOriginal.mock.calls[0][2],
    );
    expect(process).not.toHaveBeenCalled();
    expect(rpc.complete).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it.each(["inaccessible", "denied", "conflict", "malformed"] as const)(
    "discards an audited read returning %s without dispatch or settlement",
    async (error) => {
      const { rpc, process, start, shutdown } = fixture();
      rpc.readOriginal.mockResolvedValue({ ok: false, error });
      const done = start();
      await tick(750);
      expect(rpc.readOriginal).toHaveBeenCalledTimes(1);
      expect(process).not.toHaveBeenCalled();
      expect(rpc.fail).not.toHaveBeenCalled();
      expect(rpc.complete).not.toHaveBeenCalled();
      shutdown.abort();
      await done;
    },
  );

  it("discards a completion replay when source access is revoked", async () => {
    const { rpc, start, shutdown } = fixture();
    rpc.complete
      .mockResolvedValueOnce(unavailable)
      .mockResolvedValueOnce(inaccessible);
    const done = start();
    await tick(750);
    expect(rpc.complete).toHaveBeenCalledTimes(2);
    expect(rpc.fail).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it.each(["invalid_source", "unsupported_format"] as const)(
    "settles permanent processor failure %s under the original claim",
    async (code) => {
      const { rpc, process, start, shutdown } = fixture();
      process.mockResolvedValue({ ok: false, code });
      const done = start();
      await tick(750);
      const [{ signal }] = process.mock.calls[0];
      expect(rpc.fail).toHaveBeenCalledExactlyOnceWith(
        claim,
        code,
        signal,
        expect.any(Function),
      );
      expect(rpc.fail.mock.calls[0][0]).toBe(claim);
      expect(rpc.complete).not.toHaveBeenCalled();
      shutdown.abort();
      await done;
    },
  );

  it("retries a classified failure in fresh transactions until the attempt is no longer active", async () => {
    const { rpc, process, start, shutdown } = fixture();
    process.mockResolvedValue({ ok: false, code: "conversion_failed" });
    rpc.fail
      .mockResolvedValueOnce(serialization)
      .mockResolvedValueOnce(unavailable)
      .mockResolvedValueOnce(inaccessible);
    const done = start();
    await tick(750);
    expect(process).toHaveBeenCalledTimes(1);
    expect(rpc.fail).toHaveBeenCalledTimes(3);
    for (const [job, code, signal] of rpc.fail.mock.calls) {
      expect(job).toBe(claim);
      expect(code).toBe("conversion_failed");
      expect(signal).toBe(process.mock.calls[0][0].signal);
    }
    expect(rpc.complete).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it("maps unexpected processor errors to the fixed retryable code", async () => {
    const { rpc, process, start, shutdown } = fixture();
    process.mockRejectedValue(new Error("synthetic converter diagnostic"));
    const done = start();
    await tick();
    expect(rpc.fail).toHaveBeenCalledExactlyOnceWith(
      claim,
      "processing_failed",
      process.mock.calls[0][0].signal,
      expect.any(Function),
    );
    expect(rpc.complete).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it.each(["claim", "read", "processing", "failure", "completion"] as const)(
    "cancels pending %s on shutdown",
    async (stage) => {
      const { rpc, process, result, start, shutdown } = fixture();
      switch (stage) {
        case "claim":
          rpc.claim
            .mockReset()
            .mockImplementation((signal) => afterAbort(signal, success(claim)));
          break;
        case "read":
          rpc.readOriginal.mockImplementation((_job, signal) =>
            afterAbort(signal, success(receipt)),
          );
          break;
        case "processing":
          process.mockImplementation(({ signal }) =>
            afterAbort(signal, result),
          );
          break;
        case "failure":
          process.mockResolvedValue({ ok: false, code: "invalid_source" });
          rpc.fail.mockImplementation((_job, _code, signal) =>
            afterAbort(signal, unavailable),
          );
          break;
        case "completion":
          rpc.complete.mockImplementation((_job, _publication, signal) =>
            afterAbort(signal, unavailable),
          );
          break;
      }
      const done = start();
      await tick();
      shutdown.abort();
      await done;
      expect(rpc.claim).toHaveBeenCalledTimes(1);
      expect(rpc.readOriginal).toHaveBeenCalledTimes(stage === "claim" ? 0 : 1);
      expect(process).toHaveBeenCalledTimes(
        stage === "claim" || stage === "read" ? 0 : 1,
      );
      expect(rpc.fail).toHaveBeenCalledTimes(stage === "failure" ? 1 : 0);
      expect(rpc.complete).toHaveBeenCalledTimes(
        stage === "completion" ? 1 : 0,
      );
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("cancels a retry delay without dispatching another RPC", async () => {
    const { rpc, start, shutdown } = fixture();
    rpc.readOriginal.mockResolvedValue(unavailable);
    const done = start();
    await tick(249);
    shutdown.abort();
    await done;
    expect(rpc.readOriginal).toHaveBeenCalledTimes(1);
    expect(rpc.fail).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("discards a completion received after the local deadline without replaying it", async () => {
    const { rpc, start, shutdown } = fixture();
    const nearExpiry = Object.freeze({
      ...claim,
      lease_expires_at: new Date(now + 2_000).toISOString(),
    });
    rpc.claim.mockReset().mockResolvedValueOnce(success(nearExpiry));
    rpc.complete.mockImplementation((job, result, signal) =>
      afterAbort(signal, completion(job, result)),
    );
    const done = start();
    await tick(999);
    const signal = rpc.complete.mock.calls[0][2];
    expect(signal.aborted).toBe(false);
    await tick(1);
    expect(signal.aborted).toBe(true);
    expect(rpc.complete).toHaveBeenCalledTimes(1);
    expect(rpc.fail).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it("drains an abort-ignoring processor before claiming again and discards its stale result", async () => {
    const { rpc, process, result, start, shutdown } = fixture();
    const longProcess = deferred<typeof result>();
    process.mockReturnValueOnce(longProcess.promise);
    const done = start();
    await tick(leaseMs + 10_000);
    expect(process.mock.calls[0][0].signal.aborted).toBe(true);
    expect(rpc.claim).toHaveBeenCalledTimes(1);
    longProcess.resolve(result);
    await tick(1_000);
    expect(rpc.claim).toHaveBeenCalledTimes(2);
    expect(rpc.complete).not.toHaveBeenCalled();
    expect(rpc.fail).not.toHaveBeenCalled();
    shutdown.abort();
    await done;
  });

  it("keeps shutdown pending until an abort-ignoring processor has drained", async () => {
    const { rpc, process, result, start, shutdown } = fixture();
    const longProcess = deferred<typeof result>();
    process.mockReturnValueOnce(longProcess.promise);
    const finished = vi.fn();
    const done = start().then(finished);
    await tick();
    shutdown.abort();
    await tick(1_000);
    expect(process.mock.calls[0][0].signal.aborted).toBe(true);
    expect(finished).not.toHaveBeenCalled();
    longProcess.resolve(result);
    await done;
    expect(rpc.claim).toHaveBeenCalledTimes(1);
    expect(rpc.complete).not.toHaveBeenCalled();
    expect(rpc.fail).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
