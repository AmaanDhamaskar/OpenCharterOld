// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import crypto, { randomUUID } from "node:crypto";
import { syncBuiltinESMExports } from "node:module";
import { isDeepStrictEqual as same } from "node:util";
import { loadGuestBrowserBoundary } from "../guest-browser/request-admission.ts";
import {
  loadGuestCredentials,
  type GuestCredentialScope,
} from "../guest-credentials.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { codeEntryReply } from "../guest-redemption/contracts.ts";
import {
  fixtureSqlState,
  guestCommitLogin,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import {
  digestSigningEvent,
  verifySigningEventChain,
} from "../signing-events.ts";
import { isolatedVerificationAdapter } from "./isolated-adapter.ts";
import { runIsolatedLogout } from "./isolated-logout.ts";
import {
  recordIsolatedNotice,
  type PendingConsent,
} from "./isolated-notice.ts";
import { readIsolatedJournal } from "./isolated-standard-signature-history.ts";
import { respondToGuestVerification } from "./response.ts";
import type { Pending } from "./worker-contracts.ts";
import { loadGuestVerificationWorker } from "./worker.ts";

type Entry = ReturnType<typeof codeEntryReply.parse>["tab"];
type Adapter = ReturnType<typeof isolatedVerificationAdapter>;
type Controls = Parameters<typeof isolatedVerificationAdapter>[3];
type Scope = Extract<GuestCredentialScope, { attemptId: null }>;
type Family = "signer" | "viewer";
type GuestProofs = ReturnType<typeof loadGuestProofs>;
export type Fixture = {
  scope: Scope;
  entry: Entry;
  code: string;
  cookie: string;
  tabProof: string;
  continueProof: string;
  bundleExpiresAt: number;
  bindSerial?: (db: FixtureSession, statement: string) => Promise<void>;
  registerSerialSession?: (
    sessionId: string,
    authorityExpiresAt: number,
  ) => void;
  signatureDrawing?: Parameters<
    typeof recordIsolatedNotice
  >[0]["signatureDrawing"];
  directorJourney?: Parameters<
    typeof recordIsolatedNotice
  >[0]["directorJourney"];
};

type Options = {
  noticeOnly: boolean;
  documentRelease: boolean;
  draftIssuance: boolean;
  standardSignature: boolean;
  directorJourney?: {
    complete: () => Promise<void>;
    partial?: (scope: Scope) => Promise<void>;
    replacedCode?: () => Promise<{
      guest: Fixture;
      assertUnchanged: () => Promise<void>;
    }>;
  };
  splitCommitRoles: boolean;
  container: string;
  observer: FixtureSession;
  origin: string;
  proofKeyGeneration: number;
  credentialKeyVersion: number;
  servicePrincipalId: string;
  configure: <T>(load: () => T) => T;
  issue: (family: Family, scenario: string) => Promise<Fixture>;
  issueNotice: (
    family: Family,
    scenario: string,
    serial: boolean,
    mode?: "standard" | "sealed",
  ) => Promise<{
    guests: Fixture[];
    assertLaterSerialInviteDenied?: () => Promise<void>;
    checkReceiptPredecessor?: (priorCommitted: boolean) => Promise<void>;
    raceRollback?: NonNullable<
      Parameters<typeof recordIsolatedNotice>[0]["signatureChecks"]
    >["raceRollback"];
    raceCommit?: NonNullable<
      Parameters<typeof recordIsolatedNotice>[0]["signatureChecks"]
    >["raceCommit"];
    issueNext?: () => Promise<Fixture>;
    assertComplete?: () => Promise<void>;
  }>;
  issueLogout: (family: Family, scenario: string) => Promise<Fixture[]>;
  openTab: Parameters<typeof runIsolatedLogout>[0]["openTab"];
};

async function countComparisons<Value>(
  observer: FixtureSession,
  fixture: Fixture,
  run: () => Promise<Value>,
) {
  const encoded = await observer.row<string>(`
    select to_jsonb(verifier) from opencharter_private.signing_guest_challenges
    where (company_id, id) = (${values(fixture.scope.companyId, fixture.entry.challengeId)});
  `);
  const verifier = Buffer.from(encoded, "base64url");
  const timingSafeEqual = crypto.timingSafeEqual;
  let comparisons = 0;
  try {
    crypto.timingSafeEqual = (left, right) => {
      if (Buffer.isBuffer(right) && right.equals(verifier)) comparisons++;
      return timingSafeEqual(left, right);
    };
    syncBuiltinESMExports();
    const result = await run();
    return { result, comparisons };
  } finally {
    crypto.timingSafeEqual = timingSafeEqual;
    syncBuiltinESMExports();
    verifier.fill(0);
  }
}

async function unavailable(response: Response) {
  requireFixture(
    response.status === 400 &&
      response.headers.getSetCookie().length === 0 &&
      (await response.text()) === '{"error":"Unable to continue."}',
  );
}

function readCounts(observer: FixtureSession, fixture: Fixture) {
  const { companyId, envelopeId, reviewRevisionId, assignmentId } =
    fixture.scope;
  const company = values(companyId);
  const scope = values(companyId, envelopeId, reviewRevisionId, assignmentId);
  const challenge = values(companyId, fixture.entry.challengeId);
  const flow = values(companyId, fixture.entry.flowId);
  const total = (table: string) =>
    `(select count(*) from opencharter_private.${table} where company_id = ${company})`;
  return observer.row<{
    admissions: number;
    preparations: number;
    finishes: number;
    receipts: number;
    sessions: number;
    verifiedFlows: number;
    verifiedEvents: number;
    attempts: number;
    consumed: boolean;
    generation: number;
    retired: boolean;
    retryExpiresAt: number | null;
    charges: string[];
    denials: string[];
  }>(`
    select jsonb_build_object(
      'admissions', ${total("signing_code_verification_admissions")},
      'preparations', ${total("signing_code_verification_preparations")},
      'finishes', ${total("signing_code_verification_finishes")},
      'receipts', ${total("signing_guest_code_receipts")},
      'sessions', ${total("signing_guest_sessions")},
      'verifiedFlows', ${total("signing_verified_guest_flows")},
      'verifiedEvents', (select count(*) from opencharter_private.signing_events
        where company_id = ${company} and event_type = 'verified'),
      'attempts', h.failed_attempts, 'consumed', h.consumed_at is not null,
      'generation', c.generation, 'retired', c.retired_at is not null,
      'retryExpiresAt', c.retry_expires_at_ms,
      'charges', coalesce((select to_jsonb(m.event_ids)
        from opencharter_private.signing_guest_limits as m
        where (m.company_id, m.envelope_id, m.review_revision_id, m.assignment_id) = (${scope})
          and m.budget = 'failure'), '[]'::jsonb),
      'denials', coalesce((select jsonb_agg(r.operation_id order by r.operation_id)
        from opencharter_private.signing_guest_code_receipts as r
        where (r.company_id, r.challenge_id) = (${challenge})
          and r.outcome = 'metered_denial'), '[]'::jsonb))
    from opencharter_private.signing_guest_challenges as h
    cross join opencharter_private.signing_code_entry_current as c
    where (h.company_id, h.id) = (${challenge})
      and (c.company_id, c.flow_id) = (${flow});
  `);
}

async function expectCounts(
  observer: FixtureSession,
  fixture: Fixture,
  expected: {
    admissions: number;
    denials: number;
    sessions: number;
    rotations: number;
  },
) {
  const saved = await readCounts(observer, fixture);
  const { admissions, denials, sessions, rotations } = expected;
  requireFixture(
    saved.admissions === admissions &&
      saved.preparations === denials + sessions &&
      saved.finishes === denials + sessions &&
      saved.receipts === denials + sessions &&
      saved.sessions === sessions &&
      saved.verifiedFlows === sessions &&
      saved.verifiedEvents === sessions &&
      saved.attempts === denials &&
      saved.consumed === (sessions === 1) &&
      saved.retired === Boolean(admissions) &&
      saved.generation === 2 + rotations &&
      saved.charges.length === denials &&
      same([...saved.charges].sort(), saved.denials),
  );
  return saved;
}

async function verifyJournal(observer: FixtureSession, fixture: Fixture) {
  const { scope } = fixture;
  const { assignmentId, reviewRevisionId } = scope;
  const { anchor, entries } = await readIsolatedJournal(observer, scope);
  const events = entries.map(({ event }) => event);
  const verified = events.find(
    (event) =>
      event.type === "verified" &&
      event.principalKind === "recipient" &&
      event.principalId === assignmentId &&
      event.reviewRevisionId === reviewRevisionId,
  );
  requireFixture(
    verified &&
      entries.every(
        ({ event, digest }) => digestSigningEvent(event) === digest,
      ) &&
      verifySigningEventChain(events, anchor),
  );
  requireFixture(
    !verifySigningEventChain(
      events.map((event) =>
        event === verified ? { ...event, evidenceId: randomUUID() } : event,
      ),
      anchor,
    ) &&
      !verifySigningEventChain(
        events.filter((event) => event !== verified),
        anchor,
      ),
  );
  return { anchor, entries };
}

async function checkRetry(
  response: Response,
  fixture: Fixture,
  state: Pending,
  proofs: GuestProofs,
) {
  requireFixture(
    response.status === 200 &&
      response.headers.getSetCookie().length === 0 &&
      response.headers.get("cache-control") === "private, no-store" &&
      response.headers.get("referrer-policy") === "no-referrer",
  );
  const now = Date.now();
  const { tab } = codeEntryReply.parse({
    expiresAt: now,
    tab: await response.json(),
  });
  const { binding, current, live } = state;
  const request = {
    origin: binding.origin,
    flowId: fixture.entry.flowId,
    challengeId: fixture.entry.challengeId,
    cookie: fixture.cookie,
    tab: fixture.tabProof,
  };
  const eligibility = {
    expiresAt: live.authorityExpiresAt,
    challenge: { id: request.challengeId, state: "pending" as const },
  };
  requireFixture(
    tab.flowId === request.flowId && tab.challengeId === request.challengeId,
  );
  for (const command of ["verify", "resend", "logout"] as const) {
    requireFixture(
      proofs.verifyCurrent(
        binding,
        current,
        { ...request, proof: tab.commands[command] },
        command,
        eligibility,
        now,
      ),
    );
  }

  // Check the released continue verifier as a retained source in memory.
  // The fixture installs no successor challenge for this proof check.
  const successor = {
    ...live.challenge,
    challengeId: randomUUID(),
    issuedAt: now,
    expiresAt: current.context.expiresAt,
  };
  const next = proofs.issueCodeEntry(
    binding,
    current,
    successor,
    successor.expiresAt,
    now,
  );
  requireFixture(
    proofs.verifyRetainedContinue(
      binding,
      {
        source: current.context,
        verifier: current.continue,
        resultInvitationId: successor.invitationId,
        resultChallengeId: successor.challengeId,
        firstResultGeneration: next.durable.current.context.generation,
        expiresAt: successor.expiresAt,
      },
      next.durable.current,
      { ...request, proof: tab.commands.continue },
      {
        ...eligibility,
        challenge: { ...eligibility.challenge, id: successor.challengeId },
      },
      now,
    ),
  );
  return tab;
}

type Browser = ReturnType<typeof loadGuestBrowserBoundary>;

export function command(
  browser: Browser,
  origin: string,
  path: string,
  body: object,
  cookie: string,
  tab: string,
  proof: string,
) {
  return browser.readGuestCommand(
    {
      method: "POST",
      authority: new URL(origin).host,
      path: "/signing/guest/" + path,
      redirected: false,
      headers: {
        origin: [origin],
        "content-type": ["application/json"],
        "x-opencharter-csrf": [proof],
        "x-opencharter-guest-tab": [tab],
        cookie: [cookie],
      },
      body: Buffer.from(JSON.stringify(body)),
    },
    Date.now(),
  );
}

async function checkSession(
  response: Response,
  fixture: Fixture,
  projection: NonNullable<Adapter["trace"]["projection"]>,
  browser: Browser,
  verified: ReturnType<GuestProofs["verifiedFlow"]>,
  credentials: ReturnType<typeof loadGuestCredentials>,
) {
  requireFixture(projection.outcome === "session_created");
  const { state, durable } = projection;
  const { session, slot } = state;
  const { origin, flowId } = slot.anchor;
  const now = Date.now();
  const [cookie, clear, ...extra] = response.headers.getSetCookie();
  const attributes = "Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/";
  const name = "__Secure-oc-guest-session-" + flowId;
  const pendingName = "__Secure-oc-guest-pre-" + flowId;
  const bearer = cookie?.slice(name.length + 1).split(";")[0];
  const maxAge = Number(cookie?.split("; Max-Age=")[1]);
  requireFixture(
    response.status === 200 &&
      response.headers.get("cache-control") === "private, no-store" &&
      response.headers.get("referrer-policy") === "no-referrer" &&
      extra.length === 0 &&
      clear === `${pendingName}=; ${attributes}; Max-Age=0` &&
      bearer &&
      cookie === `${name}=${bearer}; ${attributes}; Max-Age=${maxAge}` &&
      Number.isInteger(maxAge) &&
      maxAge >= Math.floor((session.expiresAt - now) / 1000) &&
      maxAge <= Math.floor((session.expiresAt - now) / 1000) + 1,
  );
  requireFixture(
    credentials.verifySession(
      bearer,
      {
        scope: fixture.scope,
        challengeId: fixture.entry.challengeId,
        expiresAt: session.expiresAt,
      },
      session.verifier,
      now,
    ),
  );
  const raw = await response.text();
  const tab = JSON.parse(raw) as {
    flowId: string;
    proof: string;
    commands: { "open-notice": string; logout: string };
  };
  requireFixture(
    tab.flowId === flowId &&
      !raw.includes(bearer) &&
      !raw.includes(session.id) &&
      !raw.includes(projection.claim.operationId),
  );
  for (const action of ["open-notice", "logout"] as const) {
    const input = command(
      browser,
      origin,
      action,
      { flowId },
      `${name}=${bearer}`,
      tab.proof,
      tab.commands[action],
    );
    requireFixture(
      input?.command === (action === "logout" ? "session-logout" : action) &&
        "request" in input &&
        verified.verify(durable, state, input.request, action, Date.now()) &&
        !verified.verify(
          durable,
          state,
          { ...input.request, tab: fixture.tabProof },
          action,
          Date.now(),
        ),
    );
    const other = action === "logout" ? "open-notice" : "logout";
    requireFixture(
      !verified.verify(
        durable,
        state,
        { ...input.request, proof: tab.commands[other] },
        action,
        Date.now(),
      ),
    );
  }
  return {
    ...tab,
    cookie: `${name}=${bearer}`,
    sessionId: session.id,
    verificationOperationId: projection.claim.operationId,
  };
}

export async function runIsolatedVerification(options: Options) {
  const {
    container,
    observer,
    origin,
    credentialKeyVersion,
    proofKeyGeneration,
    servicePrincipalId,
    configure,
  } = options;
  const browser = configure(() =>
    loadGuestBrowserBoundary({ origin, keyVersion: credentialKeyVersion }),
  );
  let scenario = "signer retry";
  let trace: Adapter["trace"] | undefined;

  async function setup(family: Family, name: string, supplied?: Fixture) {
    scenario = name;
    trace = undefined;
    const fixture = supplied ?? (await options.issue(family, name));
    const configuration = {
      companyId: fixture.scope.companyId,
      origin,
      proofKeyGeneration,
      credentialKeyVersion,
      loginRole: options.splitCommitRoles ? guestCommitLogin : "postgres",
    };
    const now = Date.now();
    const settings = {
      ...configuration,
      purpose: fixture.scope.purpose,
      servicePrincipalId,
      authorityExpiresAt: Math.min(now + 60_000, fixture.bundleExpiresAt - 1),
      splitCommitRoles: options.splitCommitRoles,
      bindSerial: fixture.bindSerial,
    };
    requireFixture(
      now < settings.authorityExpiresAt &&
        settings.authorityExpiresAt < fixture.bundleExpiresAt,
    );
    const credentials = configure(() =>
      loadGuestCredentials(credentialKeyVersion),
    );
    const proofs = configure(() =>
      loadGuestProofs({
        companyId: settings.companyId,
        origin,
        keyGeneration: proofKeyGeneration,
      }),
    );

    const verified = configure(() => proofs.verifiedFlow(credentialKeyVersion));

    async function verify(
      entry: Entry,
      equal: boolean,
      controls: Controls & { expireRecovery?: boolean } = {},
      proof = entry.commands.verify,
    ) {
      if (controls.loseCommit) {
        await observer.tag(
          `
          insert into signing_receipt_recovery.workload (company_id, guest_login)
          values (${values(settings.companyId, settings.loginRole)})
          on conflict (guest_login) do update set company_id = excluded.company_id;
        `,
          "INSERT 0 1",
        );
      }
      let clockOffset = 0;
      const isolated = isolatedVerificationAdapter(
        container,
        observer,
        settings,
        {
          ...controls,
          afterRecoveryRead() {
            if (controls.expireRecovery) clockOffset = 12_000;
          },
        },
      );
      trace = isolated.trace;
      const worker = configure(() =>
        loadGuestVerificationWorker(configuration, isolated.adapter),
      );
      const { flowId, challengeId } = entry;
      const code = equal
        ? fixture.code
        : (fixture.code.startsWith("0") ? "1" : "0") + fixture.code.slice(1);
      const input = command(
        browser,
        origin,
        "verify",
        { flowId, challengeId, code },
        `__Secure-oc-guest-pre-${flowId}=${fixture.cookie}`,
        fixture.tabProof,
        proof,
      );
      trace.phase = "command admission";
      requireFixture(input?.command === "verify");
      const { result: response, comparisons } = await countComparisons(
        observer,
        fixture,
        () =>
          respondToGuestVerification(
            input,
            {
              trustedNow: () => Date.now() + clockOffset,
              requestExpiresAt: Date.now() + 12_000,
              signal: new AbortController().signal,
            },
            worker,
          ),
      );
      return { response, isolated, comparisons };
    }
    return { fixture, verify, credentials, proofs, verified, settings };
  }

  const baseline = { admissions: 0, denials: 0, sessions: 0, rotations: 0 };
  try {
    if (options.noticeOnly) {
      async function recordNotice(
        family: Family,
        name: string,
        supplied: Fixture,
        previousConsent?: PendingConsent,
        draftTest?: Parameters<typeof recordIsolatedNotice>[0]["draftTest"],
        signatureChecks?: Parameters<
          typeof recordIsolatedNotice
        >[0]["signatureChecks"],
      ) {
        const guest = await setup(family, name, supplied);
        const { fixture, settings } = guest;
        const result = await guest.verify(fixture.entry, true);
        const projection = result.isolated.trace.projection;
        requireFixture(projection?.outcome === "session_created");
        const tab = await checkSession(
          result.response,
          fixture,
          projection,
          browser,
          guest.verified,
          guest.credentials,
        );
        await fixture.directorJourney?.assertPending();
        fixture.registerSerialSession?.(
          tab.sessionId,
          settings.authorityExpiresAt,
        );
        const input = command(
          browser,
          origin,
          "open-notice",
          { flowId: tab.flowId },
          tab.cookie,
          tab.proof,
          tab.commands["open-notice"],
        );
        requireFixture(input?.command === "open-notice");
        return recordIsolatedNotice({
          ...settings,
          container,
          observer,
          scope: fixture.scope,
          flowId: tab.flowId,
          sessionId: tab.sessionId,
          verificationOperationId: tab.verificationOperationId,
          request: input.request,
          verified: guest.verified,
          previousConsent,
          documentRelease: options.documentRelease,
          draftTest,
          signatureDrawing: fixture.signatureDrawing,
          directorJourney: fixture.directorJourney,
          signatureChecks,
          configure,
          admitDraft: (path, proof, body) =>
            command(browser, origin, path, body, tab.cookie, tab.proof, proof),
          admitDocument:
            draftTest === "signature" ||
            (!draftTest && (family === "viewer" || previousConsent))
              ? (selection, proof) =>
                  command(
                    browser,
                    origin,
                    selection.command,
                    { flowId: tab.flowId, ordinal: selection.ordinal },
                    tab.cookie,
                    tab.proof,
                    proof,
                  )
              : undefined,
          readJournal: (db) => verifyJournal(db, fixture),
        });
      }

      async function parallelSignerNotices(
        name: string,
        mode: "standard" | "sealed",
      ) {
        scenario = name;
        const parallel = await options.issueNotice("signer", name, false, mode);
        requireFixture(parallel.guests.length === 2);
        const [first, second] = parallel.guests;
        requireFixture(
          first.scope.companyId === second.scope.companyId &&
            first.scope.envelopeId === second.scope.envelopeId &&
            first.scope.reviewRevisionId === second.scope.reviewRevisionId &&
            first.scope.assignmentId !== second.scope.assignmentId &&
            first.entry.flowId !== second.entry.flowId &&
            first.entry.challengeId !== second.entry.challengeId,
        );
        const firstConsent = await recordNotice("signer", name, first);
        requireFixture(firstConsent);
        const secondConsent = await recordNotice(
          "signer",
          name,
          second,
          firstConsent,
        );
        requireFixture(secondConsent);
      }

      if (options.standardSignature) {
        if (!options.directorJourney) {
          const name = "signer committed standard signature";
          scenario = name;
          const { guests } = await options.issueNotice("signer", name, false);
          requireFixture(guests.length === 2);
          for (const guest of guests) {
            requireFixture(
              await recordNotice("signer", name, guest, undefined, "signature"),
            );
          }
          const other = "other tenant committed standard signature";
          scenario = other;
          const otherReview = await options.issueNotice("signer", other, false);
          requireFixture(
            await recordNotice(
              "signer",
              other,
              otherReview.guests[0],
              undefined,
              "signature",
            ),
          );
        }
        const serialName = options.directorJourney
          ? "two required directors"
          : "receipt serial";
        scenario = serialName;
        const serial = await options.issueNotice("signer", serialName, true);
        requireFixture(
          serial.assertLaterSerialInviteDenied &&
            serial.checkReceiptPredecessor &&
            serial.raceRollback &&
            serial.raceCommit &&
            serial.issueNext &&
            serial.assertComplete,
        );
        await serial.assertLaterSerialInviteDenied();
        await serial.checkReceiptPredecessor(false);
        const recoveries: (() => Promise<void>)[] = [];
        requireFixture(
          await recordNotice(
            "signer",
            serialName,
            serial.guests[0],
            undefined,
            "signature",
            {
              beforeSignature: serial.assertLaterSerialInviteDenied,
              raceRollback: serial.raceRollback,
              raceCommit: serial.raceCommit,
              keepRecovery: (recover) => recoveries.push(recover),
            },
          ),
        );
        await serial.checkReceiptPredecessor(true);
        await options.directorJourney?.partial?.(serial.guests[0].scope);
        const next = await serial.issueNext();
        if (options.directorJourney) {
          const second = await setup("signer", serialName, next);
          const before = await readCounts(observer, next);
          const crossed = {
            ...next.entry,
            challengeId: serial.guests[0].entry.challengeId,
          };
          await unavailable((await second.verify(crossed, true)).response);
          requireFixture(same(await readCounts(observer, next), before));
          await next.directorJourney?.assertPending();
        }
        requireFixture(
          next.entry.flowId !== serial.guests[0].entry.flowId &&
            next.entry.challengeId !== serial.guests[0].entry.challengeId &&
            next.scope.assignmentId !== serial.guests[0].scope.assignmentId,
        );
        requireFixture(
          await recordNotice(
            "signer",
            serialName,
            next,
            undefined,
            "signature",
          ),
        );
        await serial.assertComplete();
        requireFixture(recoveries.length === 1);
        await recoveries[0]();
        for (const signed of [serial.guests[0], next]) {
          const guest = await setup("signer", serialName, signed);
          const before = await readCounts(observer, signed);
          await unavailable((await guest.verify(signed.entry, true)).response);
          requireFixture(same(await readCounts(observer, signed), before));
        }
        if (options.directorJourney) {
          await options.directorJourney.complete();
          const replaced = await options.directorJourney.replacedCode?.();
          if (replaced) {
            const { guest: retired, assertUnchanged } = replaced;
            const subject = await setup(
              "signer",
              "retired director code",
              retired,
            );
            const before = await readCounts(observer, retired);
            const { response } = await subject.verify(retired.entry, true);
            await unavailable(response);
            requireFixture(same(await readCounts(observer, retired), before));
            await assertUnchanged();
            process.stdout.write(
              "Both required directors committed exact checked views and signatures while the Governance approval remained pending.\n",
            );
          }
        } else {
          process.stdout.write(
            "Committed both ordered signer journeys under split guest roles and verified rollback, the complete T231 prefix, receipt recovery, parallel cases and director contact.\n",
          );
        }
        return;
      }

      if (options.splitCommitRoles) {
        const signer = "signer split commit";
        const signing = await options.issueNotice("signer", signer, false);
        requireFixture(signing.guests.length === 2);
        requireFixture(await recordNotice("signer", signer, signing.guests[0]));
        const viewer = "viewer split commit";
        const viewing = await options.issueNotice("viewer", viewer, false);
        requireFixture(viewing.guests.length === 1);
        await recordNotice("viewer", viewer, viewing.guests[0]);
        process.stdout.write(
          "Verified consent, document preparation and release with a separate execute-only guest login.\n",
        );
        return;
      }

      if (options.draftIssuance) {
        const name = "signer committed draft";
        const { guests } = await options.issueNotice("signer", name, false);
        requireFixture(guests.length === 2);
        const first = await recordNotice(
          "signer",
          name,
          guests[0],
          undefined,
          "complete",
        );
        requireFixture(first);
        await recordNotice("signer", name, guests[1], first, "edit");
        const lostName = "signer lost draft reply";
        const lost = await options.issueNotice("signer", lostName, false);
        requireFixture(lost.guests.length === 2);
        const lostConsent = await recordNotice(
          "signer",
          lostName,
          lost.guests[0],
          undefined,
          "lost-reply",
        );
        requireFixture(lostConsent);
        await recordNotice(
          "signer",
          lostName,
          lost.guests[1],
          lostConsent,
          "replace",
        );

        const terminalName = "cancelled and revoked drafts";
        const terminal = await options.issueNotice(
          "signer",
          terminalName,
          false,
        );
        requireFixture(terminal.guests.length === 2);
        const cancelled = await recordNotice(
          "signer",
          terminalName,
          terminal.guests[0],
          undefined,
          "cancel",
        );
        requireFixture(cancelled);
        await recordNotice(
          "signer",
          terminalName,
          terminal.guests[1],
          cancelled,
          "revoke",
        );

        const otherName = "other tenant lost draft reply";
        const other = await options.issueNotice("signer", otherName, false);
        requireFixture(other.guests.length === 2);
        await recordNotice(
          "signer",
          otherName,
          other.guests[0],
          undefined,
          "lost-reply",
        );

        const sealedName = "sealed draft denial";
        const sealed = await options.issueNotice(
          "signer",
          sealedName,
          false,
          "sealed",
        );
        requireFixture(sealed.guests.length === 2);
        await recordNotice(
          "signer",
          sealedName,
          sealed.guests[0],
          undefined,
          "denied",
        );
        const viewerName = "viewer draft denial";
        const viewer = await options.issueNotice("viewer", viewerName, false);
        requireFixture(viewer.guests.length === 1);
        await recordNotice(
          "viewer",
          viewerName,
          viewer.guests[0],
          undefined,
          "denied",
        );
        process.stdout.write(
          "Verified committed standard draft progression, exact confirmation, and sealed and viewer denial.\n",
        );
        return;
      }

      if (options.documentRelease) {
        await parallelSignerNotices("signer committed release", "standard");
        await parallelSignerNotices(
          "sealed signer committed release",
          "sealed",
        );
      } else {
        await parallelSignerNotices("signer committed notice", "standard");
        const serialName = "serial signer committed notice";
        const serial = await options.issueNotice("signer", serialName, true);
        requireFixture(
          serial.guests.length === 1 && serial.assertLaterSerialInviteDenied,
        );
        const serialConsent = await recordNotice(
          "signer",
          serialName,
          serial.guests[0],
        );
        requireFixture(serialConsent);
        await serial.assertLaterSerialInviteDenied();
      }

      const viewerName = options.documentRelease
        ? "viewer committed release"
        : "viewer committed notice";
      const viewer = await options.issueNotice("viewer", viewerName, false);
      requireFixture(viewer.guests.length === 1);
      await recordNotice("viewer", viewerName, viewer.guests[0]);
      process.stdout.write(
        options.documentRelease
          ? "Verified committed standard signer preview, viewer download and sealed signer ciphertext with single-use release receipts.\n"
          : "Verified separate electronic consents on one parallel review, serial predecessor and viewer denial, and receipt and journal rollback at late commit.\n",
      );
      return;
    }

    const signer = await setup("signer", "signer retry");
    await unavailable(
      (
        await signer.verify(
          signer.fixture.entry,
          false,
          {},
          signer.fixture.entry.commands.resend,
        )
      ).response,
    );
    await expectCounts(observer, signer.fixture, baseline);
    const first = await signer.verify(signer.fixture.entry, false);
    const denial = first.isolated.trace.projection;
    requireFixture(denial?.outcome === "metered_denial");
    const retry = await checkRetry(
      first.response,
      signer.fixture,
      denial.state,
      signer.proofs,
    );
    const afterDenial = await expectCounts(observer, signer.fixture, {
      ...baseline,
      admissions: 1,
      denials: 1,
      rotations: 1,
    });
    requireFixture(
      afterDenial.retryExpiresAt === denial.state.current.context.expiresAt &&
        afterDenial.retryExpiresAt === signer.settings.authorityExpiresAt &&
        afterDenial.retryExpiresAt < signer.fixture.bundleExpiresAt &&
        same(afterDenial.charges, [denial.claim.operationId]),
    );
    await unavailable(
      (await signer.verify(signer.fixture.entry, true)).response,
    );
    requireFixture(
      same(await readCounts(observer, signer.fixture), afterDenial),
    );

    const signed = await signer.verify(retry, true);
    const signedState = signed.isolated.trace.projection;
    requireFixture(signedState?.outcome === "session_created");
    requireFixture(
      signedState.state.slot.source.expiresAt === afterDenial.retryExpiresAt &&
        signedState.state.slot.source.generation === 3,
    );
    await checkSession(
      signed.response,
      signer.fixture,
      signedState,
      browser,
      signer.verified,
      signer.credentials,
    );
    await expectCounts(observer, signer.fixture, {
      admissions: 2,
      denials: 1,
      sessions: 1,
      rotations: 1,
    });
    await verifyJournal(observer, signer.fixture);

    const viewer = await setup("viewer", "viewer success");
    let responded = false;
    let observedTentative = false;
    const viewed = await viewer
      .verify(viewer.fixture.entry, true, {
        async beforeCommit() {
          await expectCounts(observer, viewer.fixture, {
            ...baseline,
            admissions: 1,
          });
          requireFixture(!responded);
          observedTentative = true;
        },
      })
      .then((result) => {
        responded = true;
        return result;
      });
    requireFixture(observedTentative && viewed.isolated.trace.projection);
    await checkSession(
      viewed.response,
      viewer.fixture,
      viewed.isolated.trace.projection,
      browser,
      viewer.verified,
      viewer.credentials,
    );
    await expectCounts(observer, viewer.fixture, {
      ...baseline,
      admissions: 1,
      sessions: 1,
    });
    await verifyJournal(observer, viewer.fixture);

    const exhausted = await setup("viewer", "exhausted attempts");
    let entry = exhausted.fixture.entry;
    for (let attempts = 1; attempts <= 5; attempts++) {
      const result = await exhausted.verify(entry, false);
      requireFixture(
        result.isolated.trace.outcome === "unequal" &&
          result.isolated.trace.committed,
      );
      if (attempts < 5) {
        const projection = result.isolated.trace.projection;
        requireFixture(projection?.outcome === "metered_denial");
        entry = await checkRetry(
          result.response,
          exhausted.fixture,
          projection.state,
          exhausted.proofs,
        );
      } else {
        await unavailable(result.response);
      }
      await expectCounts(observer, exhausted.fixture, {
        ...baseline,
        admissions: attempts,
        denials: attempts,
        rotations: Math.min(attempts, 4),
      });
    }
    const exhaustedCounts = await readCounts(observer, exhausted.fixture);
    await unavailable((await exhausted.verify(entry, true)).response);
    requireFixture(
      same(await readCounts(observer, exhausted.fixture), exhaustedCounts),
    );

    const changed = await setup("signer", "changed authority");
    const stale = await changed.verify(changed.fixture.entry, false, {
      expectPrepareDenial: true,
      async afterAdmission() {
        const { companyId, envelopeId, reviewRevisionId } =
          changed.fixture.scope;
        await observer.tag(
          `
          update public.memberships as m set updated_at = clock_timestamp()
          from opencharter_private.signing_review_terms as t
          where (m.company_id, m.id) = (t.company_id, t.reviewer_membership_id)
            and (t.company_id, t.envelope_id, t.review_revision_id) =
              (${values(companyId, envelopeId, reviewRevisionId)});
        `,
          "UPDATE 1",
        );
      },
    });
    await unavailable(stale.response);
    requireFixture(
      stale.isolated.trace.phase === "authority rejected" &&
        !stale.isolated.trace.outcome,
    );
    await expectCounts(observer, changed.fixture, {
      ...baseline,
      admissions: 1,
    });

    const rollback = await setup("signer", "forced rollback");
    const rolled = await rollback.verify(rollback.fixture.entry, false, {
      rollBack: true,
    });
    await unavailable(rolled.response);
    requireFixture(
      rolled.isolated.trace.outcome === "unequal" &&
        !rolled.isolated.trace.committed,
    );
    await rolled.isolated.denyDuplicate();
    await unavailable(
      (await rollback.verify(rollback.fixture.entry, false)).response,
    );
    await expectCounts(observer, rollback.fixture, {
      ...baseline,
      admissions: 1,
    });

    const lostCommits = [
      {
        name: "lost session commit",
        family: "signer",
        equal: true,
        loseCommit: "acknowledgement",
      },
      {
        name: "lost denial commit",
        family: "viewer",
        equal: false,
        loseCommit: "readiness",
      },
      {
        name: "lost receipt recovery",
        family: "viewer",
        equal: true,
        loseCommit: "acknowledgement",
        recoveryFault: "lost",
      },
      {
        name: "expired receipt recovery",
        family: "signer",
        equal: true,
        loseCommit: "readiness",
        expireRecovery: true,
      },
      {
        name: "crossed receipt recovery",
        family: "viewer",
        equal: false,
        loseCommit: "acknowledgement",
        recoveryFault: "crossed",
      },
    ] as const;
    for (const { name, family, equal, ...controls } of lostCommits) {
      const lost = await setup(family, name);
      const expectedRecovery = equal ? "session_created" : "metered_denial";
      const result = await lost.verify(lost.fixture.entry, equal, {
        ...controls,
        expectedRecovery,
      });
      await unavailable(result.response);
      const { claim, physical, committed, projection } = result.isolated.trace;
      const resolved =
        name === "lost session commit" || name === "lost denial commit";
      requireFixture(
        committed &&
          claim &&
          physical &&
          !projection &&
          result.comparisons === 1 &&
          result.isolated.trace.recoveryReads === 1 &&
          result.isolated.trace.recoveryRow ===
            (name === "crossed receipt recovery" ? "absent" : "matched") &&
          result.isolated.trace.recoveryAck ===
            (resolved
              ? "confirmed"
              : name === "lost receipt recovery"
                ? "lost"
                : undefined) &&
          result.isolated.trace.originalAck ===
            (controls.loseCommit === "readiness" ? "tag-only" : "lost"),
      );
      const saved = await result.isolated.observe(claim);
      requireFixture(
        same(saved.claim, claim) &&
          same(saved.transaction, physical) &&
          saved.outcome === expectedRecovery,
      );
      const replay = await lost.verify(lost.fixture.entry, equal);
      await unavailable(replay.response);
      requireFixture(
        replay.comparisons === 0 && !replay.isolated.trace.recoveryReads,
      );
      await expectCounts(observer, lost.fixture, {
        admissions: 1,
        denials: equal ? 0 : 1,
        sessions: equal ? 1 : 0,
        rotations: equal ? 0 : 1,
      });
      if (equal) await verifyJournal(observer, lost.fixture);
    }
  } catch (error) {
    const location =
      error instanceof Error
        ? error.stack
            ?.match(/isolated-(?:exchange|notice-review)\.ts:\d+:\d+/g)
            ?.slice(0, 2)
        : undefined;
    const sqlState = fixtureSqlState(error);
    process.stderr.write(
      `Signing invitation claim race: Guest verification failed at ${scenario} (${trace?.phase ?? "issuance"}).\n`,
    );
    if (location) process.stderr.write(location.join(" ") + "\n");
    if (sqlState)
      process.stderr.write("Guest verification SQLSTATE " + sqlState + "\n");
    throw new Error("Isolated guest verification failed.", { cause: error });
  }
  process.stdout.write(
    "Guest verification matched committed signer and viewer sessions, shorter retries, browser commands and journal evidence. Uncertain commits used one scoped historical read on a fresh primary and released the same unavailable reply.\n",
  );

  await runIsolatedLogout({
    ...options,
    browser,
    admit: command,
    issue: options.issueLogout,
    async rotate(fixture) {
      const family = fixture.scope.purpose === "sign" ? "signer" : "viewer";
      const guest = await setup(family, "logout retry", fixture);
      const result = await guest.verify(fixture.entry, false);
      const projection = result.isolated.trace.projection;
      requireFixture(projection?.outcome === "metered_denial");
      return checkRetry(
        result.response,
        fixture,
        projection.state,
        guest.proofs,
      );
    },
    async verify(fixture, entry) {
      const family = fixture.scope.purpose === "sign" ? "signer" : "viewer";
      const guest = await setup(family, "logout session", fixture);
      const result = await guest.verify(entry, true);
      const projection = result.isolated.trace.projection;
      requireFixture(projection?.outcome === "session_created");
      return checkSession(
        result.response,
        fixture,
        projection,
        browser,
        guest.verified,
        guest.credentials,
      );
    },
  });
}
