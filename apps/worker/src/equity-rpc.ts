import {
  equityCommandSchema,
  equityResponseSchema,
  equitySubmissionSha256,
  equityWireLimits,
  getEquityPermissions,
  matchesEquityCommandContext,
  matchesEquityResponse,
  type EquityCommand,
} from "@opencharter/core";
import {
  computeProposalIdentity,
  decodeOcfJsonBytes,
  decodeOcfPackage,
  decodeProposalJsonBytes,
  parseApprovedEquityProposal,
  verifyProposalIdentity,
  type ApprovedEquityProposal,
  type OcfPackage,
} from "@opencharter/equity/server";
import {
  validateOcfObject,
  type OcfObject,
} from "@opencharter/equity/validation";
import { z } from "zod";
import {
  createSupabaseEquityAuthorizer,
  type EquityGrant,
} from "./equity-auth.ts";
import {
  equityRpcRequestLimit,
  parseEquityRpcOrigin,
  sendEquityRpc,
  type EquityRpcOperation,
} from "./equity-rpc-transport.ts";

type ExecutionCommand = Extract<EquityCommand, { command: "execute_approved" }>;
type ProposalCommand = Exclude<EquityCommand, ExecutionCommand>;
type ProposalInput = Readonly<{
  objects: readonly OcfObject[];
  evidence: readonly ProposalCommand["evidence"][number][];
  importContext: OcfPackage["importContext"] | null;
}>;

type RpcError =
  | "invalid"
  | "denied"
  | "inaccessible"
  | "conflict"
  | "capacity"
  | "unavailable"
  | "ambiguous";
type RpcFailure = { ok: false; error: RpcError };
type RpcResult<T> = { ok: true; data: T } | RpcFailure;

const rpcTimeoutMs = 10_000;
const databaseError = z.strictObject({
  code: z.string(),
  message: z.string(),
  details: z.string().nullable(),
  hint: z.string().nullable(),
});
const jwtHeader = z.object({ alg: z.string() });
const jwtClaims = z.object({
  role: z.string(),
  exp: z.int().positive().optional(),
  is_anonymous: z.boolean().optional(),
});
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function jwt(value: string | undefined) {
  if (!value || value.length > 8192 || !/^[\w-]+\.[\w-]+\.[\w-]+$/u.test(value))
    return;
  try {
    const segments = value.split(".");
    const [header, claims, signature] = segments.map((part) =>
      Buffer.from(part, "base64url"),
    );
    if (
      ![header, claims, signature].every(
        (part, i) => part.toString("base64url") === segments[i],
      )
    )
      return;
    return {
      ...jwtClaims.parse(JSON.parse(utf8.decode(claims))),
      ...jwtHeader.parse(JSON.parse(utf8.decode(header))),
      signatureLength: signature.byteLength,
    };
  } catch {
    return;
  }
}

function failure(error: RpcError): RpcFailure {
  return { ok: false, error };
}

function errorCode(status: number, bytes: Uint8Array) {
  const decoded = decodeProposalJsonBytes(bytes);
  if (!decoded.ok) return;
  const parsed = databaseError.safeParse(decoded.value);
  if (!parsed.success) return;
  const { code } = parsed.data;
  if (status === 400 && code === "22023") return "invalid";
  if ((status === 400 || status === 500) && code === "P0002")
    return "inaccessible";
  if (status === 403 && code === "42501") return "denied";
  if (status === 409 && code === "23505") return "conflict";
  if (status === 500 && code === "54000") return "capacity";
}

function identityArgs(command: EquityCommand) {
  return {
    p_company_id: command.company_id,
    p_actor_id: command.actor_id,
    p_membership_id: command.membership_id,
    p_membership_updated_at: command.membership_updated_at,
    p_expected_revision: command.expected_revision,
  };
}

function executionArgs(command: ExecutionCommand) {
  return {
    ...identityArgs(command),
    p_request_id: command.request_id,
    p_decision_id: command.decision_id,
    p_review_sha256: command.review_sha256,
  };
}

function postingArgs(command: ExecutionCommand) {
  return {
    ...executionArgs(command),
    p_intent: command.intent,
    p_batch_sha256: command.batch_sha256,
  };
}

