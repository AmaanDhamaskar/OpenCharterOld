// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import {
  fixtureSession,
  fixtureSqlState,
  requireFixture,
  values,
  type FixtureSession,
} from "../guest-redemption/isolated-session.ts";
import type { Disclosed } from "./isolated-notice.ts";

export const acceptance = { command: "consent", version: 1, accepted: true };
type Prepared = Disclosed & {
  proofCheck: { operationId: string };
  signer: {
    assignmentId: string;
    signerPrincipalId: string;
    contactVersionId: string;
    verificationOperationId: string;
  };
};
type Reply = {
  status: "recorded";
  operationId: string;
  receiptId: string;
  evidenceId: string;
  occurredAt: string;
  journal: Disclosed["journal"];
};

export function consentArguments(
  args: string,
  deadline: number,
  operationId: string,
  selection: object,
) {
  return `${args}, ${values(deadline, operationId, selection)}::jsonb`;
}

export async function assertConsentDenied(db: FixtureSession, call: string) {
  await db.tag(
    `do $denial$
      declare detail text; hint text;
      begin
        perform ${call};
        raise exception 'Unexpected electronic consent success';
      exception when insufficient_privilege then
        get stacked diagnostics detail = pg_exception_detail, hint = pg_exception_hint;
        if (sqlerrm, detail, hint) is distinct from ('Signing electronic consent unavailable', '', '') then
          raise exception 'Unexpected electronic consent diagnostic';
        end if;
      end;
    $denial$;`,
    "DO",
  );
}

export async function recordIsolatedConsent({
  container,
  observer,
  writer,
  args,
  serial,
  authorize,
  verify,
  snapshot,
}: {
  container: string;
  observer: FixtureSession;
  writer: FixtureSession;
  args: string;
  serial: boolean;
  authorize: (prepared: Prepared) => Promise<object>;
  verify: (reply: Reply) => Promise<void>;
  snapshot: () => Promise<unknown>;
}) {
  const operationId = randomUUID();
  const before = await snapshot();
  const prepare = (input: string) =>
    `opencharter_private.prepare_signing_electronic_consent(${input})`;
  const finish = (input: string, verdict: object) =>
    `opencharter_private.finish_signing_electronic_consent(${input}, ${values(verdict)}::jsonb)`;
  const hasReceipt = () =>
    observer.row<boolean>(`
      select to_jsonb(exists (select 1 from opencharter_private.signing_electronic_consents
        where operation_id = ${values(operationId)}));
    `);

  const deadline = Date.now() + 10_000;
  const input = consentArguments(args, deadline, operationId, acceptance);
  const readPrepare = () => writer.row<Prepared>(`select ${prepare(input)};`);
  const readFinish = (verdict: object) =>
    writer.row<Reply>(`select ${finish(input, verdict)};`);

  if (!serial) {
    for (const invalid of [
      { command: "consent", version: 1 },
      { ...acceptance, accepted: false },
      { ...acceptance, version: 2 },
      { command: "preview", ordinal: 1 },
    ]) {
      await assertConsentDenied(
        writer,
        prepare(consentArguments(args, deadline, operationId, invalid)),
      );
    }
    await assertConsentDenied(writer, finish(input, { verified: true }));

    await writer.tag("begin;", "BEGIN");
    await readPrepare();
    await writer.denied("commit;");
    requireFixture(!(await hasReceipt()) && same(await snapshot(), before));

    await writer.tag("begin;", "BEGIN");
    const prepared = await readPrepare();
    const verdict = await authorize(prepared);
    for (const crossed of [
      { ...verdict, operationId: randomUUID() },
      { ...verdict, disclosureOperationId: randomUUID() },
      {
        ...verdict,
        signer: { ...prepared.signer, assignmentId: randomUUID() },
      },
      { ...verdict, journal: { ...prepared.journal, head: "0".repeat(64) } },
      { ...verdict, verified: false },
    ]) {
      await assertConsentDenied(writer, finish(input, crossed));
    }
    await readFinish(verdict);
    requireFixture(!(await hasReceipt()) && same(await snapshot(), before));

    const expiredAt = Date.now() + 1_100;
    await withContender(
      container,
      observer,
      prepare(consentArguments(args, expiredAt, randomUUID(), acceptance)),
      async () => {
        await setTimeout(Math.max(0, expiredAt - Date.now() + 20));
        await writer.tag("rollback;", "ROLLBACK");
      },
    );
    requireFixture(!(await hasReceipt()) && same(await snapshot(), before));
  }

  await writer.tag("begin;", "BEGIN");
  const prepared = await readPrepare();
  const verdict = await authorize(prepared);
  const reply = await readFinish(verdict);
  requireFixture(!(await hasReceipt()) && same(await snapshot(), before));
  const commit = () => writer.tag("commit;", "COMMIT");
  if (serial) {
    await commit();
  } else {
    await withContender(container, observer, prepare(input), commit);
  }

  requireFixture(
    (await hasReceipt()) &&
      reply.status === "recorded" &&
      reply.operationId === operationId &&
      reply.receiptId !== reply.evidenceId &&
      reply.journal.count === prepared.journal.count + 1 &&
      reply.journal.head !== prepared.journal.head,
  );
  await verify(reply);
  await assertConsentDenied(writer, prepare(input));
  await assertConsentDenied(
    writer,
    prepare(
      consentArguments(args, Date.now() + 5_000, randomUUID(), acceptance),
    ),
  );
}

async function withContender(
  container: string,
  observer: FixtureSession,
  call: string,
  release: () => Promise<void>,
) {
  const contender = fixtureSession(container, "consent_contender");
  const result = contender.row(`select ${call};`).then(
    () => undefined,
    (error: unknown) => fixtureSqlState(error),
  );
  try {
    let blocked = false;
    for (let attempt = 0; attempt < 40 && !blocked; attempt++) {
      blocked = await observer.row<boolean>(`
        select to_jsonb(exists (
          select 1 from pg_stat_activity as c, pg_stat_activity as w
          where c.application_name = 'consent_contender' and w.application_name = 'guest_notice_writer'
            and w.pid = any(pg_blocking_pids(c.pid))
        ));
      `);
      if (!blocked) await setTimeout(10);
    }
    requireFixture(blocked);
    await release();
    requireFixture((await result) === "42501");
  } finally {
    await contender.close();
  }
}
