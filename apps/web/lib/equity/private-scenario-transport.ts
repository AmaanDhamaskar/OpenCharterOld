import "server-only";

import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import { EquityLedgerReadError } from "./ledger-read";

export type ScenarioActivity = {
  signal: AbortSignal;
  checkActive: () => void;
};

const deadlineMs = 10_000;

export type ScenarioConnection = {
  url: string;
  key: string;
  bearer: string;
};

type ScenarioRequest =
  | {
      kind: "membership";
      companyId: string;
      userId: string;
    }
  | {
      kind:
        | "list_private_scenarios"
        | "open_private_scenario"
        | "open_shared_scenario"
        | "request_scenario_share"
        | "review_scenario_share"
        | "approve_scenario_share"
        | "revoke_scenario_share"
        | "read_scenario_share_receipt"
        | "read_equity_workspace_grant";
      body: string;
      byteLimit: number;
      onDispatch?: () => void;
    };

function unavailable() {
  return new EquityLedgerReadError("unavailable");
}

export async function withScenarioDeadline<T>(
  cancellation: AbortSignal | undefined,
  operation: (activity: ScenarioActivity) => Promise<T>,
  limitMs = deadlineMs,
) {
  const deadline = performance.now() + limitMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limitMs);
  const signal = cancellation
    ? AbortSignal.any([cancellation, controller.signal])
    : controller.signal;
  const checkActive = () => {
    if (performance.now() >= deadline) controller.abort();
    signal.throwIfAborted();
  };
  let onAbort: (() => void) | undefined;
  try {
    checkActive();
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(new EquityLedgerReadError("unavailable"));
      signal.addEventListener("abort", onAbort, { once: true });
    });
    const result = await Promise.race([
      interrupted,
      operation({ signal, checkActive }),
    ]);
    checkActive();
    return result;
  } catch (error) {
    if (controller.signal.aborted || performance.now() >= deadline)
      throw new EquityLedgerReadError("timeout");
    if (cancellation?.aborted || !(error instanceof EquityLedgerReadError))
      throw new EquityLedgerReadError("unavailable");
    throw error;
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

function normalCommitResponse(headers: Headers) {
  const range = headers.get("content-range");
  const applied = headers.get("preference-applied");
  const preferences = applied?.split(",").map((value) => value.trim());
  // The configured Data API uses its normal commit mode. No transaction
  // override is requested. Reject rollback and conflicting or unknown receipts.
  return (
    (range === null || range === "0-0/*") &&
    (preferences === undefined ||
      (new Set(preferences).size === preferences.length &&
        preferences.every(
          (value) => value === "handling=strict" || value === "tx=commit",
        )))
  );
}

async function readJson(
  response: Response,
  byteLimit: number,
  { signal, checkActive }: ScenarioActivity,
) {
  const body = response.body;
  const mime = response.headers.get("content-type") ?? "";
  const encoding = response.headers.get("content-encoding") ?? "identity";
  const length = response.headers.get("content-length");
  const transferEncoding = response.headers.get("transfer-encoding");
  if (
    !body ||
    response.redirected ||
    response.status !== 200 ||
    !/^application\/json(?:[ \t]*;[ \t]*charset[ \t]*=[ \t]*(?:utf-8|"utf-8"))?$/iu.test(
      mime,
    ) ||
    encoding.toLowerCase() !== "identity" ||
    response.headers.has("trailer") ||
    (transferEncoding !== null &&
      (transferEncoding.toLowerCase() !== "chunked" || length !== null)) ||
    (length !== null &&
      (!/^(?:0|[1-9]\d*)$/u.test(length) || Number(length) > byteLimit))
  ) {
    throw unavailable();
  }

  const bytes = new Uint8Array(byteLimit);
  const reader = body.getReader();
  const cancel = () => void reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  let size = 0;
  try {
    for (;;) {
      checkActive();
      const { done, value } = await reader.read();
      checkActive();
      if (done) break;
      if (size + value.byteLength > byteLimit) throw unavailable();
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
  if (length !== null && size !== Number(length)) throw unavailable();
  const decoded = decodeProposalJsonBytes(bytes.subarray(0, size));
  checkActive();
  if (!decoded.ok) throw unavailable();
  return decoded.value;
}

export async function readScenarioJson(
  { url, key, bearer }: ScenarioConnection,
  request: ScenarioRequest,
  activity: ScenarioActivity,
) {
  const membership = request.kind === "membership";
  const path = membership
    ? "/rest/v1/memberships"
    : "/rest/v1/rpc/" + request.kind;
  const endpoint = new URL(path, url);
  if (membership) {
    endpoint.search = new URLSearchParams({
      select: "company_id,user_id,id,updated_at,role,workspace_scopes",
      company_id: "eq." + request.companyId,
      user_id: "eq." + request.userId,
      limit: "1",
    }).toString();
  }

  activity.checkActive();
  if (!membership) request.onDispatch?.();
  const response = await fetch(endpoint, {
    method: membership ? "GET" : "POST",
    cache: "no-store",
    redirect: "error",
    signal: activity.signal,
    headers: {
      Accept: "application/json",
      "Accept-Encoding": "identity",
      "Cache-Control": "no-store",
      apikey: key,
      Authorization: bearer,
      ...(membership
        ? { Prefer: "handling=strict, timezone=UTC, count=exact" }
        : { Prefer: "handling=strict", "Content-Type": "application/json" }),
    },
    ...(membership ? {} : { body: request.body }),
  });

  try {
    activity.checkActive();
    if (response.status === 401)
      throw new EquityLedgerReadError("unauthenticated");
    if (response.status === 403) throw new EquityLedgerReadError("forbidden");
    if (!membership && !normalCommitResponse(response.headers))
      throw unavailable();
    if (request.kind === "revoke_scenario_share") {
      const length = response.headers.get("content-length");
      if (
        response.status !== 204 ||
        response.redirected ||
        response.body !== null ||
        (length !== null && length !== "0") ||
        response.headers.has("transfer-encoding") ||
        response.headers.has("trailer") ||
        response.headers.has("content-encoding")
      ) {
        throw unavailable();
      }
      return null;
    }
    const value = await readJson(
      response,
      membership ? 8 * 1024 : request.byteLimit,
      activity,
    );
    if (membership) {
      const range = response.headers.get("content-range");
      const applied = response.headers
        .get("preference-applied")
        ?.split(",")
        .map((preference) => preference.trim())
        .filter((preference) => /^(count|timezone)=/u.test(preference));
      if (
        !Array.isArray(value) ||
        (value.length === 0 ? range !== "*/0" : range !== "0-0/1") ||
        applied?.length !== 2 ||
        !applied.includes("count=exact") ||
        !applied.includes("timezone=UTC")
      ) {
        throw unavailable();
      }
    }
    return value;
  } finally {
    void response.body?.cancel().catch(() => {});
  }
}
