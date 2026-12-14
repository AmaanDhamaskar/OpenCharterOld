import { z } from "zod";

const mib = 1024 * 1024;
export const equityWireLimits = Object.freeze({
  commandBytes: 24 * mib,
  responseBytes: 4096,
  sourceFrameBytes: 8 * mib,
  importSourceBytes: 16 * mib,
  importFiles: 64,
  fileNameLength: 128,
  proposalObjects: 4096,
  proposalBatchBytes: 8 * mib,
  importContextBytes: 64 * 1024,
  evidenceLinks: 8192,
  evidenceBytes: 2 * mib,
  transactionIdLength: 16_384,
});

const uuid = z.guid().refine((value) => value === value.toLowerCase());
const sha256 = z
  .string()
  .length(64)
  .regex(/^[0-9a-f]+$/u);
const revision = (max: string) =>
  z
    .string()
    .regex(/^(0|[1-9][0-9]{0,18})$/u, { abort: true })
    .refine((value) => value.length < max.length || value <= max);
const utcTimestamp = z
  .string()
  .regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{0,5}[1-9])?\+00:00$/u, {
    abort: true,
  })
  .pipe(z.iso.datetime({ offset: true }))
  .refine((value) => !value.startsWith("0000-"));
const intent = z.enum(["post_native", "import_ocf"]);
const identity = {
  company_id: uuid,
  actor_id: uuid,
  membership_id: uuid,
  membership_updated_at: utcTimestamp,
  expected_revision: revision("9223372036854775806"),
};
const encoder = new TextEncoder();
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function boundedArray<T extends z.ZodType>(item: T, max: number) {
  // Check length before Zod visits elements or allocates an issue per item.
  return z
    .custom<unknown[]>((value) => Array.isArray(value) && value.length <= max)
    .pipe(z.array(item));
}

const evidenceLink = z.strictObject({
  transaction_id: z
    .string()
    .max(equityWireLimits.transactionIdLength, { abort: true })
    .refine(
      (value) => !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value),
    ),
  kind: z.enum(["instrument", "consent"]),
  document_id: uuid,
  document_version_id: uuid,
});
const evidence = boundedArray(
  evidenceLink,
  equityWireLimits.evidenceLinks,
).refine((links) => {
  const seen = new Set<string>();
  let bytes = 2; // Array brackets.
  for (const link of links) {
    const key = JSON.stringify([link.transaction_id, link.kind]);
    if (seen.has(key)) return false;
    // JSONB adds one space after each of four colons and four commas
    // (three within the object and one between array entries).
    bytes += encoder.encode(JSON.stringify(link)).length + 8;
    if (bytes - 1 > equityWireLimits.evidenceBytes) return false;
    seen.add(key);
  }
  return true;
});

const base64url = z
  .string()
  .min(2, { abort: true })
  .max(Math.ceil((equityWireLimits.sourceFrameBytes * 4) / 3), { abort: true })
  .regex(/^[A-Za-z0-9_-]+$/u, { abort: true })
  .refine((value) => {
    // Reject alternate spellings with nonzero unused bits in the final sextet.
    const tail = value.at(-1) ?? "";
    const remainder = value.length % 4;
    return (
      remainder === 0 ||
      (remainder === 2 && "AQgw".includes(tail)) ||
      (remainder === 3 && "AEIMQUYcgkosw048".includes(tail))
    );
  });
const importFile = z.strictObject({
  name: z
    .string()
    .max(equityWireLimits.fileNameLength, { abort: true })
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9][A-Za-z0-9_-]*)*$/u)
    .refine(
      (value) =>
        !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(value),
    ),
  bytes_base64url: base64url,
});
const importFiles = boundedArray(
  importFile,
  equityWireLimits.importFiles,
).refine((files) => {
  if (files.length === 0) return false;
  const names = new Set<string>();
  let bytes = 0;
  for (const file of files) {
    const name = file.name.toLowerCase();
    bytes += Math.floor((file.bytes_base64url.length * 3) / 4);
    if (names.has(name) || bytes > equityWireLimits.importSourceBytes)
      return false;
    names.add(name);
  }
  return true;
});

const submission = {
  ...identity,
  submission_id: uuid,
  evidence,
  submission_sha256: sha256,
};
const nativeProposal = z.strictObject({
  command: z.literal("propose_native"),
  intent: z.literal("post_native"),
  ...submission,
  objects_base64url: base64url,
});
const importProposal = z.strictObject({
  command: z.literal("propose_import"),
  intent: z.literal("import_ocf"),
  ...submission,
  files: importFiles,
});
const approvedRequest = {
  ...identity,
  intent,
  request_id: uuid,
  decision_id: uuid,
  review_sha256: sha256,
  batch_sha256: sha256,
};
const execution = z.strictObject({
  command: z.literal("execute_approved"),
  ...approvedRequest,
});
export const equityCommandSchema = z.discriminatedUnion("command", [
  nativeProposal,
  importProposal,
  execution,
]);

const proposalReceipt = {
  ...identity,
  request_id: uuid,
  submission_id: uuid,
  proposed_at: utcTimestamp,
  batch_sha256: sha256,
  review_sha256: sha256,
};
const executionReceipt = z
  .strictObject({
    ...approvedRequest,
    posting_id: uuid,
    ledger_revision: revision("9223372036854775807"),
    posted_at: utcTimestamp,
  })
  .refine(
    ({ expected_revision, ledger_revision }) =>
      BigInt(ledger_revision) === BigInt(expected_revision) + 1n,
  );
