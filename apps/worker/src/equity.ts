import {
  equityWireLimits,
  getEquityPermissions,
  matchesEquityCommandContext,
  matchesEquityResponse,
  parseEquityCommand,
  parseEquityResponse,
  type EquityCommand,
  type EquityCommandContext,
} from "@opencharter/core";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { EquityAuthorizer, EquityGrant } from "./equity-auth.ts";
import {
  failPrivateRequest,
  privateRequestDeadlineMs,
  readPrivateRequestBody,
  readPrivateRequestHeaders,
  startPrivateRequest,
  type PrivateFailureStatus,
} from "./private-http.ts";

type Failure = { status: PrivateFailureStatus };
type EquityResult = { status: 200; body: Uint8Array } | Failure;
type OperationContext = Pick<
  EquityCommandContext,
  "company_id" | "command" | "intent" | "expected_revision"
>;
type EquityPreparation =
  | {
      status: 200;
      context: OperationContext;
      run: () => Promise<EquityResult>;
    }
  | Failure;

// Preparation reads authoritative operation and revision state. It must have
// no effects. The route verifies that context before it invokes the continuation.
type PrepareEquityOperation = (
  command: Readonly<EquityCommand>,
  grant: EquityGrant,
  signal: AbortSignal,
) => Promise<EquityPreparation>;

export type EquityRouteOptions = {
  authorize?: EquityAuthorizer | null;
  handlers?: Partial<Record<EquityCommand["command"], PrepareEquityOperation>>;
  deadlineMs?: number;
};

export function createEquityRoute({
  authorize,
  handlers,
  deadlineMs = privateRequestDeadlineMs,
}: EquityRouteOptions) {
  return async (request: IncomingMessage, response: ServerResponse) => {
    const { signal, checkDeadline } = startPrivateRequest(
      request,
      response,
      deadlineMs,
    );
    const limit = equityWireLimits.commandBytes;
    const headers = readPrivateRequestHeaders(request, "/equity", limit);
    const fail = (status: PrivateFailureStatus) =>
      failPrivateRequest(response, status);
    if (headers.status !== 200) return fail(headers.status);
    if (!authorize) return fail(503);

    try {
      const body = await readPrivateRequestBody(request, limit);
      checkDeadline();
      if (body.status !== 200) return fail(body.status);
      const parsed = await parseEquityCommand(body.bytes);
      checkDeadline();
      if (!parsed) return fail(400);
      const command = Object.freeze(parsed);

      const authorization = await authorize(
        { company_id: command.company_id, actor_id: command.actor_id },
        headers.token,
        signal,
      );
      checkDeadline();
      if (authorization.status !== 200) return fail(authorization.status);
      const grant = Object.freeze(authorization.grant);
      const identity = {
        company_id: grant.company_id,
        actor_id: grant.actor_id,
        membership_id: grant.membership_id,
        membership_updated_at: grant.membership_updated_at,
      };
      const permissions = getEquityPermissions({
        role: grant.role,
        workspace_scopes: grant.workspace_scopes,
      });
      if (
        command.company_id !== identity.company_id ||
        command.actor_id !== identity.actor_id ||
        command.membership_id !== identity.membership_id ||
        command.membership_updated_at !== identity.membership_updated_at ||
        !(command.command === "execute_approved"
          ? permissions.canApproveLedgerChange
          : permissions.canProposeLedgerChange)
      )
        return fail(403);

      const prepare = handlers?.[command.command];
      if (!prepare) return fail(503);
      const operation = await prepare(command, grant, signal);
      checkDeadline();
      if (operation.status !== 200) return fail(operation.status);
      const context = operation.context;
      if (
        context.company_id !== identity.company_id ||
        context.command !== command.command ||
        context.intent !== command.intent
      )
        return fail(403);
      if (
        !matchesEquityCommandContext(command, {
          ...identity,
          command: context.command,
          intent: context.intent,
          expected_revision: context.expected_revision,
        })
      )
        return fail(409);

      const result = await operation.run();
      checkDeadline();
      if (result.status !== 200) return fail(result.status);
      if (!(result.body instanceof Uint8Array)) return fail(503);
      if (result.body.byteLength > equityWireLimits.responseBytes)
        return fail(413);
      const bytes = Buffer.from(result.body);
      const receipt = parseEquityResponse(bytes);
      checkDeadline();
      if (!receipt || !matchesEquityResponse(receipt, command))
        return fail(503);

      response
        .writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": bytes.byteLength,
        })
        .end(bytes);
    } catch {
      fail(503);
    }
  };
}
