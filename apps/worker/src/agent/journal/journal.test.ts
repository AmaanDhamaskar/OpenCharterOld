import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import { loadMasterKey, type WrappedCompanyKey } from "@opencharter/signing";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createAgentJournal,
  maxPlaintextBytes,
  type AgentJournalReceipt,
  type AgentJournalSession,
  type PreparedAgentEvent,
} from "./index.ts";
import {
  bindInteractiveKeyInitializer,
  type InteractiveKeyInitializer,
} from "./interactive-key.ts";
import * as rpcJson from "./rpc-json.ts";
import {
  manifestPageSchema,
  maxSequence,
  rowSchema,
  sequenceBytes,
} from "./schema.ts";

const companyId = "00000000-0000-4000-8000-000000000001";
const actorId = "00000000-0000-4000-8000-000000000002";
const membershipId = "00000000-0000-4000-8000-000000000003";
const sessionId = "00000000-0000-4000-8000-000000000004";
const runId = "00000000-0000-4000-8000-000000000005";
const otherId = "00000000-0000-4000-8000-000000000006";
const membershipVersion = "2026-12-01T00:00:00.000001Z";
const createdAt = "2026-12-01T00:00:00.000002+00:00";
const plaintext = Buffer.from("Synthetic journal bytes.");

function token(claims: object) {
  const encode = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  return [
    encode({ alg: "HS256", typ: "JWT" }),
    encode(claims),
    Buffer.alloc(32, 7).toString("base64url"),
  ].join(".");
}

const bearerExpiry = 4_000_000_000;
const claims = {
  sub: actorId,
  role: "authenticated",
  is_anonymous: false,
  session_id: sessionId,
};
const serviceKey = token({ role: "service_role" });
const publicKey = token({ role: "anon" });
const session: AgentJournalSession = {
  run: {
    companyId,
    userId: actorId,
    membershipId,
    membershipUpdatedAt: membershipVersion,
    kind: "interactive",
    workspace: "equity",
    task: "equity_cap_table",
  },
  runId,
  accessToken: token({ ...claims, exp: bearerExpiry }),
};

type Row = AgentJournalReceipt & { envelope: PreparedAgentEvent["envelope"] };
type ManifestPage = ReturnType<typeof manifestPageSchema.parse>[0];
const cleanups: (() => Promise<void>)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of cleanups.splice(0)) await close();
  vi.unstubAllEnvs();
});

function reply(
  response: ServerResponse,
  status: number,
  body: unknown,
  transform?: (json: string) => string,
) {
  response.writeHead(status, { "Content-Type": "application/json" });
  const json = JSON.stringify(body);
  response.end(transform ? transform(json) : json);
}

function keyRow(wrapped: WrappedCompanyKey) {
  return { company_id: companyId, run_id: runId, wrapped_key: wrapped };
}

