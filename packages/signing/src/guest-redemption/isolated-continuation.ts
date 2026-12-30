// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { randomInt, randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import { loadGuestBrowserBoundary } from "../guest-browser/request-admission.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { entry } from "./continuation-contracts.ts";
import { loadGuestCodeContinuationWorker } from "./continuation.ts";
import { codeEntryReply } from "./contracts.ts";
import {
  requireFixture,
  values,
  type FixtureSession,
} from "./isolated-session.ts";
import { respondToGuestCodeContinuation } from "./response.ts";
import { isolatedVerificationAdapter } from "../guest-verification/isolated-adapter.ts";
import { respondToGuestVerification } from "../guest-verification/response.ts";
import { loadGuestVerificationWorker } from "../guest-verification/worker.ts";
import {
  isolatedContinuationAdapter,
  readEntry,
} from "./isolated-continuation-adapter.ts";

type Tab = {
  flowId: string;
  cookie: string;
  proof: string;
  commands: { continue: string };
};
type Family = "signer" | "viewer";
type Options = {
  container: string;
  observer: FixtureSession;
  origin: string;
  proofKeyGeneration: number;
  credentialKeyVersion: number;
  servicePrincipalId: string;
  configure: <T>(load: () => T) => T;
  setup: (family: Family) => Promise<{
    companyId: string;
    original: Tab;
    crossed: Tab;
    redeem: (beforeCommit: () => Promise<void>) => Promise<Response>;
  }>;
};

const commands = ["verify", "resend", "continue", "logout"] as const;

async function unavailable(response: Response) {
  requireFixture(
    response.status === 400 &&
      !response.headers.has("set-cookie") &&
      (await response.text()) === '{"error":"Unable to continue."}',
  );
}

function privateReply(response: Response) {
  const policy = response.headers.get("content-security-policy");
  requireFixture(
    response.status === 200 &&
      response.headers.get("cache-control") === "private, no-store" &&
      response.headers.get("referrer-policy") === "no-referrer" &&
      policy?.startsWith("default-src 'none'") &&
      !response.headers.has("set-cookie"),
  );
}

function gate() {
  let release = () => {};
  const reached = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, reached };
}

const unchangedTables = [
  "signing_guest_challenges",
  "signing_guest_limits",
  "signing_initial_code_work",
  "signing_invitation_dispatch_attempts",
  "signing_code_dispatch_attempts",
  "signing_code_observations",
  "signing_guest_code_receipts",
  "signing_code_verification_preparations",
  "signing_code_verification_finishes",
  "signing_guest_sessions",
  "signing_verified_guest_flows",
  "signing_events",
] as const;

function snapshot(observer: FixtureSession, companyId: string) {
  const company = values(companyId);
  const fields = unchangedTables.map((table) => {
    return `
    '${table}',
    (select jsonb_build_object(
      'count', count(*),
      'digest', encode(sha256(convert_to(coalesce(string_agg(
        to_jsonb(r)::text, E'\\n' order by to_jsonb(r)::text), ''), 'UTF8')), 'hex'))
    from opencharter_private.${table} as r where company_id = ${company})
    `;
  });
  return observer.row<
    Record<(typeof unchangedTables)[number], { count: number; digest: string }>
  >(`select jsonb_build_object(${fields.join(", ")});`);
}

async function waitForBlockedWorker(
  observer: FixtureSession,
  winner: number,
  loser: () => number | undefined,
) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const pid = loser();
    if (
      pid &&
      (await observer.row(`
        select to_jsonb(${winner} <> ${pid} and ${winner} = any(pg_blocking_pids(${pid})));
      `))
    ) {
      return;
    }
    await pause(10);
  }
  throw new Error("Isolated continuation worker wait was unavailable.");
}