function exactGrant(expected: EquityGrant, actual: EquityGrant) {
  return (
    expected.company_id === actual.company_id &&
    expected.actor_id === actual.actor_id &&
    expected.membership_id === actual.membership_id &&
    expected.membership_updated_at === actual.membership_updated_at &&
    expected.role === actual.role &&
    expected.workspace_scopes.length === actual.workspace_scopes.length &&
    expected.workspace_scopes.every(
      (scope, i) => scope === actual.workspace_scopes[i],
    )
  );
}

function freezeJson<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freezeJson(child);
    Object.freeze(value);
  }
  return value;
}

function nativeObjects(frame: string) {
  const decoded = decodeOcfJsonBytes(Buffer.from(frame, "base64url"));
  if (
    !decoded.ok ||
    !Array.isArray(decoded.value) ||
    decoded.value.length > equityWireLimits.proposalObjects
  )
    return;
  const objects: OcfObject[] = [];
  for (const item of decoded.value) {
    const result = validateOcfObject(item);
    if (!result.ok) return;
    objects.push(result.value);
  }
  return objects;
}

function proposalInput(command: ProposalCommand): ProposalInput | undefined {
  if (command.command === "propose_native") {
    const objects = nativeObjects(command.objects_base64url);
    if (objects)
      return { objects, evidence: command.evidence, importContext: null };
    return;
  }
  const result = decodeOcfPackage(
    command.files.map(({ name, bytes_base64url }) => ({
      name,
      bytes: Buffer.from(bytes_base64url, "base64url"),
    })),
  );
  if (result.ok)
    return {
      objects: result.value.objects,
      evidence: command.evidence,
      importContext: result.value.importContext,
    };
}

function evidenceMatches(input: ProposalInput) {
  const ids = new Set<string>();
  const transactions = new Set<string>();
  for (const { id, object_type: type } of input.objects) {
    if (typeof id !== "string" || id.length === 0 || ids.has(id)) return false;
    ids.add(id);
    if (
      type.startsWith("TX_") ||
      type === "CE_STAKEHOLDER_STATUS" ||
      type === "CE_STAKEHOLDER_RELATIONSHIP"
    )
      transactions.add(id);
  }
  return input.evidence.every(({ transaction_id }) =>
    transactions.has(transaction_id),
  );
}

function proposalIdentity(
  command: ProposalCommand,
  input: ProposalInput,
  requestId: string,
  proposedAt: string,
) {
  return {
    companyId: command.company_id,
    actorId: command.actor_id,
    membershipId: command.membership_id,
    membershipUpdatedAt: command.membership_updated_at,
    submissionId: command.submission_id,
    intent: command.intent,
    expectedRevision: command.expected_revision,
    requestId,
    proposedAt,
    ...input,
  };
}

function proposalResponse(
  bytes: Uint8Array,
  command: ProposalCommand,
  input: ProposalInput,
) {
  const decoded = decodeProposalJsonBytes(bytes);
  if (!decoded.ok) return;
  const parsed = equityResponseSchema.safeParse({
    command: command.command,
    submission_sha256: command.submission_sha256,
    receipt: decoded.value,
  });
  if (
    !parsed.success ||
    parsed.data.command === "execute_approved" ||
    !matchesEquityResponse(parsed.data, command)
  )
    return;
  const receipt = parsed.data.receipt;
  if (
    verifyProposalIdentity(
      proposalIdentity(command, input, receipt.request_id, receipt.proposed_at),
      {
        batchSha256: receipt.batch_sha256,
        reviewSha256: receipt.review_sha256,
      },
    ).ok
  )
    return parsed.data;
}

function postingResponse(bytes: Uint8Array, command: ExecutionCommand) {
  const decoded = decodeProposalJsonBytes(bytes);
  if (!decoded.ok) return;
  const parsed = equityResponseSchema.safeParse({
    command: "execute_approved",
    receipt: decoded.value,
  });
  if (
    parsed.success &&
    parsed.data.command === "execute_approved" &&
    matchesEquityResponse(parsed.data, command)
  )
    return parsed.data;
}

