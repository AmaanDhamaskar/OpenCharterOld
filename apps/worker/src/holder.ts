import {
  decodeProposalJsonBytes,
  PROPOSAL_JSON_MAX_BYTES,
} from "@opencharter/equity/server";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type createSupabaseHolderInstruments,
  holderInstrumentConfirmation,
  instrumentConfirmationBytes,
} from "./holder-replay/instruments.ts";
import type { createSupabaseHolderProjection } from "./holder-replay/projection.ts";
import { HolderReplayError } from "./holder-replay/reader.ts";
import {
  holderProjectionRequest,
  holderSelection,
} from "./holder-replay/schema.ts";
import {
  failPrivateRequest,
  privateRequestDeadlineMs,
  readPrivateRequestBody,
  readPrivateRequestHeaders,
  startPrivateRequest,
  type PrivateFailureStatus,
} from "./private-http.ts";

export const holderPath = "/holder";
const instrumentListPath = "/holder/instruments";
const instrumentConfirmPath = "/holder/instruments/confirm";
const defaultRequestBytes = 1024;
const projectionResponseBytes = 1024 * 1024;

type HolderPath =
  | typeof holderPath
  | typeof instrumentListPath
  | typeof instrumentConfirmPath;

export function isHolderPath(path: string | undefined): path is HolderPath {
  return (
    path === holderPath ||
    path === instrumentListPath ||
    path === instrumentConfirmPath
  );
}

const replayFailures = {
  invalid_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  unavailable: 503,
  timeout: 503,
  cancelled: 503,
} satisfies Record<HolderReplayError["code"], PrivateFailureStatus>;

export type HolderRouteOptions = {
  project?: ReturnType<typeof createSupabaseHolderProjection>;
  instruments?: ReturnType<typeof createSupabaseHolderInstruments>;
  deadlineMs?: number;
};

export function createHolderRoute({
  project,
  instruments,
  deadlineMs = privateRequestDeadlineMs,
}: HolderRouteOptions) {
  return async (
    request: IncomingMessage,
    response: ServerResponse,
    path: HolderPath,
  ) => {
    const { signal, checkDeadline } = startPrivateRequest(
      request,
      response,
      deadlineMs,
    );
    const fail = (status: PrivateFailureStatus) =>
      failPrivateRequest(response, status);
    const requestBytes =
      path === instrumentConfirmPath
        ? instrumentConfirmationBytes
        : defaultRequestBytes;
    const headers = readPrivateRequestHeaders(request, path, requestBytes);
    if (headers.status !== 200) return fail(headers.status);

    if (path === holderPath ? !project : !instruments) return fail(503);

    try {
      const body = await readPrivateRequestBody(request, requestBytes);
      checkDeadline();
      if (body.status !== 200) return fail(body.status);
      const decoded = decodeProposalJsonBytes(body.bytes);
      if (!decoded.ok) return fail(400);
      checkDeadline();
      let result: unknown;
      let responseBytes = PROPOSAL_JSON_MAX_BYTES;
      if (path === holderPath && project) {
        const input = holderProjectionRequest.safeParse(decoded.value);
        if (!input.success) return fail(400);
        const { as_of, ...selection } = input.data;
        result = await project(selection, headers.token, as_of, signal);
        responseBytes = projectionResponseBytes;
      } else if (path === instrumentConfirmPath && instruments) {
        const input = holderInstrumentConfirmation.safeParse(decoded.value);
        if (!input.success) return fail(400);
        const { reference, ...selection } = input.data;
        result = await instruments(selection, headers.token, signal, reference);
        responseBytes = instrumentConfirmationBytes;
      } else if (path === instrumentListPath && instruments) {
        const input = holderSelection.safeParse(decoded.value);
        if (!input.success) return fail(400);
        result = await instruments(input.data, headers.token, signal);
      } else {
        return fail(503);
      }
      checkDeadline();
      const json = JSON.stringify(result);
      const length = Buffer.byteLength(json);
      checkDeadline();
      if (length > responseBytes) return fail(413);

      response
        .writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": length,
          "X-Content-Type-Options": "nosniff",
        })
        .end(json);
    } catch (error) {
      fail(
        error instanceof HolderReplayError ? replayFailures[error.code] : 503,
      );
    }
  };
}
