// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import type { GuestCredentialScope } from "../guest-credentials.ts";
import { readIsolatedNoticeReview } from "../guest-verification/isolated-notice-review.ts";
import {
  readIsolatedJournal,
  readStandardSignatureHistory,
} from "../guest-verification/isolated-standard-signature-history.ts";
import { verifyRecipientJournalProgress } from "../recipient-journal-progress.ts";
import {
  fixtureSession,
  fixtureStatement,
  guestCommitExecutor,
  guestCommitLogin,
  registerFixtureSerialCommand,
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";

type Scope = Extract<GuestCredentialScope, { attemptId: null }>;
type Intent = { scope: Scope; operationId: string };
type Progress = Extract<
  ReturnType<typeof verifyRecipientJournalProgress>,
  { success: true }
>;

export async function readSerialProgress(db: FixtureSession, scope: Scope) {
  const { companyId, envelopeId, reviewRevisionId } = scope;
  const { review, storedReview } = await readIsolatedNoticeReview(
    db,
    companyId,
    envelopeId,
    reviewRevisionId,
  );
  const { anchor, entries } = await readIsolatedJournal(db, scope);
  const history = await readStandardSignatureHistory(db, scope, anchor.count);
  return verifyRecipientJournalProgress(
    review,
    storedReview,
    anchor,
    entries,
    history,
  );
}

export type SerialEffect =
  | { command: "claim"; operationId: string; fence: number }
  | { command: "issuance" | "dispatch"; operationId: string }
  | { command: "code"; operationId: string; fence: null }
  | {
      command: "open-notice" | "session-logout";
      flowId: string;
      sessionId: string;
      origin: string;
      proofKeyGeneration: number;
      credentialKeyVersion: number;
      servicePrincipalId: string;
      purpose: "sign" | "view";
      authorityExpiresAt: number;
    };

const commandTypes = new Map<string, string[]>();
const supportedTypes = new Set([
  "bigint",
  "boolean",
  "bytea",
  "integer",
  "jsonb",
  "smallint",
  "text",
  "timestamp with time zone",
  "uuid",
]);

// The fixture generates these call arguments with values(). The verifier
// computes the fingerprint using the same PostgreSQL types as the entry point.
function fixtureCommand(statement: string) {
  const call =
    /(?:opencharter_private|signing_guest_commit_fixture)\.(\w+)\(/.exec(
      statement,
    );
  requireFixture(call);
  const name = call[1];
  const args: string[] = [];
  let start = call.index + call[0].length;
  let depth = 0;
  let quoted = false;
  for (let cursor = start; cursor < statement.length; cursor++) {
    const character = statement[cursor];
    if (character === "'") quoted = !quoted;
    if (quoted) continue;
    if (depth === 0 && (character === "," || character === ")")) {
      args.push(statement.slice(start, cursor).trim());
      if (character === ")") return { name, args };
      start = cursor + 1;
    } else if (character === "(") depth++;
    else if (character === ")") depth--;
  }
  throw new Error("Isolated serial command arguments unavailable.");
}

async function commandFingerprint(
  db: FixtureSession,
  reader: FixtureSession,
  statement: string,
  parameters?: readonly string[],
) {
  const { name, args } = fixtureCommand(statement);
  let types = commandTypes.get(name);
  if (!types) {
    types = await reader.row<string[]>(`
      select to_jsonb(string_to_array(oidvectortypes(p.proargtypes), ', '))
      from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
      where n.nspname = 'opencharter_private' and p.proname = ${values(name)};
    `);
    requireFixture(types.every((type) => supportedTypes.has(type)));
    commandTypes.set(name, types);
  }
  requireFixture(args.length <= types.length);
  const verdictSql = "current_setting('oc_fixture.release_verdict')::jsonb";
  const typedArgs = types.map((type, index) => {
    if (args[index] === verdictSql) return "$1::jsonb";
    const parameter = parameters?.[index];
    const expression =
      parameter === undefined ? (args[index] ?? "null") : values(parameter);
    const cast = `(${expression})::${type}`;
    return type === "timestamp with time zone"
      ? `extract(epoch from ${cast})`
      : cast;
  });
  const digestQuery = `select to_jsonb(encode(sha256(convert_to(
    jsonb_build_array(${typedArgs.join(", ")})::text, 'UTF8')), 'hex'))`;
  if (args.includes(verdictSql)) {
    // T241 and T249 keep their synthetic effect inputs on the caller to
    // bound the SQL fixture frame. The verifier fingerprints that input.
    const verdict = await db.row<object>(`select ${verdictSql};`);
    const result = await reader.bound(digestQuery, [JSON.stringify(verdict)]);
    requireFixture(result.state === "00000");
    return { name, digest: JSON.parse(result.body) as string };
  }
  const digest = await reader.row<string>(digestQuery + ";");
  return { name, digest };
}

async function publishProgress(
  db: FixtureSession,
  reader: FixtureSession,
  intent: Intent,
  effect: SerialEffect,
  statement: string,
  progress: Progress,
  parameters?: readonly string[],
) {
  const { companyId, assignmentId } = intent.scope;
  const transaction = await db.row<{
    xid: string;
    backendPid: number;
    loginRole: string;
    executionRole: string;
  }>(`
    select jsonb_build_object('xid', pg_current_xact_id()::text,
      'backendPid', pg_backend_pid(), 'loginRole', session_user, 'executionRole',
      ${db.splitCommitRoles ? values(guestCommitExecutor) : "current_user"});
  `);
  const projection = {
    stage: progress.stage.stage,
    review: progress.review,
    journal: progress.checkpoint,
    signatures: progress.signatures,
  };
  const statementDigest = createHash("sha256")
    .update(
      fixtureStatement(statement, db.splitCommitRoles).replace(
        /^[\s;]+|[\s;]+$/g,
        "",
      ),
    )
    .digest("hex");
  // Both synthetic projections call the production eligibility function
  // with the intent selected by the committed code flow.
  const fixtureRead = /signing_verify_fixture\.(?:live|expected_active)\(/;
  const call = fixtureRead.test(statement)
    ? `select opencharter_private.lock_initial_signing_invitation_eligibility(
        ${values(companyId, intent.operationId)});`
    : statement;
  const { name, digest } = await commandFingerprint(
    db,
    reader,
    call,
    parameters,
  );
  const proofEffect =
    "origin" in effect
      ? {
          ...effect,
          originDigest: createHash("sha256")
            .update(effect.origin)
            .digest("hex"),
          origin: undefined,
        }
      : effect;
  await reader.tag(
    `insert into opencharter_private.signing_serial_progress_proofs
      (company_id, backend_pid, transaction_id, login_role, execution_role,
       intent_operation_id, assignment_id, effect, statement_digest, command_name, arguments_digest, projection_digest)
    values (${values(companyId, transaction.backendPid, transaction.xid)}::xid8,
      ${values(transaction.loginRole, transaction.executionRole, intent.operationId, assignmentId, proofEffect)}::jsonb,
      decode(${values(statementDigest)}, 'hex'), ${values(name)}, decode(${values(digest)}, 'hex'),
      sha256(convert_to((${values(projection)}::jsonb)::text, 'UTF8')));`,
    "INSERT 0 1",
  );
}

/** Independently verify T231 after the accepting transaction acquires its lock. */
export async function bindSerialProgress(
  db: FixtureSession,
  intent: Intent,
  statement: string,
  effect: SerialEffect,
  reader = db,
) {
  const { companyId } = intent.scope;
  if (db.splitCommitRoles) {
    requireFixture(
      await db.row<boolean>(`select to_jsonb(signing_guest_commit_fixture.lock_serial_company(
        ${values(companyId)}));`),
    );
  } else {
    await db.tag(
      `select id from public.companies where id = ${values(companyId)} for update;`,
      companyId,
    );
  }

  const progress = await readSerialProgress(reader, intent.scope);
  requireFixture(progress.success);
  await publishProgress(db, reader, intent, effect, statement, progress);
  return progress;
}

export function bindSerialInvitation(
  db: FixtureSession,
  intent: Intent,
  statement: string,
  effect: SerialEffect = {
    command: "code",
    operationId: intent.operationId,
    fence: null,
  },
  reader = db,
) {
  return bindSerialProgress(db, intent, statement, effect, reader);
}

async function assertBoundSelection(
  db: FixtureSession,
  reader: FixtureSession,
  intent: Intent,
  effect: Extract<SerialEffect, { sessionId: string }>,
  progress: Progress,
) {
  // Both selections are valid here. Only the preview matches the first
  // independently verified request, even though the wire SQL is identical.
  const statement = `select to_jsonb(opencharter_private.lock_disclosed_signing_guest_command(
    $1::uuid, $2::text, $3::bigint, $4::uuid, $5::bigint, $6::uuid, $7::text,
    $8::uuid, $9::bigint, $10::bigint, $11::jsonb) #>> '{selection,command}')`;
  const common = [
    intent.scope.companyId,
    effect.origin,
    String(effect.proofKeyGeneration),
    effect.flowId,
    String(effect.credentialKeyVersion),
    effect.servicePrincipalId,
    effect.purpose,
    effect.sessionId,
    String(effect.authorityExpiresAt),
    String(Date.now() + 5_000),
  ];
  const preview = [
    ...common,
    JSON.stringify({ command: "preview", ordinal: 1 }),
  ];
  const consent = [
    ...common,
    JSON.stringify({ command: "consent", version: 1, accepted: true }),
  ];
  await publishProgress(
    db,
    reader,
    intent,
    effect,
    statement,
    progress,
    preview,
  );
  await db.tag("savepoint crossed_selection;", "SAVEPOINT");
  const crossed = await db.bound(statement, consent);
  requireFixture(crossed.state === "42501" && crossed.body === "");
  await db.tag("rollback to crossed_selection;", "ROLLBACK");
  await db.tag("release crossed_selection;", "RELEASE");

  const matched = await db.bound(statement, preview);
  requireFixture(matched.state === "00000" && matched.body === '"preview"');
  await publishProgress(
    db,
    reader,
    intent,
    effect,
    statement,
    progress,
    consent,
  );
  const separatelyVerified = await db.bound(statement, consent);
  requireFixture(
    separatelyVerified.state === "00000" &&
      separatelyVerified.body === '"consent"',
  );
}

export function registerSerialSession(
  container: string,
  intent: Intent,
  effect: Extract<SerialEffect, { sessionId: string }>,
) {
  let checkedBoundSelection = false;
  registerFixtureSerialCommand(
    intent.scope.companyId,
    effect.sessionId,
    async (db, statement) => {
      const reader = fixtureSession(container, "serial_session_verifier");
      try {
        const progress = await readSerialProgress(reader, intent.scope);
        requireFixture(progress.success);
        if (
          !checkedBoundSelection &&
          process.argv[3] === "--notice" &&
          statement.includes(".prepare_signing_electronic_consent(")
        ) {
          requireFixture(Buffer.byteLength(effect.origin) === 251);
          await assertBoundSelection(db, reader, intent, effect, progress);
          checkedBoundSelection = true;
        }
        await publishProgress(db, reader, intent, effect, statement, progress);
      } finally {
        await reader.close();
      }
    },
  );
}

export async function assertInvalidSerialProgress(
  db: FixtureSession,
  intent: Intent,
  signed: Intent,
) {
  const { companyId, envelopeId, reviewRevisionId, assignmentId } =
    intent.scope;
  const eligibility = `select to_jsonb(a.assignment_id) from opencharter_private.lock_initial_signing_invitation_eligibility(
    ${values(companyId, intent.operationId)}) as a;`;
  await db.denied(eligibility);
  await db.tag("begin;", "BEGIN");
  try {
    const progress = await readSerialProgress(db, intent.scope);
    requireFixture(progress.success && progress.signatures.length === 1);
    const effect = {
      command: "code",
      operationId: intent.operationId,
      fence: null,
    } as const;
    const tx = await db.row<object>(`
      select jsonb_build_object('xid', pg_current_xact_id()::text,
        'backendPid', pg_backend_pid(), 'loginRole', session_user, 'executionRole', current_user);
    `);
    await db.row(`select to_jsonb(set_config('opencharter.signing_invitation_progress',
      ${values({
        operationId: intent.operationId,
        assignmentId,
        stage: progress.stage.stage,
        transaction: tx,
        review: progress.review,
        journal: progress.checkpoint,
        signatures: progress.signatures,
      })}::text, true) is not null);`);
    await db.tag("savepoint caller_progress;", "SAVEPOINT");
    await db.denied(eligibility);
    await db.tag("rollback to caller_progress;", "ROLLBACK");

    await publishProgress(
      db,
      db,
      intent,
      { ...effect, command: "claim", fence: 1 },
      eligibility,
      progress,
    );
    await db.tag("savepoint crossed_effect;", "SAVEPOINT");
    await db.denied(eligibility);
    await db.tag("rollback to crossed_effect;", "ROLLBACK");

    const [pair] = progress.signatures;
    await publishProgress(db, db, intent, effect, eligibility, {
      ...progress,
      signatures: [
        {
          ...pair,
          consent: { ...pair.consent, receiptId: pair.signature.receiptId },
        },
      ],
    });
    await db.tag("savepoint crossed_receipt;", "SAVEPOINT");
    await db.denied(eligibility);
    await db.tag("rollback to crossed_receipt;", "ROLLBACK");

    await publishProgress(db, db, intent, effect, eligibility, {
      ...progress,
      checkpoint: {
        ...progress.checkpoint,
        count: progress.checkpoint.count - 1,
      },
    });
    await db.tag("savepoint stale_checkpoint;", "SAVEPOINT");
    await db.denied(eligibility);
    await db.tag("rollback to stale_checkpoint;", "ROLLBACK");

    const signedEligibility = `select * from opencharter_private.lock_initial_signing_invitation_eligibility(
      ${values(signed.scope.companyId, signed.operationId)});`;
    await publishProgress(
      db,
      db,
      signed,
      { ...effect, operationId: signed.operationId },
      signedEligibility,
      progress,
    );
    await db.tag("savepoint signed_assignment;", "SAVEPOINT");
    await db.denied(signedEligibility);
    await db.tag("rollback to signed_assignment;", "ROLLBACK");

    await publishProgress(db, db, intent, effect, eligibility, progress);
    requireFixture((await db.row<string>(eligibility)) === assignmentId);
    await db.tag("savepoint reused_proof;", "SAVEPOINT");
    await db.denied(eligibility);
    await db.tag("rollback to reused_proof;", "ROLLBACK");
  } finally {
    await db.tag("rollback;", "ROLLBACK");
  }

  await db.tag("begin;", "BEGIN");
  try {
    const progress = await readSerialProgress(db, intent.scope);
    requireFixture(progress.success);
    const effect = {
      command: "code",
      operationId: intent.operationId,
      fence: null,
    } as const;
    await publishProgress(db, db, intent, effect, eligibility, progress);
    await db.tag("savepoint isolated_event;", "SAVEPOINT");
    await db.row(`
      select to_jsonb(j.event_count) from opencharter_private.append_signing_event(
        ${values(companyId, envelopeId, reviewRevisionId, "signed", "recipient", assignmentId)},
        decode(${values(progress.review.reviewCommitment)}, 'hex'), gen_random_uuid()
      ) as j;
    `);
    requireFixture(!(await readSerialProgress(db, intent.scope)).success);
    await db.denied(eligibility);
    await db.tag("rollback to isolated_event;", "ROLLBACK");
    await db.tag(
      `
      update opencharter_private.signing_envelopes set state = 'revoked'
      where (company_id, id) = (${values(companyId, envelopeId)});
    `,
      "UPDATE 1",
    );
    await db.denied(eligibility);
  } finally {
    await db.tag("rollback;", "ROLLBACK");
  }
}

export async function raceLaterSerialClaim(
  container: string,
  observer: FixtureSession,
  intent: Intent,
  commandId: string,
  statement: string,
  resolveSignature: () => Promise<void>,
  commit: boolean,
) {
  const contender = fixtureSession(container, "serial_invitation_waiter", true);
  requireFixture(
    await contender.row<boolean>(`select to_jsonb(session_user = ${values(guestCommitLogin)}
      and current_user = session_user);`),
  );
  await contender.denied(
    "insert into opencharter_private.signing_serial_progress_proofs default values;",
    "42501",
  );
  await contender.tag("begin;", "BEGIN");
  const claim = (async () => {
    const progress = await bindSerialInvitation(
      contender,
      intent,
      statement,
      { command: "claim", operationId: commandId, fence: 1 },
      observer,
    );
    requireFixture(
      progress.stage.stage === "individual-signing" &&
        progress.stage.eligibleAssignmentIds.includes(
          intent.scope.assignmentId,
        ) === commit,
    );
    if (commit) await contender.tag(statement, "");
    else await contender.denied(statement);
  })();
  // The outcome is checked below, including if the contender fails early.
  void claim.catch(() => {});
  try {
    let waiting = false;
    for (let attempt = 0; attempt < 50 && !waiting; attempt++) {
      waiting = await observer.row<boolean>(`
        select to_jsonb(exists (select from pg_stat_activity
          where application_name = 'serial_invitation_waiter'
            and cardinality(pg_blocking_pids(pid)) > 0));
      `);
      if (!waiting) await pause(10);
    }
    requireFixture(waiting);
  } finally {
    try {
      await resolveSignature();
      await claim;
    } finally {
      try {
        await contender.tag("rollback;", "ROLLBACK");
      } finally {
        await contender.close();
      }
    }
  }
}
