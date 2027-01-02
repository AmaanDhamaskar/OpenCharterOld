// SPDX-License-Identifier: AGPL-3.0-or-later

import { rejects, throws } from "node:assert/strict";
import { Buffer } from "node:buffer";
import crypto, { randomBytes, randomUUID } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { runIsolatedContinuation } from "./isolated-continuation.ts";
import {
  makePendingCommand,
  readPendingBody,
} from "../guest-browser/pending-command.ts";
import {
  loadGuestCredentials,
  type GuestCredentialScope,
} from "../guest-credentials.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  installDirectorJourneyScope,
  readCommittedDirectorJourney,
  seedIsolatedDirectorJourney,
  type CommittedDirectorJourney,
} from "../guest-verification/isolated-director-journey.ts";
import { runIsolatedVerification } from "../guest-verification/isolated-exchange.ts";
import { seedIsolatedNoticeReview } from "../guest-verification/isolated-notice-review.ts";
import { respondToGuestStart } from "../guest-start/response.ts";
import { loadGuestStartWorker } from "../guest-start/worker.ts";
import { standardDrawingFixture } from "../pdf/standard-signing-mark-drawing.fixture.ts";
import { createStandardSigningMarkDrawingJob } from "../pdf/standard-signing-mark-drawing.ts";
import { isolatedAdapter, type Observation } from "./isolated-adapter.ts";
import {
  codeEntryReply,
  pendingStart,
  redeemHandoff,
  type RedeemHandoff,
} from "./contracts.ts";
import {
  assertInvalidSerialProgress,
  bindSerialInvitation,
  raceLaterSerialClaim,
  readSerialProgress,
  registerSerialSession,
} from "./isolated-serial-progression.ts";
import { fixtureSession, requireFixture, values } from "./isolated-session.ts";
import {
  checkPartialStandardFreeze,
  checkStandardFreeze,
  checkStandardFreezeTermCutoff,
} from "./isolated-standard-freeze.ts";
import { checkStandardCompletion } from "./isolated-standard-completion.ts";
import { checkStandardSealApproval } from "./isolated-standard-seal.ts";
import { respondToGuestRedemption } from "./response.ts";
import { loadGuestRedemptionWorker } from "./worker.ts";

const origin = process.argv.includes("--notice")
  ? `https://${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(46)}.test`
  : "https://signing.example.test";
const proofKeyGeneration = 7;
const invitationKeyVersion = 1;
let startKey: Buffer;
let landingKey: Buffer;
let invitationKey: Buffer;
let servicePrincipalId: string;
let workerInstanceId: string;

type Scope = Extract<GuestCredentialScope, { attemptId: null }>;
type Family = "signer" | "viewer";
type Intent = {
  scope: Scope;
  mode: "standard" | "sealed";
  routing: "serial" | "parallel";
  operationId: string;
  reviewExpiresAt: number;
};
type Invitation = Awaited<ReturnType<typeof deliverInvitation>>;
type DirectorCase = Awaited<ReturnType<typeof seedIsolatedDirectorJourney>>;
type PreparedInvitation = Awaited<ReturnType<typeof prepareInvitation>>;
type Tab = Awaited<ReturnType<typeof openTab>>;

function configure<T>(load: () => T): T {
  const keys = {
    APP_SIGNING_GUEST_KEY: invitationKey,
    APP_SIGNING_GUEST_PROOF_KEY: startKey,
    APP_SIGNING_GUEST_LANDING_KEY: landingKey,
  };
  const previous = Object.keys(keys).map(
    (name) => [name, process.env[name]] as const,
  );
  try {
    for (const [name, key] of Object.entries(keys)) {
      process.env[name] = key.toString("base64");
    }
    return load();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  }
}

let container: string;
let observer: ReturnType<typeof fixtureSession>;
let credentials: ReturnType<typeof loadGuestCredentials>;
let phase = "fixture setup";
let exchangeActive = false;

async function eligible(
  family: Family,
  scenario?: string,
  suite = "verify",
  companyId?: string,
) {
  const company = values(
    scenario
      ? `Fictional ${suite} worker ${scenario}`
      : "Fictional redeem worker " + family,
  );
  const tenant = companyId
    ? `i.company_id = ${values(companyId)}`
    : `c.name = ${company}`;
  return observer.row<Intent[]>(`
    select jsonb_agg(jsonb_build_object('scope', jsonb_build_object(
      'companyId', i.company_id, 'envelopeId', i.envelope_id, 'reviewRevisionId', i.review_revision_id,
      'assignmentId', i.assignment_id, 'purpose', i.credential_purpose, 'attemptId', null),
      'mode', i.mode, 'routing', a.routing, 'operationId', i.operation_id,
      'reviewExpiresAt', floor(extract(epoch from t.expires_at) * 1000)::bigint)
      order by a.serial_slot nulls last, i.assignment_id)
    from opencharter_private.signing_invitation_intents as i
    join public.companies as c on c.id = i.company_id
    join opencharter_private.signing_envelope_recipients as a
      on (a.company_id, a.envelope_id, a.review_revision_id, a.assignment_id)
       = (i.company_id, i.envelope_id, i.review_revision_id, i.assignment_id)
    join opencharter_private.signing_review_terms as t on (t.company_id, t.envelope_id, t.review_revision_id)
      = (i.company_id, i.envelope_id, i.review_revision_id)
    where ${tenant};
  `);
}

async function prepareInvitation(
  intent: Intent,
  family: Family,
  director?: DirectorCase,
) {
  const { companyId, envelopeId, reviewRevisionId, assignmentId, purpose } =
    intent.scope;
  const now = Date.now();
  const expiresAt = now + 20 * 60 * 1000;
  const invitation = credentials.issueInvitation(intent.scope, expiresAt, now);
  const claimId = randomUUID();
  const closureId = randomUUID();
  const claim = values(
    companyId,
    intent.operationId,
    claimId,
    workerInstanceId,
    1,
  );
  await observer.tag("begin;", "BEGIN");
  const claimStatement = `select opencharter_private.append_signing_invitation_claim(${claim});`;
  if (intent.routing === "serial")
    await bindSerialInvitation(observer, intent, claimStatement, {
      command: "claim",
      operationId: claimId,
      fence: 1,
    });
  if (director?.governanceLinked) {
    await director.contacts.checkRoster(observer, intent.scope, true);
  }
  await observer.tag(claimStatement, "");
  const closure = values(
    companyId,
    intent.operationId,
    claimId,
    workerInstanceId,
    1,
    closureId,
    "issued",
    envelopeId,
    reviewRevisionId,
    assignmentId,
    purpose,
    intent.mode,
    family,
    invitation.verifier,
    invitationKeyVersion,
    new Date(expiresAt).toISOString(),
  );
  const issuanceStatement = `
    select to_jsonb(opencharter_private.close_initial_signing_invitation_claim(${closure}::timestamptz,
      (select lease_expires_at from opencharter_private.signing_invitation_claims
        where company_id = ${values(companyId)} and claim_command_id = ${values(claimId)})));
  `;
  if (intent.routing === "serial") {
    await observer.tag("savepoint claim_proof_cannot_issue;", "SAVEPOINT");
    await observer.denied(issuanceStatement);
    await observer.tag("rollback to claim_proof_cannot_issue;", "ROLLBACK");
    await bindSerialInvitation(observer, intent, issuanceStatement, {
      command: "issuance",
      operationId: closureId,
    });
  }
  const issuanceId = await observer.row<string>(issuanceStatement);
  await observer.tag("commit;", "COMMIT");
  await director?.assertPending();
  return { intent, invitation, expiresAt, issuanceId, closureId, claimId };
}