async function runFamily(options: Options, family: Family) {
  const {
    container,
    observer,
    origin,
    credentialKeyVersion,
    proofKeyGeneration,
    servicePrincipalId,
    configure,
  } = options;
  const { companyId, original, crossed, redeem } = await options.setup(family);
  const selector = {
    companyId,
    origin,
    proofKeyGeneration,
    flowId: original.flowId,
  };
  const scope = values(companyId, original.flowId);
  const configuration = {
    companyId,
    origin,
    proofKeyGeneration,
    credentialKeyVersion,
    loginRole: "postgres",
  };
  const purpose = family === "signer" ? "sign" : "view";
  const authorityExpiresAt = Date.now() + 90_000;
  const browser = configure(() =>
    loadGuestBrowserBoundary({ origin, keyVersion: credentialKeyVersion }),
  );
  function command(
    path: "continue" | "verify",
    body: object,
    tab: Tab,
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
          "x-opencharter-guest-tab": [tab.proof],
          cookie: [`__Secure-oc-guest-pre-${tab.flowId}=${tab.cookie}`],
        },
        body: Buffer.from(JSON.stringify(body)),
      },
      Date.now(),
    );
  }

  function continuation(
    controls: Parameters<typeof isolatedContinuationAdapter>[3] = {},
    validUntil = authorityExpiresAt,
  ) {
    const invitationKeyVersion = credentialKeyVersion;
    const isolated = isolatedContinuationAdapter(
      container,
      observer,
      {
        invitationKeyVersion,
        proofKeyGeneration,
        authorityExpiresAt: validUntil,
      },
      controls,
    );
    const worker = configure(() =>
      loadGuestCodeContinuationWorker(
        {
          companyId,
          origin,
          proofKeyGeneration,
          servicePrincipalId,
          purpose,
          invitationKeyVersion,
          loginRole: "postgres",
          effectiveRole: "postgres",
        },
        isolated.adapter,
      ),
    );
    return {
      ...isolated,
      async respond(
        sequence: number,
        tab = original,
        proof = tab.commands.continue,
      ) {
        const input = command(
          "continue",
          { flowId: tab.flowId, sourceChallengeId: null, sequence },
          tab,
          proof,
        );
        requireFixture(input?.command === "continue");
        try {
          return await respondToGuestCodeContinuation(
            input,
            Date.now,
            worker,
            new AbortController().signal,
          );
        } finally {
          await isolated.drain();
        }
      },
    };
  }

  async function expectState(
    generation: number,
    sequence: number,
    retired = false,
  ) {
    const row = await observer.row(`
      select jsonb_build_object(
        'generation', c.generation, 'sequence', c.last_continue_sequence,
        'pending', c.pending is not null, 'retired', c.retired_at is not null,
        'admissions', (select count(*) from opencharter_private.signing_code_verification_admissions
          where (company_id, flow_id) = (${scope})))
      from opencharter_private.signing_code_entry_current as c
      where (c.company_id, c.flow_id) = (${scope});
    `);
    requireFixture(
      same(row, {
        generation,
        sequence,
        pending: false,
        retired,
        admissions: Number(retired),
      }),
    );
  }

  let checkedUncommittedIssuance = false;
  const originalReply = await redeem(async () => {
    const tentative = continuation();
    await unavailable(await tentative.respond(1));
    requireFixture(tentative.trace.backendPid === undefined);
    checkedUncommittedIssuance = true;
  });
  requireFixture(checkedUncommittedIssuance);
  privateReply(originalReply);
  await originalReply.body?.cancel();
  const baseline = await snapshot(observer, companyId);
  requireFixture(
    baseline.signing_guest_challenges.count === 1 &&
      baseline.signing_guest_limits.count === 1 &&
      baseline.signing_initial_code_work.count === 1 &&
      baseline.signing_invitation_dispatch_attempts.count === 1 &&
      baseline.signing_code_dispatch_attempts.count === 0 &&
      baseline.signing_code_observations.count === 0 &&
      baseline.signing_guest_code_receipts.count === 0,
  );
  const initial = entry.parse(await readEntry(observer, selector));
  await expectState(2, 0);

  for (const [tab, proof] of [
    [{ ...original, proof: crossed.proof }, original.commands.continue],
    [original, crossed.commands.continue],
    [crossed, original.commands.continue],
  ] as const) {
    const wrong = continuation();
    await unavailable(await wrong.respond(1, tab, proof));
    requireFixture(wrong.trace.backendPid === undefined);
  }

  const expired = continuation(
    { now: () => initial.retained.expiresAt },
    initial.retained.expiresAt + 90_000,
  );
  await unavailable(await expired.respond(1));
  requireFixture(
    expired.trace.hintRead && expired.trace.backendPid === undefined,
  );

  const rolledBack = continuation({
    beforeCommit() {
      throw new Error("Controlled continuation rollback.");
    },
  });
  await unavailable(await rolledBack.respond(1));
  requireFixture(
    rolledBack.trace.finished && rolledBack.trace.outcome === "rolled back",
  );
  await expectState(2, 0);
  requireFixture(same(initial, await readEntry(observer, selector)));

  const finished = gate();
  const commit = gate();
  const winner = continuation({
    name: "continue_winner",
    async beforeCommit() {
      finished.release();
      await commit.reached;
    },
  });
  const loser = continuation({ name: "continue_loser" });
  let winnerReplied = false;
  const winning = winner.respond(7).then((reply) => {
    winnerReplied = true;
    return reply;
  });
  let losing: Promise<Response> | undefined;
  let settled: Promise<unknown> = Promise.allSettled([winning]);
  try {
    await Promise.race([finished.reached, winning]);
    const { backendPid } = winner.trace;
    requireFixture(backendPid && winner.trace.finished && !winnerReplied);
    losing = loser.respond(8);
    settled = Promise.allSettled([winning, losing]);
    await waitForBlockedWorker(
      observer,
      backendPid,
      () => loser.trace.backendPid,
    );
    await expectState(2, 0);
    requireFixture(
      !winnerReplied && same(initial, await readEntry(observer, selector)),
    );
  } finally {
    commit.release();
    await settled;
  }
  requireFixture(losing);
  await unavailable(await losing);
  requireFixture(
    loser.trace.denied &&
      loser.trace.outcome === "rolled back" &&
      !loser.trace.finished,
  );
  const first = await winning;
  privateReply(first);
  requireFixture(winner.trace.outcome === "committed");
  await first.body?.cancel();
  await expectState(3, 7);
  const rotated = entry.parse(await readEntry(observer, selector));
  requireFixture(same(rotated.retained, initial.retained));

  for (const sequence of [7, 6]) {
    const stale = continuation();
    await unavailable(await stale.respond(sequence));
    requireFixture(stale.trace.backendPid === undefined);
  }
  await expectState(3, 7);
  const next = continuation();
  const recovered = await next.respond(11);
  privateReply(recovered);
  requireFixture(next.trace.outcome === "committed");
  await expectState(4, 11);
  const saved = entry.parse(await readEntry(observer, selector));
  const { binding, current } = saved;
  const { context } = current;
  const { challenge } = context;
  const { tab } = codeEntryReply.parse({
    expiresAt: Date.now(),
    tab: await recovered.json(),
  });
  const generations = [initial, rotated, saved];
  const verifiers = generations.flatMap(({ current }) =>
    commands.map((command) => current[command]),
  );
  requireFixture(
    same(saved.retained, initial.retained) &&
      same(binding, initial.binding) &&
      same(saved.correlation, initial.correlation) &&
      same(challenge, initial.current.context.challenge) &&
      context.expiresAt === initial.current.context.expiresAt &&
      tab.flowId === original.flowId &&
      tab.challengeId === challenge.challengeId &&
      new Set(verifiers).size === 12,
  );

  const proofs = configure(() =>
    loadGuestProofs({ companyId, origin, keyGeneration: proofKeyGeneration }),
  );
  const now = Date.now();
  const live = {
    expiresAt: context.expiresAt,
    challenge: { id: tab.challengeId, state: "pending" as const },
  };
  const request = {
    origin,
    flowId: tab.flowId,
    challengeId: tab.challengeId,
    tab: original.proof,
    cookie: original.cookie,
  };
  for (const command of ["verify", "resend", "logout"] as const) {
    const presented = { ...request, proof: tab.commands[command] };
    const verify = (stored: typeof current, tabProof: string) =>
      proofs.verifyCurrent(
        binding,
        stored,
        { ...presented, tab: tabProof },
        command,
        live,
        now,
      );
    requireFixture(
      verify(current, original.proof) &&
        !verify(current, crossed.proof) &&
        !verify(rotated.current, original.proof),
    );
  }
  // T155 checks a code-stage continue proof when its source has a successor
  // challenge. Exercise that check in memory against the exact SQL verifier.
  const successor = { ...challenge, challengeId: randomUUID(), issuedAt: now };
  const candidate = proofs.issueCodeEntry(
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
    firstResultGeneration: candidate.durable.current.context.generation,
    expiresAt: context.expiresAt,
  };
  const presented = { ...request, proof: tab.commands.continue };
  const nextLive = {
    ...live,
    challenge: { ...live.challenge, id: successor.challengeId },
  };
  const verifyContinue = (verifier: string, tabProof: string) =>
    proofs.verifyRetainedContinue(
      binding,
      { ...retained, verifier },
      candidate.durable.current,
      { ...presented, tab: tabProof },
      nextLive,
      now,
    );
  requireFixture(
    verifyContinue(current.continue, original.proof) &&
      !verifyContinue(current.continue, crossed.proof) &&
      !verifyContinue(rotated.current.continue, original.proof) &&
      same(baseline, await snapshot(observer, companyId)),
  );

  let checkedRetirement = false;
  const verification = isolatedVerificationAdapter(
    container,
    observer,
    { ...configuration, servicePrincipalId, purpose, authorityExpiresAt },
    {
      rollBack: true,
      async beforeCommit() {
        await expectState(4, 11, true);
        await unavailable(await continuation().respond(12));
        requireFixture(same(baseline, await snapshot(observer, companyId)));
        checkedRetirement = true;
      },
    },
  );
  const verify = configure(() =>
    loadGuestVerificationWorker(configuration, verification.adapter),
  );
  const input = command(
    "verify",
    {
      flowId: tab.flowId,
      challengeId: tab.challengeId,
      code: String(randomInt(100_000_000)).padStart(8, "0"),
    },
    original,
    tab.commands.verify,
  );
  requireFixture(input?.command === "verify");
  const response = await respondToGuestVerification(
    input,
    {
      trustedNow: Date.now,
      requestExpiresAt: Date.now() + 12_000,
      signal: new AbortController().signal,
    },
    verify,
  );
  await unavailable(response);
  requireFixture(
    checkedRetirement &&
      verification.trace.claim &&
      verification.trace.outcome &&
      !verification.trace.committed,
  );
  await expectState(4, 11, true);
  await unavailable(await continuation().respond(13));
  requireFixture(same(baseline, await snapshot(observer, companyId)));
}

export async function runIsolatedContinuation(options: Options) {
  await runFamily(options, "signer");
  await runFamily(options, "viewer");
  process.stdout.write(
    "The isolated signer and viewer workers recovered two committed generations and observed stale-worker denial and permanent source retirement.\n",
  );
}