// Each factory instance issues immutable proposal and execution inputs. T27 runs
// its full ledger and evidence validation on these exact values before a write.
export function createSupabaseEquityRpc(
  env: NodeJS.ProcessEnv,
  timeoutMs = rpcTimeoutMs,
) {
  const origin = parseEquityRpcOrigin(env.NEXT_PUBLIC_SUPABASE_URL);
  const service = env.SUPABASE_SERVICE_ROLE_KEY;
  const anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceClaims = jwt(service);
  if (
    !origin ||
    !service ||
    !anon ||
    service.includes(anon) ||
    anon.includes(service) ||
    origin.origin.toLowerCase().includes(service.toLowerCase()) ||
    (jwt(anon)?.role !== "anon" &&
      !/^sb_publishable_[\w-]{16,}$/u.test(anon)) ||
    serviceClaims?.role !== "service_role" ||
    serviceClaims.alg !== "HS256" ||
    serviceClaims.signatureLength !== 32 ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > rpcTimeoutMs
  )
    return null;
  const authorize = createSupabaseEquityAuthorizer({
    NEXT_PUBLIC_SUPABASE_URL: origin.origin,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: anon,
  });
  if (!authorize) return null;

  const connection = { origin, service, anon, authorize };
  const proposals = new WeakMap<ProposalInput, ProposalCommand>();
  const approved = new WeakMap<
    ApprovedEquityProposal,
    { sender: EquityGrant; command: ExecutionCommand }
  >();

  async function call<T>(
    operation: EquityRpcOperation,
    command: EquityCommand,
    supplied: EquityGrant,
    args: object,
    decode: (bytes: Uint8Array) => T | undefined,
    parentSignal: AbortSignal,
  ): Promise<RpcResult<T>> {
    const { origin, service, anon, authorize } = connection;
    const writes =
      operation === "recordProposal" || operation === "commitPosting";
    const signal = AbortSignal.any([
      parentSignal,
      AbortSignal.timeout(timeoutMs),
    ]);
    const deadline = performance.now() + timeoutMs;
    let dispatched = false;
    try {
      signal.throwIfAborted();
      const grant = {
        ...supplied,
        workspace_scopes: [...supplied.workspace_scopes],
      };
      const bearer = grant.accessToken;
      const claims = jwt(bearer);
      const expiry = (claims?.exp ?? 0) * 1000;
      if (
        claims?.role !== "authenticated" ||
        claims.is_anonymous === true ||
        bearer.includes(service) ||
        bearer === anon ||
        !Number.isSafeInteger(expiry) ||
        expiry <= Date.now() ||
        !matchesEquityCommandContext(command, { ...command, ...grant })
      )
        return failure("denied");
      const permissions = getEquityPermissions({
        role: grant.role,
        workspace_scopes: grant.workspace_scopes,
      });
      if (
        !(command.command === "execute_approved"
          ? permissions.canApproveLedgerChange
          : permissions.canProposeLedgerChange)
      )
        return failure("denied");
      const containsCredential = (value: string) =>
        [service, anon, bearer].some((secret) => value.includes(secret));
      const body = JSON.stringify(args);
      if (
        Buffer.byteLength(body) > equityRpcRequestLimit(operation) ||
        containsCredential(body)
      )
        return failure("invalid");

      async function verifyGrant() {
        signal.throwIfAborted();
        if (performance.now() >= deadline) return "unavailable";
        const result = await authorize(grant, bearer, signal);
        signal.throwIfAborted();
        if (performance.now() >= deadline) return "unavailable";
        if (result.status === 503) return "unavailable";
        if (
          expiry <= Date.now() ||
          result.status !== 200 ||
          !exactGrant(grant, result.grant)
        )
          return "denied";
      }
      const before = await verifyGrant();
      if (before) return failure(before);
      dispatched = true;
      const { status, bytes } = await sendEquityRpc(
        origin,
        service,
        operation,
        body,
        signal,
      );
      signal.throwIfAborted();
      if (performance.now() >= deadline) throw new Error();
      if (status !== 200)
        return failure(
          errorCode(status, bytes) ?? (writes ? "ambiguous" : "unavailable"),
        );
      const data = decode(bytes);
      if (
        data === undefined ||
        containsCredential(JSON.stringify(data)) ||
        performance.now() >= deadline
      )
        throw new Error();
      if (!writes) {
        const after = await verifyGrant();
        if (after) return failure(after);
      }
      return { ok: true, data };
    } catch {
      return failure(dispatched && writes ? "ambiguous" : "unavailable");
    }
  }

  return {
    async prepareProposal(
      selected: ProposalCommand,
      signal: AbortSignal,
    ): Promise<RpcResult<ProposalInput>> {
      const deadline = performance.now() + timeoutMs;
      if (signal.aborted) return failure("unavailable");
      const parsed = equityCommandSchema.safeParse(selected);
      if (!parsed.success || parsed.data.command === "execute_approved")
        return failure("invalid");
      const command = parsed.data;
      if ((await equitySubmissionSha256(command)) !== command.submission_sha256)
        return failure("invalid");
      if (signal.aborted || performance.now() >= deadline)
        return failure("unavailable");
      const input = proposalInput(command);
      // PostgreSQL assigns the request ID and time. Use valid placeholders to
      // enforce the T59 JSONB limits before submission.
      if (
        !input ||
        !evidenceMatches(input) ||
        !computeProposalIdentity(
          proposalIdentity(
            command,
            input,
            command.submission_id,
            command.membership_updated_at,
          ),
        ).ok
      )
        return failure("invalid");
      freezeJson(input);
      if (signal.aborted || performance.now() >= deadline)
        return failure("unavailable");
      proposals.set(input, command);
      return { ok: true, data: input };
    },
    reads: {
      async readExecutionInput(
        selected: ExecutionCommand,
        grant: EquityGrant,
        signal: AbortSignal,
      ) {
        const parsed = equityCommandSchema.safeParse(selected);
        if (!parsed.success || parsed.data.command !== "execute_approved")
          return failure("invalid");
        const { command: operation, ...expected } = parsed.data;
        const command = { command: operation, ...expected };
        const sender = {
          ...grant,
          workspace_scopes: [...grant.workspace_scopes],
        };
        const result = await call(
          "readExecutionInput",
          command,
          sender,
          executionArgs(command),
          (bytes) => freezeJson(parseApprovedEquityProposal(bytes, expected)),
          signal,
        );
        if (result.ok) approved.set(result.data, { sender, command });
        return result;
      },
      async recoverPosting(
        selected: ExecutionCommand,
        grant: EquityGrant,
        signal: AbortSignal,
      ) {
        const parsed = equityCommandSchema.safeParse(selected);
        if (!parsed.success || parsed.data.command !== "execute_approved")
          return failure("invalid");
        const command = parsed.data;
        return call(
          "recoverPosting",
          command,
          grant,
          postingArgs(command),
          (bytes) => postingResponse(bytes, command),
          signal,
        );
      },
    },
    writes: {
      async recordProposal(
        input: ProposalInput,
        grant: EquityGrant,
        signal: AbortSignal,
      ) {
        const command = proposals.get(input);
        if (!command) return failure("invalid");
        return call(
          "recordProposal",
          command,
          grant,
          {
            ...identityArgs(command),
            p_submission_id: command.submission_id,
            p_intent: command.intent,
            p_objects: input.objects,
            p_evidence: input.evidence,
            p_import_context: input.importContext,
          },
          (bytes) => proposalResponse(bytes, command, input),
          signal,
        );
      },
      async commitPosting(
        input: ApprovedEquityProposal,
        grant: EquityGrant,
        signal: AbortSignal,
      ) {
        const verified = approved.get(input);
        if (!verified) return failure("invalid");
        const { command, sender } = verified;
        if (
          !exactGrant(sender, grant) ||
          sender.accessToken !== grant.accessToken
        )
          return failure("denied");
        return call(
          "commitPosting",
          command,
          grant,
          {
            ...postingArgs(command),
            p_validated_objects: input.objects,
          },
          (bytes) => postingResponse(bytes, command),
          signal,
        );
      },
    },
  };
}
