import { decodeProposalJsonBytes } from "@opencharter/equity/server";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { createSupabaseHolderProjection } from "./holder-replay/projection.ts";
import { HolderReplayError } from "./holder-replay/reader.ts";
import { holderProjectionRequest } from "./holder-replay/schema.ts";
import {
  failPrivateRequest,
  privateRequestDeadlineMs,
  readPrivateRequestBody,
  readPrivateRequestHeaders,
  startPrivateRequest,
  type PrivateFailureStatus,
} from "./private-http.ts";

export const holderPath = "/holder";
const requestBytes = 1024;
const responseBytes = 1024 * 1024;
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
  deadlineMs?: number;
};

export function createHolderRoute({
  project,
  deadlineMs = privateRequestDeadlineMs,
}: HolderRouteOptions) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    const { signal, checkDeadline } = startPrivateRequest(
      request,
      response,
      deadlineMs,
    );
    const fail = (status: PrivateFailureStatus) =>
      failPrivateRequest(response, status);
    const headers = readPrivateRequestHeaders(
      request,
      holderPath,
      requestBytes,
    );
    if (headers.status !== 200) return fail(headers.status);
    if (!project) return fail(503);

    try {
      const body = await readPrivateRequestBody(request, requestBytes);
      checkDeadline();
      if (body.status !== 200) return fail(body.status);
      const decoded = decodeProposalJsonBytes(body.bytes);
      if (!decoded.ok) return fail(400);
      const input = holderProjectionRequest.safeParse(decoded.value);
      if (!input.success) return fail(400);
      const { as_of, ...selection } = input.data;
      checkDeadline();

      const projection = await project(selection, headers.token, as_of, signal);
      checkDeadline();
      const json = JSON.stringify(projection);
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
