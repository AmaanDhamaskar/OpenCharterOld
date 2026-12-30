// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { respondToPendingGuestLogout } from "../guest-browser/pending-logout-response.ts";
import { loadPendingGuestLogoutWorker } from "../guest-browser/pending-logout-worker.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { active, durable } from "../guest-proofs/verified-contracts.ts";
import { loadGuestCodeContinuationWorker } from "../guest-redemption/continuation.ts";
import { codeEntryReply } from "../guest-redemption/contracts.ts";
import { isolatedContinuationAdapter } from "../guest-redemption/isolated-continuation-adapter.ts";
import {
  fixtureSqlState,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import { respondToGuestCodeContinuation } from "../guest-redemption/response.ts";
import { isolatedLogoutAdapter } from "./isolated-logout-adapter.ts";
import type { LogoutConfiguration } from "./logout-contracts.ts";
import { respondToGuestLogout } from "./logout-response.ts";
import { loadGuestLogoutWorker } from "./logout-worker.ts";
import type { command, Fixture } from "./isolated-exchange.ts";

type Family = "signer" | "viewer";
type Start = {
  flowId: string;
  proof: string;
  cookie: string;
  commands: { logout: string };
};
type Verified = Start & {
  sessionId: string;
  verificationOperationId: string;
  commands: { "open-notice": string; logout: string };
};
type VerifiedStage = {
  stage: "verified";
  sessionId: string;
  verificationOperationId: string;
};
type StartStage = { stage: "start" };
type CodeStage = { stage: "code"; challengeId: string };
type Stage = StartStage | CodeStage | VerifiedStage;
type Target = {
  companyId: string;
  purpose: "sign" | "view";
  flowId: string;
  cookie: string;
  tab: string;
  proof: string;
} & Stage;

type Options = {
  container: string;
  observer: FixtureSession;
  origin: string;
  proofKeyGeneration: number;
  credentialKeyVersion: number;
  servicePrincipalId: string;
  configure: <T>(load: () => T) => T;
  browser: Parameters<typeof command>[0];
  admit: typeof command;
  openTab: (companyId: string, family: Family) => Promise<Start>;
  issue: (family: Family, scenario: string) => Promise<Fixture[]>;
  rotate: (fixture: Fixture) => Promise<Fixture["entry"]>;
  verify: (fixture: Fixture, entry: Fixture["entry"]) => Promise<Verified>;
};

const history = [
  "signing_guest_invitations",
  "signing_guest_code_flows",
  "signing_guest_code_receipts",
  "signing_code_verification_preparations",
  "signing_code_verification_finishes",
  "signing_guest_limits",
  "signing_initial_code_work",
  "signing_invitation_dispatch_attempts",
  "signing_code_dispatch_attempts",
  "signing_dispatch_identities",
  "signing_verified_guest_flows",
  "signing_guest_start_logout_pending",
  "signing_events",
  "signing_envelopes",
  "signing_envelope_recipients",
];

// The observer compares full rows. Only the expected changes on the selected
// flow are masked for the post-commit comparison. Keep verifiers inside SQL.
function snapshot(observer: FixtureSession, target: Target, mask = false) {
  function rows(table: string, project = "to_jsonb(entry)", filter = "true") {
    return `(
      select md5(coalesce(jsonb_agg(row_data order by row_data::text)::text, ''))
      from (select ${project} as row_data from opencharter_private.${table} as entry
        where company_id = ${values(target.companyId)} and ${filter}) as scoped
    )`;
  }
  function ignore(column: string, name: string, id: string) {
    return `case when ${column} = ${values(id)} then to_jsonb(entry) - '${name}'
      else to_jsonb(entry) end`;
  }
  const preserved = [
    ...history.map((table) => rows(table)),
    rows(
      "signing_code_entry_current",
      mask && target.stage === "code"
        ? `case when flow_id = ${values(target.flowId)} then to_jsonb(entry) - array['retired_at', 'change_transaction_id']
          else to_jsonb(entry) end`
        : undefined,
    ),
    rows(
      "signing_guest_starts",
      undefined,
      mask && target.stage === "start"
        ? `flow_id <> ${values(target.flowId)}`
        : undefined,
    ),
    rows(
      "signing_guest_challenges",
      mask && target.stage === "code"
        ? ignore("id", "revoked_at", target.challengeId)
        : undefined,
    ),
    rows(
      "signing_guest_sessions",
      mask && target.stage === "verified"
        ? ignore("id", "revoked_at", target.sessionId)
        : undefined,
    ),
    rows(
      "signing_code_verification_admissions",
      mask && target.stage === "verified"
        ? ignore("operation_id", "invalidated", target.verificationOperationId)
        : undefined,
    ),
  ];
  return observer.row<string[]>(`select jsonb_build_array(${preserved});`);
}

function revoked(observer: FixtureSession, target: Target) {
  const flow = values(target.companyId, target.flowId);
  if (target.stage === "start") {
    return observer.row<boolean>(`select to_jsonb(not exists (
      select 1 from opencharter_private.signing_guest_starts
      where (company_id, flow_id) = (${flow})));`);
  }
  if (target.stage === "code") {
    return observer.row<boolean>(`select to_jsonb(h.revoked_at is not null
      and c.retired_at is not null and c.pending is null)
      from opencharter_private.signing_guest_challenges as h
      join opencharter_private.signing_guest_code_flows as f
        on (f.company_id, f.challenge_id) = (h.company_id, h.id)
      join opencharter_private.signing_code_entry_current as c
        on (c.company_id, c.flow_id) = (f.company_id, f.flow_id)
      where (f.company_id, f.flow_id, h.id) = (${flow}, ${values(target.challengeId)});`);
  }
  return observer.row<boolean>(`select to_jsonb(s.revoked_at is not null and a.invalidated)
    from opencharter_private.signing_guest_sessions as s
    join opencharter_private.signing_verified_guest_flows as f
      on (f.company_id, f.session_id) = (s.company_id, s.id)
    join opencharter_private.signing_code_verification_admissions as a
      on (a.company_id, a.flow_id, a.operation_id) = (f.company_id, f.flow_id, f.operation_id)
    where (f.company_id, f.flow_id, s.id, a.operation_id) =
      (${flow}, ${values(target.sessionId, target.verificationOperationId)});`);
}

function pendingCookie(flowId: string, cookie: string) {
  return `__Secure-oc-guest-pre-${flowId}=${cookie}`;
}

function checkHeaders(response: Response) {
  requireFixture(
    response.headers.get("cache-control") === "private, no-store" &&
      response.headers.get("referrer-policy") === "no-referrer" &&
      response.headers.get("x-content-type-options") === "nosniff" &&
      response.headers.get("content-security-policy") ===
        "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'",
  );
}

async function denied(response: Response) {
  checkHeaders(response);
  requireFixture(
    response.status === 400 &&
      response.headers.getSetCookie().length === 0 &&
      (await response.text()) === '{"error":"Unable to continue."}',
  );
}

async function confirmed(response: Response, flowId: string) {
  checkHeaders(response);
  const attributes =
    "=; Secure; HttpOnly; SameSite=Strict; Path=/signing/guest/; Max-Age=0";
  requireFixture(
    response.status === 204 &&
      (await response.text()) === "" &&
      same(response.headers.getSetCookie(), [
        "__Secure-oc-guest-session-" + flowId + attributes,
        "__Secure-oc-guest-pre-" + flowId + attributes,
      ]),
  );
}

async function dispatchProbe(
  observer: FixtureSession,
  target: Target,
  outcome: "rollback" | "commit" | "fenced",
) {
  const flow = values(target.companyId, target.flowId);
  // An expired deadline would give the same denial as revocation.
  requireFixture(
    await observer.row(`
    select to_jsonb(w.dispatch_deadline > clock_timestamp() + interval '1 second')
    from opencharter_private.signing_initial_code_work as w
    join opencharter_private.signing_guest_code_flows as f
      on (f.company_id, f.code_operation_id) = (w.company_id, w.operation_id)
    where (f.company_id, f.flow_id) = (${flow});
  `),
  );
  const query = `
    select to_jsonb(d.dispatch_transaction_id::text = pg_current_xact_id()::text)
    from opencharter_private.signing_initial_code_work as w
    join opencharter_private.signing_guest_code_flows as f
      on (f.company_id, f.code_operation_id) = (w.company_id, w.operation_id)
    cross join lateral opencharter_private.record_initial_signing_code_dispatch(
      w.company_id, w.operation_id, w.issuance_command_id, w.challenge_id, f.flow_id,
      w.service_principal_id, w.worker_instance_id, w.custody_owner_id,
      w.fence, w.generation, w.dispatch_deadline, ${values(randomUUID())}) as d
    where (f.company_id, f.flow_id) = (${flow});
  `;
  await observer.tag("begin;", "BEGIN");
  let commit = false;
  try {
    if (outcome === "fenced") {
      await observer.denied(query);
    } else {
      requireFixture(await observer.row(query));
      commit = outcome === "commit";
    }
  } finally {
    if (commit) await observer.tag("commit;", "COMMIT");
    else await observer.tag("rollback;", "ROLLBACK");
  }
}

export async function runIsolatedLogout(options: Options) {
  const {
    origin,
    proofKeyGeneration,
    credentialKeyVersion,
    servicePrincipalId,
    container,
    observer,
    configure,
    browser,
    admit,
  } = options;
  let phase = "fixture setup";
  let trace: ReturnType<typeof isolatedLogoutAdapter>["trace"] | undefined;

  function configuration(target: Target): LogoutConfiguration {
    return {
      companyId: target.companyId,
      purpose: target.purpose,
      origin,
      proofKeyGeneration,
      credentialKeyVersion,
      servicePrincipalId,
      authorityExpiresAt: Date.now() + 90_000,
      loginRole: "postgres",
      executionRole: "postgres",
    };
  }

  function logoutHandoff(target: Target, cookies = target.cookie) {
    const { flowId, tab, proof } = target;
    const body =
      target.stage === "verified"
        ? { flowId }
        : {
            flowId,
            challengeId: target.stage === "start" ? null : target.challengeId,
          };
    const input = admit(browser, origin, "logout", body, cookies, tab, proof);
    requireFixture(
      input?.command ===
        (target.stage === "verified" ? "session-logout" : "logout"),
    );
    return input;
  }

  async function exchange(
    target: Target,
    input = logoutHandoff(target),
    outcome: "confirmed" | "denied" | "rollback" | "lost" = "confirmed",
  ) {
    const before = await snapshot(observer, target);
    const expectedCommit = outcome === "confirmed" || outcome === "lost";
    const expectedFinish = outcome !== "denied";
    const preserved = expectedCommit
      ? await snapshot(observer, target, true)
      : before;
    if (expectedFinish) requireFixture(!(await revoked(observer, target)));
    let responded = false;
    let observedTentative = false;
    const isolated = isolatedLogoutAdapter(container, observer, {
      fault: outcome === "rollback" || outcome === "lost" ? outcome : undefined,
      async beforeCommit() {
        requireFixture(
          same(await snapshot(observer, target), before) && !responded,
        );
        observedTentative = true;
      },
    });
    trace = isolated.trace;
    const request = {
      trustedNow: Date.now,
      requestExpiresAt: Date.now() + 12_000,
      signal: new AbortController().signal,
    };
    const settings = configuration(target);
    const response = await (
      target.stage === "verified"
        ? respondToGuestLogout(
            input,
            request,
            configure(() => loadGuestLogoutWorker(settings, isolated.verified)),
          )
        : respondToPendingGuestLogout(
            input,
            request,
            configure(() =>
              loadPendingGuestLogoutWorker(settings, isolated.pending),
            ),
          )
    ).then((result) => {
      responded = true;
      return result;
    });
    requireFixture(
      trace.finished === expectedFinish &&
        observedTentative === expectedFinish &&
        trace.committed === expectedCommit,
    );
    if (expectedCommit) requireFixture(await revoked(observer, target));
    requireFixture(
      same(await snapshot(observer, target, expectedCommit), preserved),
    );
    if (outcome === "confirmed") await confirmed(response, target.flowId);
    else await denied(response);
  }

  async function usable(
    target: Target & { stage: "verified" },
    openNotice: string,
  ) {
    const input = admit(
      browser,
      origin,
      "open-notice",
      { flowId: target.flowId },
      target.cookie,
      target.tab,
      openNotice,
    );
    requireFixture(input?.command === "open-notice");
    const settings = configuration(target);
    const proofs = configure(() =>
      loadGuestProofs({
        companyId: target.companyId,
        origin,
        keyGeneration: proofKeyGeneration,
      }).verifiedFlow(credentialKeyVersion),
    );
    await observer.tag("begin;", "BEGIN");
    try {
      const args = values(
        target.companyId,
        origin,
        proofKeyGeneration,
        target.flowId,
        credentialKeyVersion,
        servicePrincipalId,
        target.purpose,
        "open-notice",
        target.sessionId,
        settings.authorityExpiresAt,
      );
      const projection = await observer.row<{
        state: unknown;
        durable: unknown;
      }>(`
        select opencharter_private.lock_verified_signing_guest_session(${args});
      `);
      const state = active.parse(projection.state);
      return (
        state.slot.operationId === target.verificationOperationId &&
        state.session.id === target.sessionId &&
        proofs.verify(
          durable.parse(projection.durable),
          state,
          input.request,
          "open-notice",
          Date.now(),
        )
      );
    } catch (error) {
      if (fixtureSqlState(error) === "42501") return false;
      throw error;
    } finally {
      await observer.tag("rollback;", "ROLLBACK");
    }
  }

  async function continueCode(fixture: Fixture) {
    const { flowId, challengeId } = fixture.entry;
    const input = admit(
      browser,
      origin,
      "continue",
      { flowId, sourceChallengeId: null, sequence: 1 },
      pendingCookie(flowId, fixture.cookie),
      fixture.tabProof,
      fixture.continueProof,
    );
    requireFixture(input?.command === "continue");
    const isolated = isolatedContinuationAdapter(
      container,
      observer,
      {
        invitationKeyVersion: credentialKeyVersion,
        proofKeyGeneration,
        authorityExpiresAt: Date.now() + 90_000,
      },
      {},
    );
    const worker = configure(() =>
      loadGuestCodeContinuationWorker(
        {
          companyId: fixture.scope.companyId,
          origin,
          proofKeyGeneration,
          servicePrincipalId,
          purpose: fixture.scope.purpose,
          invitationKeyVersion: credentialKeyVersion,
          loginRole: "postgres",
          effectiveRole: "postgres",
        },
        isolated.adapter,
      ),
    );
    try {
      const response = await respondToGuestCodeContinuation(
        input,
        Date.now,
        worker,
        new AbortController().signal,
      );
      checkHeaders(response);
      requireFixture(
        isolated.trace.outcome === "committed" &&
          response.status === 200 &&
          response.headers.getSetCookie().length === 0,
      );
      const { tab } = codeEntryReply.parse({
        expiresAt: Date.now(),
        tab: await response.json(),
      });
      requireFixture(
        tab.flowId === flowId &&
          tab.challengeId === challengeId &&
          tab.commands.logout !== fixture.entry.commands.logout,
      );
      return tab;
    } finally {
      await isolated.drain();
    }
  }

  function codeTarget(fixture: Fixture, entry = fixture.entry): Target {
    return {
      stage: "code",
      companyId: fixture.scope.companyId,
      purpose: fixture.scope.purpose,
      flowId: entry.flowId,
      challengeId: entry.challengeId,
      cookie: pendingCookie(entry.flowId, fixture.cookie),
      tab: fixture.tabProof,
      proof: entry.commands.logout,
    };
  }

  try {
    for (const family of ["signer", "viewer"] as const) {
      phase = family + " pending setup";
      const [pending, independent] = await options.issue(
        family,
        family + " pending",
      );
      requireFixture(pending && independent);
      const { companyId, purpose } = pending.scope;
      requireFixture(independent.scope.companyId === companyId);
      const tab = await options.openTab(companyId, family);
      const otherTab = await options.openTab(companyId, family);
      const initial: Target = {
        stage: "start",
        companyId,
        purpose,
        flowId: tab.flowId,
        cookie: pendingCookie(tab.flowId, tab.cookie),
        tab: tab.proof,
        proof: tab.commands.logout,
      };
      const otherCookie = pendingCookie(otherTab.flowId, otherTab.cookie);
      phase = family + " crossed start";
      const pendingCookies = initial.cookie + "; " + otherCookie;
      await exchange(
        initial,
        logoutHandoff({ ...initial, tab: otherTab.proof }, pendingCookies),
        "denied",
      );
      const startInput = logoutHandoff(initial, pendingCookies);
      phase = family + " start rollback";
      await exchange(initial, logoutHandoff(initial), "rollback");
      phase = family + " start commit";
      await exchange(initial, startInput);
      phase = family + " start replay";
      await exchange(initial, startInput, "denied");
      await exchange(initial, logoutHandoff(initial), "denied");

      phase = family + " rotate pending proof and stage dispatch";
      const independentCode = codeTarget(independent);
      await dispatchProbe(observer, independentCode, "commit");
      const rotated = codeTarget(pending, await continueCode(pending));
      await dispatchProbe(observer, rotated, "rollback");
      phase = family + " superseded code proof and crossed stage";
      await exchange(rotated, logoutHandoff(codeTarget(pending)), "denied");
      await exchange(
        rotated,
        logoutHandoff({ ...rotated, stage: "start" }),
        "denied",
      );
      phase = family + " code commit";
      await exchange(rotated);
      phase = family + " code dispatch fence and replay";
      await dispatchProbe(observer, rotated, "fenced");
      await exchange(rotated, logoutHandoff(rotated), "denied");
      await options.verify(independent, independent.entry);

      phase = family + " same-company session setup";
      const [first, second] = await options.issue(family, family + " sessions");
      requireFixture(
        first &&
          second &&
          first.scope.companyId === second.scope.companyId &&
          first.scope.assignmentId !== second.scope.assignmentId,
      );
      const firstSession = await options.verify(
        first,
        await options.rotate(first),
      );
      const secondSession = await options.verify(second, second.entry);
      function verifiedTarget(fixture: Fixture, session: Verified) {
        return {
          stage: "verified" as const,
          companyId: fixture.scope.companyId,
          purpose: fixture.scope.purpose,
          flowId: session.flowId,
          cookie: session.cookie,
          tab: session.proof,
          proof: session.commands.logout,
          sessionId: session.sessionId,
          verificationOperationId: session.verificationOperationId,
        };
      }
      const selected = verifiedTarget(first, firstSession);
      const survivor = verifiedTarget(second, secondSession);
      requireFixture(
        selected.sessionId !== survivor.sessionId &&
          (await usable(selected, firstSession.commands["open-notice"])) &&
          (await usable(survivor, secondSession.commands["open-notice"])),
      );
      const cookies = selected.cookie + "; " + survivor.cookie;

      phase = family + " crossed verified tab";
      await exchange(
        selected,
        logoutHandoff({ ...selected, tab: survivor.tab }, cookies),
        "denied",
      );
      phase = family + " verified rollback";
      await exchange(selected, logoutHandoff(selected, cookies), "rollback");
      requireFixture(
        await usable(selected, firstSession.commands["open-notice"]),
      );
      phase = family + " verified commit and independent access";
      await exchange(selected, logoutHandoff(selected, cookies));
      requireFixture(
        !(await usable(selected, firstSession.commands["open-notice"])) &&
          (await usable(survivor, secondSession.commands["open-notice"])),
      );
      phase = family + " verified replay";
      await exchange(selected, logoutHandoff(selected, cookies), "denied");

      phase = family + " physically committed logout with lost acknowledgement";
      const lost = logoutHandoff(survivor);
      await exchange(survivor, lost, "lost");
      requireFixture(
        !(await usable(survivor, secondSession.commands["open-notice"])),
      );
      phase = family + " fresh and original replay after uncertain commit";
      await exchange(survivor, lost, "denied");
      await exchange(survivor, logoutHandoff(survivor), "denied");
    }
  } catch (error) {
    const location =
      error instanceof Error
        ? error.stack
            ?.match(/isolated-logout(?:-adapter)?\.ts:\d+:\d+/g)
            ?.slice(0, 2)
        : undefined;
    const state = fixtureSqlState(error) ?? trace?.sqlState;
    process.stderr.write(
      `Signing invitation claim race: Guest logout failed at ${phase} (${trace?.phase ?? "setup"}).\n`,
    );
    if (location) process.stderr.write(location.join(" ") + "\n");
    if (state) process.stderr.write("Guest logout SQLSTATE " + state + "\n");
    throw new Error("Isolated guest logout failed.", { cause: error });
  }
  process.stdout.write(
    "Guest logout proved committed start, rotated code and verified revocation for both families. " +
      "Independent sessions, dispatch fencing, rollback, uncertain commit and replay preserved existing evidence.\n",
  );
}