async function fixture(timeoutMs?: number) {
  vi.stubEnv("APP_ENCRYPTION_KEY", Buffer.alloc(32, 1).toString("base64"));
  const companyKeys = loadMasterKey();
  const storedKey = companyKeys.wrapCompanyKey(companyId, Buffer.alloc(32, 2));
  const wrapped = vi
    .fn<(id: string, signal: AbortSignal) => Promise<WrappedCompanyKey>>()
    .mockResolvedValue(storedKey);
  const rows: Row[] = [];
  const state = {
    revoked: false,
    terminal: false,
    authDenied: false,
    authTrailer: false,
    dropAppend: false,
    rollback: false,
    uncommitted: false,
    changedReceipt: false,
    transformAuthJson: (json: string) => json,
    transformPage: (page: Row[]) => page,
    transformManifest: (page: ManifestPage) => [page],
    transformManifestJson: (json: string) => json,
    manifestReads: 0,
    historyReads: 0,
    transformReceiptJson: (json: string) => json,
    transformHistoryJson: (json: string) => json,
    keyRows: [keyRow(storedKey)],
    keyReads: 0,
    transformKeyJson: (json: string) => json,
    appends: 0,
    authReads: 0,
    rpcRequests: 0,
  };
  const server = createServer(async (request, response) => {
    if (request.url === "/auth/v1/user") {
      state.authReads++;
      if (
        state.authDenied ||
        request.headers.authorization !== `Bearer ${session.accessToken}` ||
        request.headers.apikey !== publicKey
      ) {
        return reply(response, 401, {});
      }
      if (state.authTrailer) {
        response.setHeader("Transfer-Encoding", "chunked");
        response.addTrailers({ "X-Synthetic-Trailer": "fixture" });
      }
      return reply(
        response,
        200,
        { id: actorId, is_anonymous: false },
        state.transformAuthJson,
      );
    }

    state.rpcRequests++;
    if (request.url === "/rest/v1/rpc/read_agent_run_manifest") {
      state.manifestReads++;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    const args = JSON.parse(raw);
    if (
      request.headers.authorization !== `Bearer ${serviceKey}` ||
      request.headers.apikey !== serviceKey ||
      raw.includes(session.accessToken) ||
      raw.includes(plaintext.toString("utf8")) ||
      args.p_company_id !== companyId ||
      args.p_actor_id !== actorId ||
      args.p_membership_id !== membershipId ||
      args.p_membership_updated_at !== membershipVersion ||
      args.p_workspace_scope !== "equity" ||
      args.p_task !== "equity_cap_table" ||
      args.p_run_id !== runId ||
      args.p_verified_claims?.session_id !== sessionId ||
      args.p_verified_claims?.sub !== actorId ||
      args.p_verified_claims?.role !== "authenticated" ||
      args.p_verified_claims?.is_anonymous !== false ||
      state.revoked
    ) {
      return reply(response, 403, {});
    }

    if (request.url === "/rest/v1/rpc/read_agent_run_manifest") {
      const head = rows.length;
      const after = args.p_after_sequence;
      const through = args.p_through_sequence ?? head;
      const last = Math.min(through, after + args.p_limit);
      const entries = rows
        .slice(after, last)
        .map(({ sequence, payload_id, purpose }) => ({
          sequence,
          payload_id,
          purpose,
        }));
      return reply(
        response,
        200,
        state.transformManifest({
          company_id: companyId,
          run_id: runId,
          run_status: state.terminal ? "succeeded" : "running",
          committed_last_sequence: head,
          through_sequence: through,
          next_after_sequence: last < through ? last : null,
          entries,
        }),
        state.transformManifestJson,
      );
    }

    if (request.url === "/rest/v1/rpc/read_agent_run_events") {
      const after = args.p_after_sequence;
      const page = rows
        .filter(({ sequence }) => sequence > after)
        .slice(0, args.p_limit);
      if (after === maxSequence) return reply(response, 200, page);
      state.historyReads++;
      return reply(
        response,
        200,
        state.transformPage(page),
        state.transformHistoryJson,
      );
    }
    if (request.url === "/rest/v1/rpc/resolve_agent_run_journal_key") {
      state.keyReads++;
      return reply(response, 200, state.keyRows, state.transformKeyJson);
    }
    if (request.url !== "/rest/v1/rpc/append_agent_run_event") {
      return reply(response, 404, {});
    }

    state.appends++;
    if (state.terminal) return reply(response, 403, {});
    const event: Row = {
      company_id: companyId,
      run_id: runId,
      actor_id: actorId,
      sequence: args.p_sequence,
      purpose: args.p_purpose,
      payload_id: args.p_payload_id,
      envelope: args.p_envelope,
      created_at: createdAt,
    };
    const found = rows.find((row) => row.payload_id === event.payload_id);
    if (
      (found && JSON.stringify(found) !== JSON.stringify(event)) ||
      (!found && event.sequence !== rows.length + 1)
    ) {
      return reply(response, 409, {});
    }
    if (state.rollback) {
      response.setHeader("Preference-Applied", "tx=commit, tx=rollback");
    } else if (!found && !state.uncommitted) {
      rows.push(event);
    }
    if (state.dropAppend) return response.destroy();
    const saved = found ?? event;
    const receipt = {
      company_id: saved.company_id,
      run_id: saved.run_id,
      actor_id: saved.actor_id,
      sequence: saved.sequence,
      payload_id: saved.payload_id,
      purpose: saved.purpose,
      created_at: saved.created_at,
    };
    const createdTime = state.changedReceipt
      ? "2026-12-01T00:00:00.000003+00:00"
      : receipt.created_at;
    return reply(
      response,
      200,
      [{ ...receipt, created_at: createdTime }],
      state.transformReceiptJson,
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Missing test server.");
  }
  const options = {
    env: {
      NEXT_PUBLIC_SUPABASE_URL: `http://127.0.0.1:${address.port}`,
      NEXT_PUBLIC_SUPABASE_ANON_KEY: publicKey,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    },
    companyKeys,
    readWrappedCompanyKey: wrapped,
    timeoutMs,
  };
  const journal = createAgentJournal(options);
  if (!journal) throw new Error("Missing test journal.");
  return { journal, state, rows, companyKeys, wrapped, options };
}

const signal = () => new AbortController().signal;
const input = { sequence: 1, purpose: "input" } as const;
const output = { sequence: 1, purpose: "output" } as const;

function reference({ sequence, purpose, payloadId }: PreparedAgentEvent) {
  return { sequence, purpose, payloadId };
}

describe("interactive agent journal", () => {
  it.each(["missing", "different"] as const)(
    "withholds a seal when the initialized key confirmation is %s",
    async (confirmation) => {
      const { companyKeys, options, state } = await fixture();
      const journal = createAgentJournal({ env: options.env, companyKeys })!;
      const owner = { signal: signal(), verify: () => Promise.resolve() };
      const initialize = vi.fn<InteractiveKeyInitializer>((_scope, wrapped) =>
        Promise.resolve({ rows: [keyRow(wrapped)] }),
      );
      const unwrap = vi.spyOn(companyKeys, "unwrapCompanyKey");
      if (confirmation === "missing") state.keyRows = [];

      const clear = bindInteractiveKeyInitializer(owner, initialize);
      try {
        await expect(
          journal.prepare(session, input, plaintext, owner.signal, owner),
        ).rejects.toMatchObject({ code: "unavailable" });
        expect(initialize).toHaveBeenCalledOnce();
        expect(state.keyReads).toBe(1);
        expect(unwrap).not.toHaveBeenCalled();
      } finally {
        clear();
      }
    },
  );

  it("enforces the total key response byte limit before unwrapping", async () => {
    const { companyKeys, options, state } = await fixture();
    const journal = createAgentJournal({ env: options.env, companyKeys })!;
    const unwrap = vi.spyOn(companyKeys, "unwrapCompanyKey");
    state.transformKeyJson = (json) => json.padEnd(33_792);

    await expect(
      journal.prepare(session, input, plaintext, signal()),
    ).resolves.toMatchObject({ companyId, runId });
    expect(unwrap).toHaveBeenCalledOnce();

    state.transformKeyJson = (json) => json.padEnd(33_793);
    await expect(
      journal.prepare(session, input, plaintext, signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(state.keyReads).toBe(2);
    expect(unwrap).toHaveBeenCalledOnce();
  });

  it("rejects a key version that rounds to a safe integer", async () => {
    const { companyKeys, options, state } = await fixture();
    const journal = createAgentJournal({ env: options.env, companyKeys })!;
    const unwrap = vi.spyOn(companyKeys, "unwrapCompanyKey");
    state.transformKeyJson = (json) =>
      json.replace(
        '"masterKeyVersion":1',
        '"masterKeyVersion":1.00000000000000001',
      );

    await expect(
      journal.prepare(session, input, plaintext, signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(state.keyReads).toBe(1);
    expect(unwrap).not.toHaveBeenCalled();
  });

  it("encrypts and reads all five event purposes", async () => {
    const { journal, rows } = await fixture();
    const purposes = [
      "input",
      "tool-request",
      "tool-result",
      "output",
      "checkpoint",
    ] as const;
    for (const [index, purpose] of purposes.entries()) {
      const event = await journal.prepare(
        session,
        { sequence: index + 1, purpose },
        plaintext,
        signal(),
      );
      expect(JSON.stringify(event)).not.toContain(plaintext.toString());
      const receipt = await journal.append(session, event, signal());
      expect(receipt).toMatchObject({
        created_at: createdAt,
        payload_id: event.payloadId,
        purpose,
      });
    }
    const references = rows.map(({ sequence, purpose, payload_id }) => ({
      sequence,
      purpose,
      payloadId: payload_id,
    }));
    for (const batch of [references.slice(0, 4), references.slice(4)]) {
      const events = await journal.read(session, batch, signal());
      expect(events.map((event) => event.plaintext)).toEqual(
        batch.map(() => plaintext),
      );
    }
  });

  it("retries the same write after losing its receipt", async () => {
    const { journal, state, options, rows } = await fixture();
    const event = await journal.prepare(session, input, plaintext, signal());
    state.dropAppend = true;
    const firstAttempt = journal.append(session, event, signal());
    await expect(firstAttempt).rejects.toMatchObject({
      code: "unavailable",
    });
    state.dropAppend = false;
    const recovered: PreparedAgentEvent = JSON.parse(JSON.stringify(event));
    const restarted = createAgentJournal(options)!;
    const receipt = await restarted.append(session, recovered, signal());
    expect(receipt.created_at).toBe(createdAt);
    expect(state.appends).toBe(2);
    expect(rows).toHaveLength(1);

    state.terminal = true;
    expect(await restarted.confirm(session, recovered, signal())).toEqual(
      receipt,
    );
    state.revoked = true;
    const confirmation = restarted.confirm(session, recovered, signal());
    await expect(confirmation).rejects.toMatchObject({
      code: "denied",
    });
    const retry = restarted.append(session, recovered, signal());
    await expect(retry).rejects.toMatchObject({
      code: "denied",
    });
    expect(state.appends).toBe(2);
  });

  it.each(["rollback", "uncommitted", "changedReceipt"] as const)(
    "rejects an unverifiable append response (%s)",
    async (failure) => {
      const { journal, state } = await fixture();
      const event = await journal.prepare(session, output, plaintext, signal());
      state[failure] = true;
      const appending = journal.append(session, event, signal());
      await expect(appending).rejects.toMatchObject({
        code: "unavailable",
      });
      expect(state.appends).toBe(1);
    },
  );

  it.each([
    ["duplicate members", '"sequence":2,"sequence":1'],
    ["escaped duplicate members", '"sequ\\u0065nce":2,"sequence":1'],
    ["a noncanonical integer", '"sequence":1.0'],
    ["a rounded fraction", '"sequence":1.00000000000000001'],
    ["a rounded exponent", '"sequence":100000000000000001e-17'],
  ])("rejects %s in receipts and history", async (_description, sequence) => {
    const { journal, rows, state } = await fixture();
    const event = await journal.prepare(session, input, plaintext, signal());
    const corrupt = (json: string) => json.replace('"sequence":1', sequence);
    state.transformReceiptJson = corrupt;
    const appending = journal.append(session, event, signal());
    await expect(appending).rejects.toMatchObject({ code: "unavailable" });
    expect(rows).toHaveLength(1);

    state.transformHistoryJson = corrupt;
    await expect(
      journal.read(session, [reference(event)], signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it("rejects duplicate members in a nested history envelope", async () => {
    const { journal, state } = await fixture();
    const event = await journal.prepare(session, input, plaintext, signal());
    await journal.append(session, event, signal());
    state.transformHistoryJson = (json) =>
      json.replace('"formatVersion":1', '"formatVersion":2,"formatVersion":1');
    await expect(
      journal.read(session, [reference(event)], signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
  });

  it.each(["timeout", "denied"] as const)(
    "clears the frame and withholds the prepared event when cleanup causes %s",
    async (code) => {
      const { journal, state } = await fixture();
      const monotonicClock = vi.spyOn(performance, "now").mockReturnValue(0);
      const now = Date.now();
      const wallClock = vi.spyOn(Date, "now").mockReturnValue(now);
      const fill = Buffer.prototype.fill;
      let clearedFrame: Buffer | undefined;
      vi.spyOn(Buffer.prototype, "fill").mockImplementation(function (
        this: Buffer,
        ...args
      ) {
        const isFrame =
          this.length === sequenceBytes + plaintext.length &&
          this.readUInt32BE(0) === input.sequence &&
          this.subarray(sequenceBytes).equals(plaintext);
        Reflect.apply(fill, this, args);
        if (isFrame) {
          clearedFrame = Buffer.from(this);
          if (code === "timeout") monotonicClock.mockReturnValue(10_001);
          else wallClock.mockReturnValue(4_000_000_000_000);
        }
        return this;
      });

      const preparing = journal.prepare(session, input, plaintext, signal());
      await expect(preparing).rejects.toMatchObject({ code });
      expect(clearedFrame).toEqual(
        Buffer.alloc(sequenceBytes + plaintext.length),
      );
      expect(state.appends).toBe(0);
    },
  );

  it.each(["timeout", "denied"] as const)(
    "sends no append when serialization causes %s",
    async (code) => {
      const { journal, state } = await fixture();
      const event = await journal.prepare(session, input, plaintext, signal());
      const monotonicClock = vi.spyOn(performance, "now").mockReturnValue(0);
      const now = Date.now();
      const wallClock = vi.spyOn(Date, "now").mockReturnValue(now);
      const stringify = JSON.stringify;
      let serialized = false;
      vi.spyOn(JSON, "stringify").mockImplementation((...args) => {
        const json = stringify(...args);
        const [value] = args;
        if (
          typeof value === "object" &&
          value !== null &&
          Object.hasOwn(value, "p_envelope")
        ) {
          serialized = true;
          if (code === "timeout") monotonicClock.mockReturnValue(10_001);
          else wallClock.mockReturnValue(4_000_000_000_000);
        }
        return json;
      });

      const appending = journal.append(session, event, signal());
      await expect(appending).rejects.toMatchObject({ code });
      expect(serialized).toBe(true);
      expect(state.appends).toBe(0);
    },
  );

  it.each(["timeout", "denied"] as const)(
    "withholds the append receipt when confirmation processing causes %s",
    async (code) => {
      const { journal, rows, state } = await fixture();
      const event = await journal.prepare(session, input, plaintext, signal());
      const monotonicClock = vi.spyOn(performance, "now").mockReturnValue(0);
      const now = Date.now();
      const wallClock = vi.spyOn(Date, "now").mockReturnValue(now);
      const parse = rowSchema.parse.bind(rowSchema);
      const parseConfirmation = vi
        .spyOn(rowSchema, "parse")
        .mockImplementation((...args) => {
          const row = parse(...args);
          if (code === "timeout") monotonicClock.mockReturnValue(10_001);
          else wallClock.mockReturnValue(4_000_000_000_000);
          return row;
        });

      const appending = journal.append(session, event, signal());
      await expect(appending).rejects.toMatchObject({ code });
      expect(parseConfirmation).toHaveBeenCalledOnce();
      expect(rows).toHaveLength(1);

      parseConfirmation.mockRestore();
      monotonicClock.mockRestore();
      wallClock.mockRestore();
      expect(await journal.confirm(session, event, signal())).toMatchObject({
        payload_id: event.payloadId,
      });
      expect(state.appends).toBe(1);
    },
  );

  it.each([
    { code: "denied", cleanup: "read" },
    { code: "denied", cleanup: "operation" },
    { code: "timeout", cleanup: "read" },
    { code: "timeout", cleanup: "operation" },
    { code: "cancelled", cleanup: "read" },
    { code: "cancelled", cleanup: "operation" },
  ] as const)(
    "clears withheld interactive plaintext on $code during $cleanup cleanup",
    async ({ code, cleanup }) => {
      const { journal, wrapped } = await fixture();
      const event = await journal.prepare(session, input, plaintext, signal());
      await journal.append(session, event, signal());
      const references = [reference(event)];
      const caller = new AbortController();
      const monotonicClock = vi.spyOn(performance, "now").mockReturnValue(0);
      const expiresAt = bearerExpiry * 1_000;
      const wallClock = vi.spyOn(Date, "now").mockReturnValue(expiresAt - 1);

      let withheld: Buffer | undefined;
      const subarray = Buffer.prototype.subarray;
      vi.spyOn(Buffer.prototype, "subarray").mockImplementation(function (
        this: Buffer,
        start,
        end,
      ) {
        const view = subarray.call(this, start, end);
        if (
          start === sequenceBytes &&
          this.length === sequenceBytes + plaintext.length &&
          view.equals(plaintext)
        ) {
          withheld = view;
        }
        return view;
      });

      const key = await wrapped(companyId, signal());
      const addListener = vi.spyOn(AbortSignal.prototype, "addEventListener");
      let operationSignal: AbortSignal | undefined;
      let handler: (typeof addListener.mock.calls)[number] | undefined;
      wrapped.mockImplementationOnce(async (_companyId, readSignal) => {
        operationSignal = readSignal;
        const registrations = addListener.mock.calls.filter(
          ([type], index) =>
            type === "abort" && addListener.mock.contexts[index] === readSignal,
        );
        // The outer handler is installed first. The read installs its
        // plaintext handler immediately before looking up the key.
        expect(registrations.length).toBeGreaterThanOrEqual(2);
        handler = cleanup === "read" ? registrations.at(-1) : registrations[0];
        return key;
      });
      let cleaned = false;
      const remove = AbortSignal.prototype.removeEventListener;
      const removeSpy = vi.spyOn(AbortSignal.prototype, "removeEventListener");
      removeSpy.mockImplementation(function (this: AbortSignal, ...args) {
        Reflect.apply(remove, this, args);
        if (this === operationSignal && args[1] === handler?.[1]) {
          cleaned = true;
          expect(withheld).toEqual(plaintext);
          if (code === "denied") wallClock.mockReturnValue(expiresAt);
          else if (code === "timeout") monotonicClock.mockReturnValue(10_000);
          else caller.abort();
        }
      });

      const fixedMessages = {
        denied: "Agent journal access was denied.",
        timeout: "The agent journal operation timed out.",
        cancelled: "The agent journal operation was cancelled.",
      };
      await expect(
        journal.read(session, references, caller.signal),
      ).rejects.toMatchObject({ code, message: fixedMessages[code] });
      expect(withheld).toEqual(Buffer.alloc(plaintext.length));
      expect(cleaned).toBe(true);

      removeSpy.mockRestore();
      addListener.mockRestore();
      monotonicClock.mockReturnValue(0);
      wallClock.mockReturnValue(expiresAt - 1);
      const [opened] = await journal.read(session, references, signal());
      expect(opened.plaintext).toEqual(plaintext);
      opened.plaintext.fill(0);
    },
  );

  it("rejects incomplete or substituted history", async () => {
    const { journal, state } = await fixture();
    const first = await journal.prepare(session, input, plaintext, signal());
    const second = await journal.prepare(
      session,
      { sequence: 2, purpose: "checkpoint" },
      plaintext,
      signal(),
    );
    await journal.append(session, first, signal());
    await journal.append(session, second, signal());
    const refs = [first, second].map(reference);
    const mutations = [
      ([first]: Row[]) => [first],
      ([first]: Row[]) => [first, first],
      ([first, second]: Row[]) => [
        { ...first, envelope: second.envelope },
        second,
      ],
      ([first, second]: Row[]) => [{ ...first, company_id: otherId }, second],
      ([first, second]: Row[]) => [{ ...first, extra: "unexpected" }, second],
    ];
    for (const mutation of mutations) {
      state.transformPage = mutation;
      const reading = journal.read(session, refs, signal());
      await expect(reading).rejects.toMatchObject({
        code: "unavailable",
      });
    }
  });

  it.each([
    ["plain ID", '"id":', `"id":"${otherId}","id":`],
    ["escaped ID", '"id":', `"i\\u0064":"${otherId}","id":`],
    ["flag", '"is_anonymous":', '"is_anonymous":true,"is_anonymous":'],
  ])("rejects a duplicate Auth %s", async (_name, member, duplicate) => {
    const { journal, state, wrapped } = await fixture();
    state.transformAuthJson = (json) => json.replace(member, duplicate);

    await expect(
      journal.prepare(session, input, plaintext, signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(state.authReads).toBe(1);
    expect(state.rpcRequests).toBe(0);
    expect(wrapped).not.toHaveBeenCalled();
  });

  it("rejects an Auth reply with an unadvertised trailer", async () => {
    const { journal, state, wrapped } = await fixture();
    state.authTrailer = true;

    await expect(
      journal.prepare(session, input, plaintext, signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(state.authReads).toBe(1);
    expect(state.rpcRequests).toBe(0);
    expect(wrapped).not.toHaveBeenCalled();
  });

  it("accepts valid Auth metadata with non-integer numbers", async () => {
    const { journal, state } = await fixture();
    state.transformAuthJson = (json) =>
      `${json.slice(0, -1)},"user_metadata":{"fraction":0.5,"exponent":1e-7,"large":9007199254740993}}`;

    await expect(
      journal.prepare(session, input, plaintext, signal()),
    ).resolves.toMatchObject(input);
  });

  it("checks the bearer and exact grant before key access", async () => {
    const { journal, state, wrapped } = await fixture();
    const event = { sequence: 1, purpose: "input" } as const;
    const otherCompany = {
      ...session,
      run: { ...session.run, companyId: otherId },
    };
    const stale = {
      ...session,
      run: {
        ...session.run,
        membershipUpdatedAt: "2026-12-01T00:00:00.000000Z",
      },
    };
    for (const input of [otherCompany, stale]) {
      const preparing = journal.prepare(input, event, plaintext, signal());
      await expect(preparing).rejects.toMatchObject({
        code: "denied",
      });
    }
    const forged = {
      ...session,
      accessToken: token({ ...claims, exp: 4_000_000_001 }),
    };
    const forgery = journal.prepare(forged, event, plaintext, signal());
    await expect(forgery).rejects.toMatchObject({
      code: "denied",
    });
    state.authDenied = true;
    const denied = journal.prepare(session, event, plaintext, signal());
    await expect(denied).rejects.toMatchObject({
      code: "denied",
    });
    expect(wrapped).not.toHaveBeenCalled();
    expect(state.appends).toBe(0);
  });

  it("authenticates the sequence and company key", async () => {
    const { journal, state, wrapped, companyKeys } = await fixture();
    const event = await journal.prepare(session, input, plaintext, signal());
    const changed = { ...event, sequence: 2 };
    const changedSequence = journal.append(session, changed, signal());
    await expect(changedSequence).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(state.appends).toBe(0);

    await journal.append(session, event, signal());
    const wrongKey = companyKeys.wrapCompanyKey(companyId, Buffer.alloc(32, 3));
    wrapped.mockResolvedValue(wrongKey);
    const reading = journal.read(session, [reference(event)], signal());
    await expect(reading).rejects.toMatchObject({
      code: "unavailable",
      message: "The agent journal operation could not be verified.",
    });
  });

  it("denies revocation before returning plaintext", async () => {
    const { journal, state, wrapped } = await fixture();
    const event = await journal.prepare(session, input, plaintext, signal());
    await journal.append(session, event, signal());
    const key = await wrapped(companyId, signal());
    wrapped.mockImplementation(async () => {
      state.revoked = true;
      return key;
    });
    const reading = journal.read(session, [reference(event)], signal());
    await expect(reading).rejects.toMatchObject({
      code: "denied",
    });
  });

  it("bounds a stalled key lookup and handles cancellation", async () => {
    const { journal, state, wrapped } = await fixture(500);
    const event = { sequence: 1, purpose: "checkpoint" } as const;
    const controller = new AbortController();
    controller.abort(new Error("Synthetic private reason"));
    const cancelled = journal.prepare(
      session,
      event,
      plaintext,
      controller.signal,
    );
    await expect(cancelled).rejects.toMatchObject({
      code: "cancelled",
      message: "The agent journal operation was cancelled.",
    });
    expect(state.authReads).toBe(0);

    wrapped.mockImplementation(() => new Promise(() => {}));
    const timedOut = journal.prepare(session, event, plaintext, signal());
    await expect(timedOut).rejects.toMatchObject({
      code: "timeout",
    });
    expect(wrapped).toHaveBeenCalledOnce();
    expect(wrapped.mock.calls[0]?.[1].aborted).toBe(true);
    expect(state.appends).toBe(0);
  });
});

describe("agent journal recovery", () => {
  async function appendHistory(
    journal: NonNullable<ReturnType<typeof createAgentJournal>>,
    count: number,
  ) {
    for (let sequence = 1; sequence <= count; sequence++) {
      const purpose = sequence === 1 ? "input" : "checkpoint";
      const event = await journal.prepare(
        session,
        { sequence, purpose },
        plaintext,
        signal(),
      );
      await journal.append(session, event, signal());
    }
  }

  it("verifies empty terminal history without loading a key", async () => {
    const { options, state, wrapped } = await fixture();
    state.terminal = true;

    await expect(
      createAgentJournal(options)!.recover(session, signal()),
    ).resolves.toEqual({
      committedLastSequence: 0,
      runStatus: "succeeded",
      references: [],
    });
    expect(state.manifestReads).toBe(2);
    expect(state.historyReads).toBe(0);
    expect(wrapped).not.toHaveBeenCalled();
  });

  it("recovers all references after losing an append response", async () => {
    const { journal, options, state, rows } = await fixture();
    await appendHistory(journal, 4);
    const checkpoint = await journal.prepare(
      session,
      { sequence: 5, purpose: "checkpoint" },
      plaintext,
      signal(),
    );
    state.dropAppend = true;
    await expect(
      journal.append(session, checkpoint, signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
    state.terminal = true;
    state.historyReads = 0;

    const fresh = createAgentJournal(options)!;
    const recovered = await fresh.recover(session, signal());
    expect(recovered).toEqual({
      committedLastSequence: 5,
      runStatus: "succeeded",
      references: rows.map(({ sequence, payload_id, purpose }) => ({
        sequence,
        payloadId: payload_id,
        purpose,
      })),
    });
    expect(state.manifestReads).toBe(3);
    expect(state.historyReads).toBe(2);
    const [loaded] = await fresh.read(
      session,
      recovered.references.slice(-1),
      signal(),
    );
    expect(loaded.plaintext).toEqual(plaintext);
    loaded.plaintext.fill(0);
  });

  it("stops reading a page that exceeds the remaining ciphertext allowance", async () => {
    const { journal, options, state, rows, wrapped } = await fixture();
    const bytes = Buffer.alloc(maxPlaintextBytes);
    for (let sequence = 1; sequence <= 7; sequence++) {
      const event = await journal.prepare(
        session,
        { sequence, purpose: "checkpoint" },
        bytes,
        signal(),
      );
      rows.push({
        company_id: companyId,
        run_id: runId,
        actor_id: actorId,
        sequence,
        purpose: event.purpose,
        payload_id: event.payloadId,
        envelope: event.envelope,
        created_at: createdAt,
      });
    }
    wrapped.mockClear();
    const decode = vi.spyOn(rpcJson, "decodeIntegerRpcJson");

    await expect(
      createAgentJournal(options)!.recover(session, signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(state.historyReads).toBe(2);
    expect(state.manifestReads).toBe(2);
    // Only the two manifests and the first history page reach the decoder.
    expect(decode).toHaveBeenCalledTimes(3);
    expect(wrapped).toHaveBeenCalledOnce();
  }, 15_000);

  it("rejects history JSON that exceeds the envelope allowance", async () => {
    const { journal, options, state, wrapped } = await fixture();
    await appendHistory(journal, 1);
    state.historyReads = 0;
    wrapped.mockClear();
    state.transformHistoryJson = (json) => " ".repeat(1024) + json;

    await expect(
      createAgentJournal(options)!.recover(session, signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(state.historyReads).toBe(1);
    expect(wrapped).not.toHaveBeenCalled();
  });

  it("rejects incomplete and substituted descriptors", async () => {
    const { journal, options, state } = await fixture();
    await appendHistory(journal, 5);
    state.historyReads = 0;
    const fresh = createAgentJournal(options)!;
    const mutations = [
      () => [],
      (page: ManifestPage) => [{ ...page, company_id: otherId }],
      (page: ManifestPage) => [{ ...page, run_id: otherId }],
      (page: ManifestPage) => [{ ...page, through_sequence: 4 }],
      (page: ManifestPage) => [{ ...page, next_after_sequence: null }],
      (page: ManifestPage) => [{ ...page, entries: page.entries.slice(1) }],
      (page: ManifestPage) => [{ ...page, entries: page.entries.reverse() }],
      (page: ManifestPage) => [
        { ...page, committed_last_sequence: 257, through_sequence: 257 },
      ],
    ];
    for (const mutate of mutations) {
      state.transformManifest = mutate;
      await expect(fresh.recover(session, signal())).rejects.toMatchObject({
        code: "unavailable",
      });
    }
    expect(state.historyReads).toBe(0);

    let firstPage: ManifestPage | undefined;
    state.transformManifest = (page) => {
      firstPage ??= page;
      return [firstPage];
    };
    await expect(fresh.recover(session, signal())).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(state.historyReads).toBe(1);

    state.transformManifest = (page) => {
      return [
        {
          ...page,
          entries: page.entries.map((entry) =>
            entry.sequence === 5
              ? { ...entry, payload_id: firstPage!.entries[0].payload_id }
              : entry,
          ),
        },
      ];
    };
    state.historyReads = 0;
    await expect(fresh.recover(session, signal())).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(state.historyReads).toBe(1);
  });

  it("rejects a self-consistent but truncated prefix", async () => {
    const { journal, options, state } = await fixture();
    await appendHistory(journal, 2);
    state.historyReads = 0;
    state.transformManifest = (page) =>
      state.manifestReads === 1
        ? [
            {
              ...page,
              committed_last_sequence: 1,
              through_sequence: 1,
              entries: page.entries.slice(0, 1),
            },
          ]
        : [page];

    await expect(
      createAgentJournal(options)!.recover(session, signal()),
    ).rejects.toMatchObject({ code: "unavailable" });
    expect(state.historyReads).toBe(1);
    expect(state.manifestReads).toBe(2);
  });

  it.each([1, 5])(
    "rejects an append during recovery of %i events",
    async (count) => {
      const { journal, options, state, rows } = await fixture();
      await appendHistory(journal, count);
      const next = await journal.prepare(
        session,
        { sequence: count + 1, purpose: "checkpoint" },
        plaintext,
        signal(),
      );
      state.transformPage = (page) => {
        rows.push({
          ...rows[0],
          sequence: next.sequence,
          payload_id: next.payloadId,
          purpose: next.purpose,
          envelope: next.envelope,
        });
        return page;
      };
      const fresh = createAgentJournal(options)!;

      await expect(fresh.recover(session, signal())).rejects.toMatchObject({
        code: "unavailable",
      });
      expect(state.manifestReads).toBe(2);
      state.transformPage = (page) => page;
      await expect(fresh.recover(session, signal())).resolves.toMatchObject({
        committedLastSequence: count + 1,
      });
    },
  );

  it("rejects missing rows, swapped seals and wrong keys", async () => {
    const { journal, options, state, companyKeys, wrapped } = await fixture();
    await appendHistory(journal, 2);
    const fresh = createAgentJournal(options)!;
    const mutations = [
      (rows: Row[]) => rows.slice(1),
      ([first, second]: Row[]) => [
        { ...first, envelope: second.envelope },
        second,
      ],
    ];
    for (const mutate of mutations) {
      state.transformPage = mutate;
      await expect(fresh.recover(session, signal())).rejects.toMatchObject({
        code: "unavailable",
      });
    }
    state.transformPage = (rows) => rows;
    wrapped.mockResolvedValue(
      companyKeys.wrapCompanyKey(companyId, Buffer.alloc(32, 3)),
    );
    await expect(fresh.recover(session, signal())).rejects.toMatchObject({
      code: "unavailable",
    });
  });

  it.each([
    '"through_sequence":1,"through_sequence":0',
    '"through_sequence":0.0',
  ])("rejects ambiguous manifest JSON (%s)", async (replacement) => {
    const { journal, state, wrapped } = await fixture();
    state.transformManifestJson = (json) =>
      json.replace('"through_sequence":0', replacement);

    await expect(journal.recover(session, signal())).rejects.toMatchObject({
      code: "unavailable",
    });
    expect(state.manifestReads).toBe(1);
    expect(wrapped).not.toHaveBeenCalled();
  });

  it("rechecks live authority after authenticating the history", async () => {
    const { journal, options, state, wrapped } = await fixture();
    await appendHistory(journal, 1);
    const key = await wrapped(companyId, signal());
    wrapped.mockImplementation(async () => {
      state.revoked = true;
      return key;
    });

    await expect(
      createAgentJournal(options)!.recover(session, signal()),
    ).rejects.toMatchObject({ code: "denied" });
    expect(state.manifestReads).toBe(2);
  });

  it.each(["timeout", "denied"] as const)(
    "withholds the result when final manifest validation causes %s",
    async (code) => {
      const { journal, state } = await fixture();
      const monotonic = vi.spyOn(performance, "now").mockReturnValue(0);
      const wall = vi.spyOn(Date, "now").mockReturnValue(Date.now());
      const parse = manifestPageSchema.parse.bind(manifestPageSchema);
      vi.spyOn(manifestPageSchema, "parse").mockImplementation((...args) => {
        const page = parse(...args);
        if (state.manifestReads === 2) {
          if (code === "timeout") monotonic.mockReturnValue(10_001);
          else wall.mockReturnValue(4_000_000_000_000);
        }
        return page;
      });

      await expect(journal.recover(session, signal())).rejects.toMatchObject({
        code,
      });
      expect(state.manifestReads).toBe(2);
    },
  );

  it("bounds recovery when key resolution stalls or is cancelled", async () => {
    const { journal, options, state, wrapped } = await fixture();
    await appendHistory(journal, 1);
    const fresh = createAgentJournal({ ...options, timeoutMs: 500 })!;
    wrapped.mockClear();
    wrapped.mockImplementation(() => new Promise(() => {}));

    await expect(fresh.recover(session, signal())).rejects.toMatchObject({
      code: "timeout",
    });
    expect(wrapped.mock.calls[0]?.[1].aborted).toBe(true);
    expect(state.manifestReads).toBe(1);

    const controller = new AbortController();
    wrapped.mockImplementation(() => {
      controller.abort();
      return new Promise(() => {});
    });
    await expect(
      fresh.recover(session, controller.signal),
    ).rejects.toMatchObject({ code: "cancelled" });
    expect(state.manifestReads).toBe(2);
  });
});