async function dispatchInvitation(
  prepared: PreparedInvitation,
  director?: DirectorCase,
  expectDenied = false,
) {
  const { intent, closureId, issuanceId, claimId } = prepared;
  const { companyId } = intent.scope;
  const dispatchId = randomUUID();
  const dispatch = values(
    companyId,
    intent.operationId,
    closureId,
    issuanceId,
    claimId,
    workerInstanceId,
    1,
    1,
  );
  // Dispatch uses fresh eligibility in a separate transaction.
  await observer.tag("begin;", "BEGIN");
  const dispatchDeadline = `(
    select c.dispatch_deadline from opencharter_private.signing_invitation_closures as c
    where (c.company_id, c.closure_command_id) = (${values(companyId, closureId)})
  )`;
  const dispatchStatement = `select to_jsonb(opencharter_private.record_initial_signing_invitation_dispatch(
    ${dispatch}, ${dispatchDeadline}, ${values(dispatchId)}));`;
  if (intent.routing === "serial")
    await bindSerialInvitation(observer, intent, dispatchStatement, {
      command: "dispatch",
      operationId: dispatchId,
    });
  if (expectDenied) {
    try {
      await observer.denied(dispatchStatement, "23514");
    } finally {
      await observer.tag("rollback;", "ROLLBACK");
    }
    return dispatchId;
  }
  if (director?.governanceLinked) {
    await director.contacts.checkRoster(observer, intent.scope, true);
  }
  await observer.row(dispatchStatement);
  await observer.tag("commit;", "COMMIT");
  if (director) {
    const outcome = values(
      companyId,
      intent.operationId,
      dispatchId,
      workerInstanceId,
      1,
      1,
      randomUUID(),
      servicePrincipalId,
      "accepted",
      randomUUID(),
      randomUUID(),
    );
    // The in-memory mail fixture supplies a synthetic provider observation.
    await observer.row(`
      select to_jsonb(opencharter_private.record_initial_signing_invitation_observation(${outcome}));
    `);
    await director.assertPending();
  }
  return dispatchId;
}

async function deliverInvitation(
  intent: Intent,
  family: Family,
  director?: DirectorCase,
) {
  const prepared = await prepareInvitation(intent, family, director);
  const dispatchId = await dispatchInvitation(prepared, director);
  return { ...prepared, dispatchId };
}

async function openTab(companyId: string, family: Family) {
  const settings = { companyId, origin, keyGeneration: proofKeyGeneration };
  const begin = configure(() =>
    loadGuestStartWorker(settings, Date.now, async (input, signal) => {
      const bind = values(
        input.companyId,
        input.origin,
        input.family,
        input.flowId,
        input.keyGeneration,
        input.durable,
      );
      try {
        await observer.tag("begin;", "BEGIN");
        requireFixture(!signal.aborted);
        await observer.tag(
          `select opencharter_private.create_signing_guest_start(${bind}::jsonb);`,
          "",
        );
        await observer.tag("commit;", "COMMIT");
      } catch {
        await observer.tag("rollback;", "ROLLBACK");
        throw new Error("Isolated start unavailable.");
      }
      return {
        operationId: input.operationId,
        flowId: input.flowId,
        creation: "create_signing_guest_start",
        outcome: "committed",
      };
    }),
  );
  const response = await respondToGuestStart(
    { command: "start", origin, family },
    Date.now,
    async (input) => begin(input)?.complete(),
  );
  const tab = (await response.json()) as {
    flowId: string;
    proof: string;
    commands: { redeem: string; continue: string; logout: string };
  };
  const cookie = response.headers
    .get("set-cookie")
    ?.match(
      /^__Secure-oc-guest-pre-[a-f0-9-]+=([^;]+); Secure; HttpOnly; SameSite=Strict; Path=\/signing\/guest\//,
    )?.[1];
  requireFixture(response.status === 200 && cookie);
  return { ...tab, cookie };
}

function handoff(tab: Tab, delivered: Invitation, tabProof = tab.proof) {
  const body = readPendingBody(
    "redeem",
    JSON.stringify({
      flowId: tab.flowId,
      invitation: delivered.invitation.credential,
    }),
  );
  requireFixture(body);
  const input = makePendingCommand(
    body,
    { origin, tab: tabProof, proof: tab.commands.redeem },
    tab.cookie,
  );
  requireFixture(input.command === "redeem");
  return redeemHandoff.parse(input);
}

function operation(
  name: string,
  delivered: Invitation,
  hooks?: Parameters<typeof isolatedAdapter>[4],
) {
  const companyId = delivered.intent.scope.companyId;
  const settings = {
    origin,
    companyId,
    proofKeyGeneration,
    invitationKeyVersion,
    servicePrincipalId,
    workerInstanceId,
  };
  const config = {
    ...settings,
    authorityExpiresAt: Date.now() + 90_000,
    reviewExpiresAt: delivered.intent.reviewExpiresAt,
  };
  const isolated = isolatedAdapter(
    container,
    observer,
    name,
    config,
    hooks,
    delivered.intent.routing === "serial"
      ? async (db, statement) => {
          await bindSerialInvitation(
            db,
            delivered.intent,
            statement,
            undefined,
            observer,
          );
        }
      : undefined,
  );
  const begin = configure(() =>
    loadGuestRedemptionWorker(settings, isolated.adapter),
  );
  function respond(input: RedeemHandoff) {
    return respondToGuestRedemption(
      input,
      Date.now,
      async (handoff, signal) => {
        const handle = begin(handoff);
        const abort = () => handle?.abort();
        signal.addEventListener("abort", abort, { once: true });
        try {
          return await handle?.complete();
        } finally {
          signal.removeEventListener("abort", abort);
          abort();
        }
      },
      new AbortController().signal,
    );
  }

  return {
    ...isolated,
    respond,
    async complete(input: RedeemHandoff) {
      try {
        return await respond(input);
      } finally {
        await isolated.drain();
      }
    },
  };
}

async function unavailable(response: Response) {
  requireFixture(
    response.status === 400 &&
      !response.headers.has("set-cookie") &&
      (await response.text()) === '{"error":"Unable to continue."}',
  );
}