export const equityResponseSchema = z.discriminatedUnion("command", [
  z.strictObject({
    command: z.literal("propose_native"),
    submission_sha256: sha256,
    receipt: z.strictObject({
      ...proposalReceipt,
      intent: z.literal("post_native"),
    }),
  }),
  z.strictObject({
    command: z.literal("propose_import"),
    submission_sha256: sha256,
    receipt: z.strictObject({
      ...proposalReceipt,
      intent: z.literal("import_ocf"),
    }),
  }),
  z.strictObject({
    command: z.literal("execute_approved"),
    receipt: executionReceipt,
  }),
]);

export type EquityCommand = z.infer<typeof equityCommandSchema>;
export type EquityResponse = z.infer<typeof equityResponseSchema>;
export type EquityCommandContext = Pick<
  EquityCommand,
  keyof typeof identity | "intent" | "command"
>;

type Submission =
  | Omit<z.infer<typeof nativeProposal>, "submission_sha256">
  | Omit<z.infer<typeof importProposal>, "submission_sha256">;

export async function equitySubmissionSha256(
  input: Submission,
): Promise<string> {
  const source =
    input.command === "propose_native"
      ? input.objects_base64url
      : input.files.map(({ name, bytes_base64url }) => [name, bytes_base64url]);
  const links = input.evidence.map((link) => [
    link.transaction_id,
    link.kind,
    link.document_id,
    link.document_version_id,
  ]);
  const preimage = JSON.stringify([
    "opencharter.equity.submission.v1",
    input.command,
    input.intent,
    input.company_id,
    input.actor_id,
    input.membership_id,
    input.membership_updated_at,
    input.expected_revision,
    input.submission_id,
    source,
    links,
  ]);
  const digest = await globalThis.crypto.subtle.digest(
    "SHA-256",
    encoder.encode(preimage),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

// The import envelope uses 22 markers for its root and two for its arrays.
// Each evidence link and import file use up to nine and five markers,
// respectively, including the comma separating it from another entry.
const commandStructure = {
  depth: 3,
  markers:
    24 + equityWireLimits.evidenceLinks * 9 + equityWireLimits.importFiles * 5,
};
const responseStructure = { depth: 2, markers: 32 };

function hasBoundedStructure(
  text: string,
  limits: { depth: number; markers: number },
): boolean {
  let depth = 0;
  let markers = 0;
  let inString = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (character === "\\") index += 1;
      else if (character === '"') inString = false;
      continue;
    }
    switch (character) {
      case '"':
        inString = true;
        break;
      case "{":
      case "[":
        depth += 1;
        if (depth > limits.depth) return false;
        // Openers, member colons and commas together bound containers and entries.
        markers += 1;
        break;
      case "}":
      case "]":
        depth -= 1;
        if (depth < 0) return false;
        break;
      case ":":
      case ",":
        markers += 1;
        break;
    }
    if (markers > limits.markers) return false;
  }
  return depth === 0 && !inString;
}

function parseMessage<T>(
  bytes: Uint8Array,
  limit: number,
  structure: { depth: number; markers: number },
  schema: z.ZodType<T>,
): T | undefined {
  if (bytes.byteLength > limit) return undefined;
  try {
    const text = utf8.decode(bytes);
    if (!hasBoundedStructure(text, structure)) return undefined;
    const input: unknown = JSON.parse(text);
    const parsed = schema.safeParse(input);
    // JSON.stringify cannot reproduce duplicate members or alternate escapes.
    // Only serialize after validation limits container shapes and depth.
    if (parsed.success && JSON.stringify(input) === text) return parsed.data;
  } catch {
    // Expose a fixed failure to the transport. The message can contain private data.
  }
  return undefined;
}

export async function parseEquityCommand(
  bytes: Uint8Array,
): Promise<EquityCommand | undefined> {
  const command = parseMessage(
    bytes,
    equityWireLimits.commandBytes,
    commandStructure,
    equityCommandSchema,
  );
  if (!command || command.command === "execute_approved") return command;
  return (await equitySubmissionSha256(command)) === command.submission_sha256
    ? command
    : undefined;
}

export function parseEquityResponse(
  bytes: Uint8Array,
): EquityResponse | undefined {
  return parseMessage(
    bytes,
    equityWireLimits.responseBytes,
    responseStructure,
    equityResponseSchema,
  );
}

type RequestIdentity = Omit<EquityCommandContext, "command">;

function matchesIdentity(left: RequestIdentity, right: RequestIdentity) {
  return (
    left.company_id === right.company_id &&
    left.actor_id === right.actor_id &&
    left.membership_id === right.membership_id &&
    left.membership_updated_at === right.membership_updated_at &&
    left.expected_revision === right.expected_revision &&
    left.intent === right.intent
  );
}

export function matchesEquityCommandContext(
  command: EquityCommand,
  context: EquityCommandContext,
) {
  return (
    command.command === context.command && matchesIdentity(command, context)
  );
}

export function matchesEquityResponse(
  response: EquityResponse,
  command: EquityCommand,
) {
  if (
    response.command !== command.command ||
    !matchesIdentity(response.receipt, command)
  )
    return false;
  if (
    response.command === "execute_approved" &&
    command.command === "execute_approved"
  ) {
    return (
      response.receipt.request_id === command.request_id &&
      response.receipt.decision_id === command.decision_id &&
      response.receipt.review_sha256 === command.review_sha256 &&
      response.receipt.batch_sha256 === command.batch_sha256
    );
  }
  return (
    response.command !== "execute_approved" &&
    command.command !== "execute_approved" &&
    response.submission_sha256 === command.submission_sha256 &&
    response.receipt.submission_id === command.submission_id
  );
}
