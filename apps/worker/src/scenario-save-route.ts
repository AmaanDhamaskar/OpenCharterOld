import { createHash } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  failPrivateRequest,
  privateRequestDeadlineMs,
  readPrivateRequestBody,
  readPrivateRequestHeaders,
  startPrivateRequest,
  type PrivateFailureStatus,
} from "./private-http.ts";
import {
  scenarioSaveRequestBytes,
  scenarioUuid,
} from "./scenario-save-contract.ts";
import type { createScenarioSaveHandler } from "./scenario-save.ts";

export const scenarioSavePath = "/equity/scenarios/save";

export type ScenarioSaveRouteOptions = {
  save?: ReturnType<typeof createScenarioSaveHandler>;
  deadlineMs?: number;
};

export function createScenarioSaveRoute({
  save,
  deadlineMs = privateRequestDeadlineMs,
}: ScenarioSaveRouteOptions) {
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
      scenarioSavePath,
      scenarioSaveRequestBytes,
    );
    if (headers.status !== 200) return fail(headers.status);
    if (!save) return fail(503);

    try {
      const body = await readPrivateRequestBody(
        request,
        scenarioSaveRequestBytes,
      );
      checkDeadline();
      if (body.status !== 200) return fail(body.status);
      const request_sha256 = createHash("sha256")
        .update(body.bytes)
        .digest("hex");
      const result = await save(body.bytes, headers.token, signal);
      checkDeadline();
      if (
        result.status === "saved" &&
        !scenarioUuid.safeParse(result.id).success
      )
        return fail(503);

      const json = JSON.stringify({
        request_sha256,
        status: result.status,
        ...(result.status === "saved" ? { id: result.id } : {}),
      });
      response
        .writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(json),
          "X-Content-Type-Options": "nosniff",
        })
        .end(json);
    } catch {
      fail(503);
    }
  };
}