function snapshot(companyId: string) {
  const tables = [
    "signing_guest_invitations",
    "signing_guest_starts",
    "signing_guest_challenges",
    "signing_guest_limits",
    "signing_initial_code_work",
    "signing_guest_code_flows",
    "signing_guest_first_code_pending",
    "signing_guest_code_admissions",
    "signing_guest_sessions",
    "signing_events",
  ];
  const company = values(companyId);
  const projections = tables.map(
    (table) => `(
      select jsonb_agg(to_jsonb(entry) order by to_jsonb(entry)::text)
      from opencharter_private.${table} as entry where company_id = ${company}
    )`,
  );
  return observer.row<object>(`select jsonb_build_array(${projections});`);
}

async function committed(delivered: Invitation, tab: Tab, record: Observation) {
  const { target, issued, durable, verifier, args, hint } = record;
  requireFixture(target && issued && durable && verifier && args && hint);
  requireFixture(record.state === "committed");
  const { identity, transaction } = target;
  const { companyId, envelopeId, reviewRevisionId, assignmentId, purpose } =
    delivered.intent.scope;
  const authenticated = credentials.verifyInvitation(
    delivered.invitation.credential,
    companyId,
    purpose,
    issued.issuedAt,
  );
  requireFixture(
    authenticated?.verifier === args.invitationVerifier &&
      authenticated.expiresAt === args.invitationExpiresAt &&
      isDeepStrictEqual(authenticated.scope, args.scope),
  );

  const company = values(companyId);
  const issuance = values(delivered.issuanceId);
  const { current } = durable;
  const { binding } = hint;
  const query = `
    select jsonb_build_object('flow', to_jsonb(f), 'matched',
      v.consumed_at is not null
      and v.verifier = ${values(authenticated.verifier)}
      and v.purpose = ${values(purpose)}
      and v.attempt_id is null and v.key_version = ${invitationKeyVersion}
      and floor(extract(epoch from v.expires_at) * 1000) = ${delivered.expiresAt}
      and h.verifier = ${values(verifier)}
      and h.invitation_verifier = v.verifier
      and floor(extract(epoch from h.issued_at) * 1000) = ${issued.issuedAt}
      and floor(extract(epoch from h.expires_at) * 1000) = ${issued.challengeExpiresAt}
      and w.issuance_transaction_id::text = ${values(transaction.xid)}
      and w.issuance_command_id = ${values(identity.issuanceCommandId)}
      and w.operation_id = ${values(identity.operationId)}
      and w.challenge_id = ${values(identity.challengeId)}
      and w.service_principal_id = ${values(servicePrincipalId)}
      and w.worker_instance_id = ${values(workerInstanceId)}
      and w.custody_owner_id = ${values(identity.custodyOwnerId)}
      and floor(extract(epoch from w.custody_expires_at) * 1000) = ${target.custodyExpiresAt}
      and w.closure_command_id = ${values(delivered.closureId)}
      and w.invitation_dispatch_id = ${values(delivered.dispatchId)}
      and w.issuance_transaction_id <> d.dispatch_transaction_id
      and w.issuance_transaction_id <> c.issuance_transaction_id
      and d.dispatch_transaction_id <> c.issuance_transaction_id
      and i.operation_id = ${values(delivered.intent.operationId)}
      and (i.envelope_id, i.review_revision_id, i.assignment_id) =
        (${values(envelopeId, reviewRevisionId, assignmentId)})
      and (v.envelope_id, v.review_revision_id, v.assignment_id) =
        (i.envelope_id, i.review_revision_id, i.assignment_id)
      and m.event_ids = array[w.challenge_id]
      and f.flow_id = ${values(tab.flowId)}
      and f.cookie_verifier = ${values(binding.cookieVerifier)}
      and f.tab_verifier = ${values(binding.tabVerifier)}
      and f.source_continue_verifier = ${values(hint.current.continue)}
      and f.started_at_ms = ${binding.startedAt} and f.expires_at_ms = ${binding.expiresAt}
      and f.command_generation = 2 and f.last_continue_sequence = 0
      and f.bundle_expires_at_ms = ${issued.bundleExpiresAt}
      and f.source_expires_at_ms = least(
        ${delivered.expiresAt}, ${issued.challengeExpiresAt}, ${issued.bundleExpiresAt}
      )
      and f.verify_verifier = ${values(current.verify)}
      and f.resend_verifier = ${values(current.resend)}
      and f.continue_verifier = ${values(current.continue)}
      and f.logout_verifier = ${values(current.logout)}
      and not exists (select from opencharter_private.signing_guest_starts s
        where (s.company_id, s.flow_id) = (f.company_id, f.flow_id))
      and not exists (select from opencharter_private.signing_guest_first_code_pending p
        where (p.company_id, p.flow_id) = (f.company_id, f.flow_id))
      and not exists (select from opencharter_private.signing_guest_code_admissions a
        where (a.company_id, a.flow_id) = (f.company_id, f.flow_id))
      and not exists (select from opencharter_private.signing_guest_sessions s
        where (s.company_id, s.challenge_id) = (h.company_id, h.id)))
    from opencharter_private.signing_guest_invitations v
    join opencharter_private.signing_initial_code_work w using (company_id, issuance_id)
    join opencharter_private.signing_guest_code_flows f on (f.company_id, f.code_operation_id, f.challenge_id)
      = (w.company_id, w.operation_id, w.challenge_id)
    join opencharter_private.signing_guest_challenges h on (h.company_id, h.initial_code_operation_id, h.id)
      = (w.company_id, w.operation_id, w.challenge_id)
    join opencharter_private.signing_invitation_closures c on (c.company_id, c.issuance_id)
      = (w.company_id, w.issuance_id)
    join opencharter_private.signing_invitation_dispatch_attempts d on (d.company_id, d.dispatch_id)
      = (w.company_id, w.invitation_dispatch_id)
    join opencharter_private.signing_invitation_intents i on (i.company_id, i.operation_id)
      = (w.company_id, w.intent_operation_id)
    join opencharter_private.signing_guest_limits m on
      (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id, m.budget)
      = (v.company_id, v.envelope_id, v.review_revision_id, v.assignment_id, 'issuance')
    where (v.company_id, v.issuance_id) = (${company}, ${issuance});
  `;
  const saved = await observer.row<{
    matched: boolean;
    flow: {
      verify_verifier: string;
      resend_verifier: string;
      continue_verifier: string;
      logout_verifier: string;
    };
  }>(query);
  requireFixture(saved.matched);
  await observer.denied(
    `select opencharter_private.read_signing_guest_start(${values(
      companyId,
      origin,
      proofKeyGeneration,
      tab.flowId,
    )});`,
  );
  return {
    binding,
    current: {
      ...current,
      verify: saved.flow.verify_verifier,
      resend: saved.flow.resend_verifier,
      continue: saved.flow.continue_verifier,
      logout: saved.flow.logout_verifier,
    },
  };
}

async function verifyResponse(
  response: Response,
  input: RedeemHandoff,
  other: Tab,
  saved: Awaited<ReturnType<typeof committed>>,
) {
  requireFixture(
    response.status === 200 &&
      response.headers.get("cache-control") === "private, no-store" &&
      response.headers.get("referrer-policy") === "no-referrer" &&
      !response.headers.has("set-cookie"),
  );
  const { tab } = codeEntryReply.parse({
    expiresAt: Date.now(),
    tab: await response.json(),
  });
  const { binding, current } = saved;
  const { context } = current;
  requireFixture(
    tab.flowId === binding.flowId &&
      tab.challengeId === context.challenge.challengeId,
  );
  const proofs = configure(() =>
    loadGuestProofs({
      companyId: binding.companyId,
      origin,
      keyGeneration: proofKeyGeneration,
    }),
  );
  const now = Date.now();
  const request = { ...input.request, challengeId: tab.challengeId };
  const live = {
    expiresAt: context.expiresAt,
    challenge: { id: tab.challengeId, state: "pending" as const },
  };
  for (const command of ["verify", "resend", "logout"] as const) {
    const proof = tab.commands[command];
    requireFixture(
      proofs.verifyCurrent(
        binding,
        current,
        { ...request, proof },
        command,
        live,
        now,
      ),
    );
    requireFixture(
      !proofs.verifyCurrent(
        binding,
        current,
        { ...request, proof, tab: other.proof },
        command,
        live,
        now,
      ),
    );
  }
  // Only the proof helper models a successor. No continuation is sent to SQL.
  const successor = {
    ...context.challenge,
    challengeId: randomUUID(),
    issuedAt: now,
  };
  const next = proofs.issueCodeEntry(
    binding,
    current,
    successor,
    context.expiresAt,
    now,
  );
  const retained = {
    source: context,
    verifier: current.continue,
    resultInvitationId: successor.invitationId,
    resultChallengeId: successor.challengeId,
    firstResultGeneration: 3,
    expiresAt: context.expiresAt,
  };
  const continueRequest = { ...request, proof: tab.commands.continue };
  const nextLive = {
    ...live,
    challenge: { ...live.challenge, id: successor.challengeId },
  };
  requireFixture(
    proofs.verifyRetainedContinue(
      binding,
      retained,
      next.durable.current,
      continueRequest,
      nextLive,
      now,
    ),
  );
  requireFixture(
    !proofs.verifyRetainedContinue(
      binding,
      retained,
      next.durable.current,
      { ...continueRequest, tab: other.proof },
      nextLive,
      now,
    ),
  );
}

async function waitForLoser() {
  const query = `
    select to_jsonb(exists (select from pg_stat_activity as loser, pg_stat_activity as winner
      where loser.application_name = 'worker_loser' and winner.application_name = 'worker_winner'
      and winner.pid = any(pg_blocking_pids(loser.pid))));
  `;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await observer.row(query)) return;
    await pause(10);
  }
  throw new Error("Isolated worker contention was not observed.");
}

function gate() {
  let open = () => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

// Observe only the one synthetic T13 code drawn by the existing first-code
// worker. The real random source and production custody remain in use.
async function deliverDirectorCode(
  director: DirectorCase,
  intent: Intent,
  tab: Tab,
) {
  const { companyId } = intent.scope;
  const work = await observer.row<{
    operationId: string;
    issuanceCommandId: string;
    challengeId: string;
    custodyOwnerId: string;
    dispatchDeadline: string;
    fence: number;
    generation: number;
  }>(`
    select jsonb_build_object('operationId', w.operation_id, 'issuanceCommandId', w.issuance_command_id,
      'challengeId', w.challenge_id, 'custodyOwnerId', w.custody_owner_id,
      'dispatchDeadline', to_char(w.dispatch_deadline at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
      'fence', w.fence, 'generation', w.generation)
    from opencharter_private.signing_initial_code_work w
    join opencharter_private.signing_guest_code_flows f
      on (f.company_id, f.challenge_id, f.code_operation_id) = (w.company_id, w.challenge_id, w.operation_id)
    where (w.company_id, w.intent_operation_id, w.service_principal_id, w.worker_instance_id, f.flow_id) =
      (${values(companyId, intent.operationId, servicePrincipalId, workerInstanceId, tab.flowId)});
  `);
  const dispatchId = randomUUID();
  const input = values(
    companyId,
    work.operationId,
    work.issuanceCommandId,
    work.challengeId,
    tab.flowId,
    servicePrincipalId,
    workerInstanceId,
    work.custodyOwnerId,
    work.fence,
    work.generation,
  );
  const deadline = values(work.dispatchDeadline);
  const statement = `select to_jsonb(d) from opencharter_private.record_initial_signing_code_dispatch(
    ${input}, ${deadline}::timestamptz, ${values(dispatchId)}) d;`;
  await director.assertPending();
  await observer.tag("begin;", "BEGIN");
  await bindSerialInvitation(observer, intent, statement);
  if (director.governanceLinked) {
    await director.contacts.checkRoster(observer, intent.scope, true);
  }
  await observer.row(statement);
  await observer.tag("commit;", "COMMIT");
  const outcome = values(
    companyId,
    work.operationId,
    work.issuanceCommandId,
    dispatchId,
    workerInstanceId,
    work.fence,
    work.generation,
    randomUUID(),
    servicePrincipalId,
    "accepted",
    randomUUID(),
    randomUUID(),
  );
  await observer.row(`
    select to_jsonb(opencharter_private.record_initial_signing_code_observation(${outcome}));
  `);
  await director.assertPending();
}

async function issueForVerification(
  family: Family,
  intent: Intent,
  director?: DirectorCase,
) {
  const delivered = await deliverInvitation(intent, family, director);
  const tab = await openTab(intent.scope.companyId, family);
  if (director?.governanceLinked) {
    await director.contacts.checkRoster(observer, intent.scope, true);
  }
  const redemption = operation("worker_verify_issuance", delivered);
  const input = handoff(tab, delivered);
  const randomInt = crypto.randomInt;
  let code: string | undefined;
  let response: Response;
  try {
    crypto.randomInt = (maximum: number) => {
      requireFixture(maximum === 100_000_000 && code === undefined);
      const sample = randomInt(maximum);
      code = String(sample).padStart(8, "0");
      return sample;
    };
    syncBuiltinESMExports();
    response = await redemption.complete(input);
  } finally {
    crypto.randomInt = randomInt;
    syncBuiltinESMExports();
  }
  requireFixture(code && response.status === 200);
  const saved = await committed(delivered, tab, redemption.observation);
  if (director) await deliverDirectorCode(director, intent, tab);
  const { tab: entry } = codeEntryReply.parse({
    expiresAt: Date.now(),
    tab: await response.json(),
  });
  const { context } = saved.current;
  requireFixture(
    entry.flowId === tab.flowId &&
      entry.challengeId === context.challenge.challengeId,
  );
  return {
    scope: intent.scope,
    entry,
    code,
    cookie: tab.cookie,
    tabProof: tab.proof,
    continueProof: tab.commands.continue,
    bundleExpiresAt: context.expiresAt,
    bindSerial:
      intent.routing === "serial"
        ? async (db: ReturnType<typeof fixtureSession>, statement: string) => {
            await bindSerialInvitation(
              db,
              intent,
              statement,
              undefined,
              observer,
            );
          }
        : undefined,
    registerSerialSession:
      intent.routing === "serial"
        ? (sessionId: string, authorityExpiresAt: number) =>
            registerSerialSession(container, intent, {
              command: "open-notice",
              flowId: tab.flowId,
              sessionId,
              origin,
              proofKeyGeneration,
              credentialKeyVersion: invitationKeyVersion,
              servicePrincipalId,
              purpose: intent.scope.purpose,
              authorityExpiresAt,
            })
        : undefined,
  };
}

async function run() {
  const [signer] = await eligible("signer");
  const [viewer, lost] = await eligible("viewer");
  requireFixture(signer && viewer && lost);
  const signing = await deliverInvitation(signer, "signer");
  const viewing = await deliverInvitation(viewer, "viewer");
  const lostViewing = await deliverInvitation(lost, "viewer");
  const signerCompany = signer.scope.companyId;
  const viewerCompany = viewer.scope.companyId;
  const first = await openTab(signerCompany, "signer");
  const second = await openTab(signerCompany, "signer");
  const viewerTab = await openTab(viewerCompany, "viewer");
  const lostTab = await openTab(viewerCompany, "viewer");
  const sign = handoff(first, signing);
  const view = handoff(viewerTab, viewing);
  const lostView = handoff(lostTab, lostViewing);
  const beforeSign = await snapshot(signerCompany);
  const beforeView = await snapshot(viewerCompany);
  phase = "exact pending start baseline";
  const baseline = await observer.row(`
    select opencharter_private.read_signing_guest_start(
      ${values(signerCompany, origin, proofKeyGeneration, first.flowId)}
    );
  `);
  pendingStart.parse(baseline);

  phase = "crossed-flow response";
  const crossedFlow = operation("worker_crossed_flow", signing);
  await unavailable(
    await crossedFlow.complete(handoff(first, signing, second.proof)),
  );
  phase = "crossed-flow hint and transaction";
  requireFixture(
    crossedFlow.observations.length === 0 && crossedFlow.observation.hint,
  );
  phase = "crossed-company response";
  const crossedCompany = operation("worker_crossed_company", signing);
  await unavailable(await crossedCompany.complete(view));
  phase = "crossed-company hint and transaction";
  requireFixture(
    crossedCompany.observations.length === 0 &&
      !crossedCompany.observation.hint,
  );
  phase = "foreign invitation response";
  const foreignInvite = operation("worker_foreign_invitation", viewing);
  const wrongCompany = credentials.issueInvitation(
    { ...viewing.intent.scope, companyId: signerCompany },
    viewing.expiresAt,
    Date.now(),
  );
  await unavailable(
    await foreignInvite.complete(
      handoff(viewerTab, { ...viewing, invitation: wrongCompany }),
    ),
  );
  phase = "foreign invitation hint and transaction";
  requireFixture(
    foreignInvite.observations.length === 0 && foreignInvite.observation.hint,
  );

  phase = "explicit rollback";
  const rollback = operation("worker_rollback", signing, {
    beforeCommit() {
      throw new Error("Controlled rollback before commit.");
    },
  });
  await unavailable(await rollback.complete(sign));
  requireFixture(
    rollback.observation.durable &&
      rollback.observation.state === "rolled back",
  );
  requireFixture(isDeepStrictEqual(await snapshot(signerCompany), beforeSign));

  phase = "exclusive deadline equality";
  let override: number | undefined;
  const equal = operation("worker_equal", signing, {
    now: () => override ?? Date.now(),
    beforeCommit(target) {
      override = target.custodyExpiresAt;
    },
  });
  await unavailable(await equal.complete(sign));
  requireFixture(
    equal.observation.durable && equal.observation.state === "rolled back",
  );
  requireFixture(isDeepStrictEqual(await snapshot(signerCompany), beforeSign));
  requireFixture(isDeepStrictEqual(await snapshot(viewerCompany), beforeView));

  phase = "observed same-invitation worker race";
  const ready = gate();
  const release = gate();
  const winner = operation("worker_winner", signing, {
    async beforeCommit() {
      ready.open();
      await release.wait;
    },
  });
  const loser = operation("worker_loser", signing, { rejectPrepare: true });
  let responded = false;
  const winning = winner.respond(sign).then((response) => {
    responded = true;
    return response;
  });
  let losing: Promise<Response> | undefined;
  let settled: Promise<unknown> = Promise.allSettled([winning]);
  try {
    phase = "winning worker finish before commit";
    await Promise.race([ready.wait, winning]);
    requireFixture(winner.observation.durable && !responded);
    losing = loser.respond(handoff(second, signing));
    settled = Promise.allSettled([winning, losing]);
    phase = "competing worker database wait";
    await waitForLoser();
    phase = "uncommitted worker state visibility";
    requireFixture(
      isDeepStrictEqual(await snapshot(signerCompany), beforeSign),
    );
    phase = "winning worker response before commit";
    requireFixture(!responded);
  } finally {
    release.open();
    await settled;
    await Promise.all([winner.drain(), loser.drain()]);
  }
  requireFixture(losing);
  const [winningResponse, losingResponse] = await Promise.all([
    winning,
    losing,
  ]);
  phase = "competing worker denial after commit";
  await unavailable(losingResponse);
  requireFixture(
    loser.observation.prepareDenied &&
      loser.observation.state === "rolled back",
  );
  requireFixture(!loser.observation.verifier && !loser.observation.durable);
  phase = "winning worker receipt and meter";
  const signerResult = await committed(signing, first, winner.observation);
  phase = "winning worker original tab proof verification";
  await verifyResponse(winningResponse, sign, second, signerResult);
  phase = "single committed worker conversion";
  requireFixture(
    await observer.row(`
      select to_jsonb(count(*) = 1 and bool_and(flow_id = ${values(second.flowId)})
        and (select count(*) from opencharter_private.signing_initial_code_work
          where company_id = ${values(signerCompany)}) = 1
        and (select count(*) from opencharter_private.signing_guest_code_flows
          where company_id = ${values(signerCompany)}) = 1
        and (select count(*) from opencharter_private.signing_guest_challenges
          where company_id = ${values(signerCompany)}) = 1
        and (select count(*) from opencharter_private.signing_guest_limits
          where company_id = ${values(signerCompany)} and budget = 'issuance') = 1)
      from opencharter_private.signing_guest_starts where company_id = ${values(signerCompany)};
    `),
  );

  phase = "viewer commit";
  const viewerWorker = operation("worker_viewer", viewing);
  const viewerReply = await viewerWorker.complete(view);
  phase = "viewer receipt and meter";
  const viewerResult = await committed(
    viewing,
    viewerTab,
    viewerWorker.observation,
  );
  phase = "viewer original tab proof verification";
  await verifyResponse(viewerReply, view, lostTab, viewerResult);
  phase = "viewer commit with lost confirmation";
  const lostWorker = operation("worker_lost", lostViewing, {
    loseConfirmation: true,
  });
  await unavailable(await lostWorker.complete(lostView));
  phase = "receipt after lost confirmation";
  await committed(lostViewing, lostTab, lostWorker.observation);
  phase = "retry after lost confirmation";
  const afterLost = await snapshot(viewerCompany);
  const repeat = operation("worker_repeat", lostViewing);
  await unavailable(await repeat.complete(lostView));
  requireFixture(repeat.observations.length === 0);
  requireFixture(isDeepStrictEqual(await snapshot(viewerCompany), afterLost));

  process.stdout.write(
    "The isolated signer and viewer workers matched committed code work and original tab proofs. " +
      "Crossed requests, rollback, deadline equality, the observed race loser and lost confirmation released nothing.\n",
  );
}

async function checkSerialReceiptPredecessor(
  first: Scope,
  second: Scope,
  priorCommitted: boolean,
) {
  const { companyId, envelopeId, reviewRevisionId, assignmentId } = first;
  const slot = await observer.row<number>(`
    select to_jsonb(serial_slot) from opencharter_private.signing_envelope_recipients
    where (company_id, envelope_id, review_revision_id, assignment_id) =
      (${values(companyId, envelopeId, reviewRevisionId, second.assignmentId)});
  `);
  requireFixture(slot === 2);
  const check = (sequence: number, transaction = "pg_current_xact_id()") =>
    `select opencharter_private.assert_signing_standard_serial_predecessors(
      ${values(companyId, envelopeId, reviewRevisionId, slot, sequence)}, ${transaction});`;
  if (!priorCommitted) {
    await observer.denied(check(2_147_483_647), "23514");
    return;
  }
  const prior = await observer.row<{ sequence: number; transaction: string }>(`
    select jsonb_build_object('sequence', event_sequence, 'transaction', transaction_id::text)
    from opencharter_private.signing_standard_signature_receipts
    where (company_id, envelope_id, review_revision_id, assignment_id) =
      (${values(companyId, envelopeId, reviewRevisionId, assignmentId)});
  `);
  await observer.denied(check(prior.sequence), "23514");
  await observer.denied(
    check(prior.sequence + 1, values(prior.transaction) + "::xid8"),
    "23514",
  );
  await observer.tag(check(prior.sequence + 1), "");
}

async function verifyGuests(
  profile:
    | "verification"
    | "notice"
    | "document-release"
    | "draft-issuance"
    | "standard-signature"
    | "guest-commit-roles"
    | "director-journey",
  useDirectorJourney?: (fixture: CommittedDirectorJourney) => Promise<void>,
  usePartialJourney?: (scope: DirectorCase["scopes"][number]) => Promise<void>,
  reviewExpiresAt?: string,
  completionCase?: "unlinked" | "linked" | "contact-first",
) {
  const directorJourney = profile === "director-journey";
  const standardSignature = profile === "standard-signature" || directorJourney;
  const splitCommitRoles =
    profile === "guest-commit-roles" || standardSignature;
  const directorCases: DirectorCase[] = [];
  async function seedDirector(name: string, expiresAt?: string) {
    const fixture = await seedIsolatedDirectorJourney(
      observer,
      `Fictional verify worker ${name}`,
      expiresAt,
      completionCase !== "unlinked",
    );
    directorCases.push(fixture);
    const intents = await eligible(
      "signer",
      name,
      "verify",
      fixture.scopes[0].companyId,
    );
    requireFixture(
      intents.length === 2 &&
        isDeepStrictEqual(
          intents.map(({ scope }) => scope),
          fixture.scopes,
        ),
    );
    return { fixture, intents };
  }
  async function stableDirectorState(fixture: DirectorCase) {
    return {
      journal: await fixture.checkpoint(),
      receipts: await fixture.snapshot(),
    };
  }
  async function testEarlyContactReplacements() {
    phase = "contact replacement before invitation dispatch";
    const beforeDispatch = await seedDirector("replacement before dispatch");
    const [first] = beforeDispatch.intents;
    const invitation = await prepareInvitation(
      first,
      "signer",
      beforeDispatch.fixture,
    );
    const dispatchBaseline = await stableDirectorState(beforeDispatch.fixture);
    await beforeDispatch.fixture.contacts.replaceContact(observer, first.scope);
    await dispatchInvitation(invitation, beforeDispatch.fixture, true);
    requireFixture(
      isDeepStrictEqual(
        await stableDirectorState(beforeDispatch.fixture),
        dispatchBaseline,
      ),
    );
    await beforeDispatch.fixture.assertPending();

    phase = "contact replacement after invitation handoff";
    const afterInvitation = await seedDirector("replacement after invitation");
    const [invited] = afterInvitation.intents;
    const delivered = await deliverInvitation(
      invited,
      "signer",
      afterInvitation.fixture,
    );
    const tab = await openTab(invited.scope.companyId, "signer");
    const redemptionBaseline = await stableDirectorState(
      afterInvitation.fixture,
    );
    await afterInvitation.fixture.contacts.replaceContact(
      observer,
      invited.scope,
    );
    const redemption = operation("director_retired_contact", delivered);
    await unavailable(await redemption.complete(handoff(tab, delivered)));
    requireFixture(
      isDeepStrictEqual(
        await stableDirectorState(afterInvitation.fixture),
        redemptionBaseline,
      ),
    );
    await afterInvitation.fixture.assertPending();
  }
  let linked: DirectorCase | undefined;
  const verification: Parameters<typeof runIsolatedVerification>[0] = {
    noticeOnly: profile !== "verification",
    documentRelease: profile === "document-release" || splitCommitRoles,
    splitCommitRoles,
    draftIssuance: profile === "draft-issuance",
    standardSignature,
    directorJourney: directorJourney
      ? {
          partial: usePartialJourney,
          async complete() {
            requireFixture(linked);
            try {
              const result = await readCommittedDirectorJourney(
                observer,
                linked,
              );
              await useDirectorJourney?.(result);
            } finally {
              linked.drawing.cancellation.revoke();
            }
          },
          replacedCode: completionCase
            ? undefined
            : async () => {
                phase = "contact replacement after code issuance";
                const { fixture, intents } = await seedDirector("retired code");
                const [intent] = intents;
                const guest = await issueForVerification(
                  "signer",
                  intent,
                  fixture,
                );
                const baseline = await stableDirectorState(fixture);
                await fixture.contacts.replaceContact(observer, guest.scope);
                return {
                  guest,
                  async assertUnchanged() {
                    await fixture.assertPending();
                    requireFixture(
                      isDeepStrictEqual(
                        await stableDirectorState(fixture),
                        baseline,
                      ),
                    );
                  },
                };
              },
        }
      : undefined,
    container,
    observer,
    origin,
    proofKeyGeneration,
    credentialKeyVersion: invitationKeyVersion,
    servicePrincipalId,
    configure,
    openTab,
    async issue(family, name) {
      const [intent] = await eligible(family, name);
      requireFixture(intent);
      return issueForVerification(family, intent);
    },
    async issueNotice(family, name, serial, mode) {
      const checkedProfile = process.env.OC_CHECKED_DOCUMENT_FIXTURE;
      const targetName = checkedProfile
        ? `${checkedProfile} checked ${name}`
        : name;
      const otherTenant = name.includes("other");
      const companyId = standardSignature
        ? serial
          ? "00000000-0000-4000-8000-000000000251"
          : otherTenant
            ? "00000000-0000-4000-8000-000000000250"
            : "00000000-0000-4000-8000-000000000249"
        : splitCommitRoles
          ? family === "signer"
            ? "00000000-0000-4000-8000-000000000266"
            : "00000000-0000-4000-8000-000000000267"
          : undefined;
      let linkedIntents: Intent[] | undefined;
      if (directorJourney) {
        requireFixture(family === "signer" && serial && !linked);
        const seeded = await seedDirector(targetName, reviewExpiresAt);
        linked = seeded.fixture;
        linkedIntents = seeded.intents;
      }
      const signatureDrawing =
        linked?.drawing ??
        (standardSignature
          ? await standardDrawingFixture({
              routing: serial ? "serial" : "parallel",
              reverse: serial,
              companyId,
              guestPreviews: true,
              governanceLinked: otherTenant,
            })
          : undefined);
      if (!linked) {
        await seedIsolatedNoticeReview(
          observer,
          `Fictional verify worker ${targetName}`,
          family === "signer",
          serial,
          mode,
          companyId,
          signatureDrawing,
        );
      }
      const intents = linkedIntents ?? (await eligible(family, targetName));
      requireFixture(intents?.length === 2);
      const [first, second] = intents;
      const issue = async (intent: Intent) => ({
        ...(await issueForVerification(family, intent, linked)),
        signatureDrawing,
        directorJourney: linked && {
          artifacts: linked.artifacts,
          assertPending: linked.assertPending,
        },
      });
      const guests = [await issue(first)];
      if (serial) {
        const claimLater = () => {
          const commandId = randomUUID();
          const claim = values(
            second.scope.companyId,
            second.operationId,
            commandId,
            workerInstanceId,
            1,
          );
          return {
            commandId,
            statement: `select opencharter_private.append_signing_invitation_claim(${claim});`,
          };
        };
        const race = (resolve: () => Promise<void>, commit: boolean) => {
          const { commandId, statement } = claimLater();
          return raceLaterSerialClaim(
            container,
            observer,
            second,
            commandId,
            statement,
            resolve,
            commit,
          );
        };
        async function denyLaterClaim() {
          const { commandId, statement } = claimLater();
          await observer.tag("begin;", "BEGIN");
          try {
            await bindSerialInvitation(observer, second, statement, {
              command: "claim",
              operationId: commandId,
              fence: 1,
            });
            await observer.denied(statement);
          } finally {
            await observer.tag("rollback;", "ROLLBACK");
          }
        }
        return {
          guests,
          checkReceiptPredecessor: (priorCommitted: boolean) =>
            checkSerialReceiptPredecessor(
              first.scope,
              second.scope,
              priorCommitted,
            ),
          async assertLaterSerialInviteDenied() {
            const progress = await readSerialProgress(observer, first.scope);
            requireFixture(
              progress.success &&
                progress.stage.stage === "individual-signing" &&
                isDeepStrictEqual(progress.stage.eligibleAssignmentIds, [
                  first.scope.assignmentId,
                ]),
            );
            await denyLaterClaim();
          },
          raceRollback: (rollback: () => Promise<void>) =>
            race(rollback, false),
          raceCommit: (commit: () => Promise<void>) => race(commit, true),
          async issueNext() {
            await assertInvalidSerialProgress(observer, second, first);
            return issue(second);
          },
          async assertComplete() {
            const progress = await readSerialProgress(observer, second.scope);
            requireFixture(
              progress.success &&
                progress.stage.stage === "standard-signatures-committed" &&
                progress.pendingConsents.length === 0 &&
                isDeepStrictEqual(
                  progress.signatures.map(({ assignmentId }) => assignmentId),
                  [first.scope.assignmentId, second.scope.assignmentId],
                ) &&
                progress.signatures[0].signature.sequence <
                  progress.signatures[1].consent.sequence,
            );
            await denyLaterClaim();
            requireFixture(
              await observer.row<boolean>(`
                select to_jsonb(
                  (select count(*) from opencharter_private.signing_invitation_claims
                    where company_id = ${values(second.scope.companyId)}) = 2
                  and (select count(*) from opencharter_private.signing_invitation_closures
                    where company_id = ${values(second.scope.companyId)}) = 2
                  and (select count(*) from opencharter_private.signing_invitation_dispatch_attempts
                    where company_id = ${values(second.scope.companyId)}) = 2
                );
              `),
            );
          },
        };
      }
      if (family === "signer") {
        guests.push(await issue(second));
      }
      return { guests };
    },
    async issueLogout(family, name) {
      const fixtures = [];
      for (const intent of await eligible(family, name, "logout")) {
        fixtures.push(await issueForVerification(family, intent));
      }
      return fixtures;
    },
  };
  try {
    if (directorJourney) {
      await installDirectorJourneyScope(observer);
      if (!completionCase) await testEarlyContactReplacements();
      phase = "committed director journey";
    }
    await runIsolatedVerification(verification);
  } finally {
    for (const fixture of directorCases) fixture.dispose();
  }
}

async function withExchange(
  isolatedContainer: string,
  runExchange: () => Promise<void>,
) {
  if (exchangeActive) {
    throw new Error("The isolated signing exchange is already active.");
  }
  const keys = [randomBytes(32), randomBytes(32), randomBytes(32)] as const;
  exchangeActive = true;
  try {
    container = isolatedContainer;
    [startKey, landingKey, invitationKey] = keys;
    servicePrincipalId = randomUUID();
    workerInstanceId = randomUUID();
    observer = fixtureSession(container, "worker_observer");
    try {
      credentials = configure(() => loadGuestCredentials(invitationKeyVersion));
      await runExchange();
    } finally {
      await observer.close();
    }
  } finally {
    for (const key of keys) key.fill(0);
    exchangeActive = false;
  }
}

/** Lend the committed inputs to one callback at a time in this process. */
export async function withCommittedDirectorJourney(
  isolatedContainer: string,
  use?: (fixture: CommittedDirectorJourney) => Promise<void>,
  partial?: (scope: DirectorCase["scopes"][number]) => Promise<void>,
  reviewExpiresAt?: string,
) {
  await withExchange(isolatedContainer, () =>
    verifyGuests("director-journey", use, partial, reviewExpiresAt),
  );
}

async function runCli() {
  if (process.argv[3] === "--guest-commit-roles") {
    phase = "split guest commit roles";
    await verifyGuests("guest-commit-roles");
  } else if (process.argv[3] === "--standard-signature") {
    phase = "committed standard signatures";
    await verifyGuests("standard-signature");
  } else if (process.argv[3] === "--draft-issuance") {
    phase = "committed draft issuance";
    await verifyGuests("draft-issuance");
  } else if (process.argv[3] === "--document-release") {
    phase = "committed document release";
    await verifyGuests("document-release");
  } else if (process.argv[3] === "--notice") {
    phase = "committed guest notice";
    await verifyGuests("notice");
  } else {
    await run();
    phase = "guest continuation exchange";
    await runIsolatedContinuation({
      container,
      observer,
      origin,
      proofKeyGeneration,
      credentialKeyVersion: invitationKeyVersion,
      servicePrincipalId,
      configure,
      async setup(family) {
        const [intent] = await eligible(family, family, "continue");
        requireFixture(intent);
        const { companyId } = intent.scope;
        const delivered = await deliverInvitation(intent, family);
        const original = await openTab(companyId, family);
        const crossed = await openTab(companyId, family);
        return {
          companyId,
          original,
          crossed,
          redeem: (beforeCommit) =>
            operation("continue_original", delivered, {
              beforeCommit,
            }).complete(handoff(original, delivered)),
        };
      },
    });
    phase = "guest verification exchange";
    await verifyGuests("verification");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const freeze = process.argv[3] === "--director-journey-and-freeze";
    if (process.argv[3] === "--director-completion") {
      phase = "standard completion";
      const container = process.argv[2];
      for (const completionCase of [
        "linked",
        "contact-first",
        "unlinked",
      ] as const) {
        await withExchange(container, () =>
          verifyGuests(
            "director-journey",
            (journey) =>
              checkStandardFreeze(container, journey, {
                completionCase: true,
                afterCommit: (reply, zone) =>
                  checkStandardSealApproval(
                    container,
                    journey,
                    reply,
                    zone,
                    false,
                    (authority, assembly, verifiedAssembly) =>
                      checkStandardCompletion(
                        container,
                        journey,
                        reply.freeze,
                        authority,
                        assembly,
                        verifiedAssembly,
                        completionCase === "contact-first",
                      ),
                  ),
              }),
            undefined,
            undefined,
            completionCase,
          ),
        );
      }
    } else if (process.argv[3] === "--director-term-cutoff") {
      const cutoff = new Date();
      // Leave a full day between seeding the real receipts and the virtual
      // midnight, then place review expiry beyond every requested deadline.
      cutoff.setUTCHours(48, 0, 0, 0);
      const reviewExpiry = new Date(cutoff.getTime() + 600_000);
      await withCommittedDirectorJourney(
        process.argv[2],
        (journey) => {
          phase = "standard freeze director-term cutoff";
          return checkStandardFreezeTermCutoff(
            process.argv[2],
            journey,
            cutoff,
          );
        },
        undefined,
        reviewExpiry.toISOString(),
      );
    } else if (process.argv[3] === "--director-journey" || freeze) {
      const callerSetting = randomUUID();
      process.env.APP_SIGNING_GUEST_KEY = callerSetting;
      process.env.APP_SIGNING_GUEST_PROOF_KEY = "";
      delete process.env.APP_SIGNING_GUEST_LANDING_KEY;
      const assertCallerSettings = () => {
        requireFixture(
          process.env.APP_SIGNING_GUEST_KEY === callerSetting &&
            process.env.APP_SIGNING_GUEST_PROOF_KEY === "" &&
            process.env.APP_SIGNING_GUEST_LANDING_KEY === undefined,
        );
      };
      let releasedInput: CommittedDirectorJourney["drawingInput"] | undefined;
      await withCommittedDirectorJourney(
        process.argv[2],
        async (journey) => {
          const { drawingInput } = journey;
          assertCallerSettings();
          const checkDrawing = async () => {
            const job = createStandardSigningMarkDrawingJob(drawingInput);
            requireFixture(
              job.success && job.grantsSlot(1) && job.grantsSlot(2),
            );
            const repeated = createStandardSigningMarkDrawingJob(drawingInput);
            requireFixture(
              !repeated.success && repeated.code === "review_mismatch",
            );

            await rejects(
              withCommittedDirectorJourney("overlapping-container"),
              {
                message: "The isolated signing exchange is already active.",
              },
            );
            const loadError = new Error(
              "Synthetic guest settings load failed.",
            );
            throws(
              () =>
                configure(() => {
                  throw loadError;
                }),
              (error) => error === loadError,
            );
            assertCallerSettings();
            requireFixture(!drawingInput.signal.aborted);
            releasedInput = drawingInput;
          };
          if (freeze) {
            await checkStandardFreeze(process.argv[2], journey, {
              async afterCommit(reply, zone) {
                await checkDrawing();
                phase = "standard seal approval";
                await checkStandardSealApproval(
                  process.argv[2],
                  journey,
                  reply,
                  zone,
                  false,
                );
              },
            });
          } else {
            await checkDrawing();
          }
        },
        freeze
          ? (scope) => checkPartialStandardFreeze(process.argv[2], scope)
          : undefined,
      );
      requireFixture(
        releasedInput?.signal.aborted &&
          releasedInput.envelopeKey.every((byte) => byte === 0),
      );
      assertCallerSettings();
      if (freeze) {
        await withCommittedDirectorJourney(process.argv[2], (journey) =>
          checkStandardFreeze(process.argv[2], journey, {
            contactCase: true,
            afterCommit: (reply, zone) =>
              checkStandardSealApproval(
                process.argv[2],
                journey,
                reply,
                zone,
                true,
              ),
          }),
        );
      }
    } else {
      await withExchange(process.argv[2], runCli);
    }
  } catch (error) {
    const location =
      error instanceof Error
        ? error.stack
            ?.match(
              /isolated-(?:exchange|continuation|continuation-adapter|director-journey|director-contacts|notice-review|serial-progression|standard-freeze|standard-seal|session)\.ts:\d+:\d+/g,
            )
            ?.slice(0, 3)
        : undefined;
    process.stderr.write(
      `Signing invitation claim race: First code worker failed at ${phase}.\n`,
    );
    if (location) process.stderr.write(location.join(" ") + "\n");
    process.exitCode = 1;
  }
}
