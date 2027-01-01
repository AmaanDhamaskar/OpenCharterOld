// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual as same } from "node:util";
import {
  fixtureSession,
  fixtureSqlState,
  guestCommitExecutor,
  guestCommitLogin,
  requireFixture,
  values,
} from "../guest-redemption/isolated-session.ts";
import { loadGuestDocumentWorker } from "./document-worker.ts";
import {
  boundedFrameRead,
  checkedArtifactReader,
  expectedStandardOutput,
  seededCheckedDocumentArtifacts,
  type CheckedDocumentArtifacts,
} from "./isolated-checked-document-artifacts.ts";
import {
  isolatedCheckedDocumentDatabase,
  type DocumentFault,
} from "./isolated-checked-document-database.ts";
import type { Options as NoticeOptions } from "./isolated-notice.ts";
import { sha256 } from "./prepared-frame-input.ts";

type Options = Pick<
  NoticeOptions,
  | "container"
  | "observer"
  | "scope"
  | "origin"
  | "proofKeyGeneration"
  | "credentialKeyVersion"
  | "servicePrincipalId"
  | "authorityExpiresAt"
  | "configure"
  | "readJournal"
> & {
  admit: NonNullable<NoticeOptions["admitDocument"]>;
  selection: Parameters<NonNullable<NoticeOptions["admitDocument"]>>[0];
  mode: "standard" | "sealed";
  proof: string;
  otherProof: string;
  artifacts?: CheckedDocumentArtifacts;
};

export async function checkIsolatedDocumentWorker(
  options: Options,
  scenarios: "qualification" | "single transfer" = "qualification",
) {
  const { container, observer, scope, selection, mode, admit, configure } =
    options;
  const { companyId, envelopeId, assignmentId, purpose } = scope;
  const coordinates = values(companyId, envelopeId, assignmentId);
  const preview = selection.command === "preview";
  const artifacts =
    options.artifacts ?? seededCheckedDocumentArtifacts(companyId);
  let phase = "setup";
  let lastPreparationId: string | undefined;
  let lastOperationId: string | undefined;
  let latestMs = 0;

  async function counts() {
    return observer.row<{
      preparations: number;
      releases: number;
      events: number;
    }>(`
      select jsonb_build_object(
        'preparations', (select count(*) from opencharter_private.signing_document_preparations p
          where (p.company_id, p.envelope_id, p.assignment_id) = (${coordinates})),
        'releases', (select count(*) from opencharter_private.signing_document_releases r
          join opencharter_private.signing_document_preparations p using (company_id, preparation_id)
          where (p.company_id, p.envelope_id, p.assignment_id) = (${coordinates})),
        'events', (select count(*) from opencharter_private.signing_events e
          where (e.company_id, e.envelope_id, e.principal_id) = (${coordinates})
            and e.principal_kind = 'recipient' and e.event_type in ('viewed', 'downloaded')));
    `);
  }

  async function attempt(
    test: DocumentFault | "interrupted" | "success" | "narrow grant",
  ) {
    phase = test;
    const before = await counts();
    const { anchor: initial } = await options.readJournal(observer);
    const fault =
      test === "interrupted" || test === "success" || test === "narrow grant"
        ? undefined
        : test;
    const { database, trace, readAuthorization } =
      isolatedCheckedDocumentDatabase(options, fault);
    const reader = fixtureSession(
      container,
      "checked_document_protected_reader",
    );
    let closing: Promise<void> | undefined;
    const close = () => (closing ??= reader.close());
    let frameReads = 0;
    let failureLocation: string | undefined;
    const artifact = checkedArtifactReader(
      companyId,
      artifacts,
      async (selector) => {
        try {
          const authorization = await readAuthorization(
            selector,
            false,
            reader,
          );
          if (test === "preparation expiry") {
            requireFixture(trace.preparation);
            await pause(
              Math.max(0, trace.preparation.deadline - Date.now()) + 20,
            );
          }
          return authorization;
        } catch (error) {
          failureLocation = diagnostic(error);
          throw error;
        }
      },
      async (frame, limit) => {
        try {
          requireFixture(!trace.activeWriter);
          frameReads += 1;
          const substitute =
            test === "substituted frame" &&
            frame.artifactPurpose === "normalized-pdf" &&
            frame.documentSlot === trace.preparation?.selection.document.slot;
          const row = await reader.row<{ metadata: unknown; encoded: string }>(
            boundedFrameRead(frame, limit, substitute),
          );
          requireFixture(typeof row.encoded === "string");
          return {
            metadata: row.metadata,
            base64: new Uint8Array(Buffer.from(row.encoded, "ascii")),
          };
        } catch (error) {
          failureLocation = diagnostic(error);
          throw error;
        }
      },
      close,
    );
    requireFixture(configure);
    const worker = configure(() =>
      loadGuestDocumentWorker(
        {
          companyId,
          purpose,
          origin: options.origin,
          proofKeyGeneration: options.proofKeyGeneration,
          credentialKeyVersion: options.credentialKeyVersion,
          servicePrincipalId: options.servicePrincipalId,
          workloadExpiresAt: options.authorityExpiresAt,
          loginRole: guestCommitLogin,
          executionRole: guestCommitExecutor,
        },
        database,
        artifact,
      ),
    );

    const target =
      test === "narrow grant"
        ? { command: "download" as const, ordinal: 1 }
        : selection;
    const input = admit(
      target,
      test === "narrow grant" ? options.otherProof : options.proof,
    );
    requireFixture(
      input?.command === target.command && input.ordinal === target.ordinal,
    );
    const controller = new AbortController();
    const started = Date.now();
    const request = {
      signal: controller.signal,
      trustedNow: Date.now,
      requestExpiresAt: started + 2800,
    };
    try {
      const response = await worker(input, request);
      const { preparation, release } = trace;
      if (test === "success" || test === "interrupted") {
        if (response.status !== 200) {
          process.stderr.write(
            `Protected document fixture: ${trace.phase}${failureLocation ? " " + failureLocation : ""}.\n`,
          );
        }
        requireFixture(
          response.status === 200 &&
            preparation &&
            release &&
            trace.readRelease,
        );
        const { output, journal } = release;
        const { document } = release.selection;
        requireFixture(
          same(release.selection, preparation.selection) &&
            (mode === "sealed" ||
              (scenarios === "single transfer" && preview) ||
              document.access ===
                (preview ? "preview-only" : "preview-and-download")) &&
            journal.count === initial.count + 1 &&
            response.headers.get("Content-Length") === String(output.bytes) &&
            response.headers.get("Content-Digest") ===
              `sha-256=:${Buffer.from(output.sha256, "hex").toString(
                "base64",
              )}:` &&
            response.headers.get("OpenCharter-Document-Expires") ===
              String(release.deadline) &&
            response.headers.get("Content-Type") === contentType(mode, preview),
        );
        if (test === "interrupted") {
          requireFixture(response.body);
          const stream = response.body.getReader();
          const chunk = await stream.read();
          requireFixture(
            !chunk.done &&
              chunk.value.length === 65_536 &&
              output.bytes > chunk.value.length,
          );
          chunk.value.fill(0);
          controller.abort();
          await stream.read().then(
            () => requireFixture(false),
            () => undefined,
          );
        } else {
          const body = Buffer.from(await response.arrayBuffer());
          const renditionBinding = values(
            companyId,
            envelopeId,
            scope.reviewRevisionId,
            release.selection.rendition.resourceId,
            release.selection.rendition.ciphertextVersionId,
          );
          const expected =
            mode === "sealed"
              ? Buffer.from(
                  await observer.row<string>(`
                select to_jsonb(encode(p.frame, 'hex'))
                from opencharter_private.signing_reviewed_pdfs p
                where (p.company_id, p.envelope_id, p.review_revision_id, p.resource_id, p.ciphertext_version_id)
                  = (${renditionBinding});
              `),
                  "hex",
                )
              : expectedStandardOutput(artifacts, document.slot, preview);
          requireFixture(
            body.equals(expected) &&
              body.length === output.bytes &&
              sha256(body) === output.sha256,
          );
          body.fill(0);
          expected.fill(0);
          latestMs = Math.max(latestMs, Date.now() - started);
        }
      } else {
        await denied(response);
        requireFixture(
          trace.failedCommit === (test === "preparation commit") &&
            trace.deniedStale === (test === "stale authority") &&
            !trace.readRelease &&
            Boolean(preparation) ===
              (test !== "preparation commit" && test !== "narrow grant") &&
            Boolean(release) === (test === "release confirmation"),
        );
      }
      const after = await counts();
      const { anchor, entries } = await options.readJournal(observer);
      requireFixture(
        after.preparations ===
          before.preparations + Number(Boolean(preparation)) &&
          after.releases === before.releases + Number(Boolean(release)) &&
          after.events === before.events + Number(Boolean(release)) &&
          (release
            ? same(anchor, release.journal) &&
              anchor.count === initial.count + 1 &&
              entries.at(-1)?.event.evidenceId === release.releaseId &&
              entries.at(-1)?.event.previousDigest === initial.head
            : same(anchor, initial)),
      );
      if (preparation) {
        requireFixture(
          preparation.preparationId !== lastPreparationId &&
            preparation.operationId !== lastOperationId,
        );
        lastPreparationId = preparation.preparationId;
        lastOperationId = preparation.operationId;
      }
      if (release) {
        requireFixture(frameReads === preparation?.artifacts.length);
      }
      if (test === "interrupted") {
        phase = "interrupted handoff replay";
        requireFixture(preparation && release);
        await pause(Math.max(0, preparation.deadline - Date.now()) + 20);
        const replay = {
          signal: new AbortController().signal,
          trustedNow: Date.now,
          requestExpiresAt: Date.now() + 2800,
        };
        requireFixture(
          Date.now() >= preparation.deadline &&
            Date.now() < replay.requestExpiresAt &&
            !replay.signal.aborted,
        );
        const calls = trace.databaseCalls;
        await denied(await worker(input, replay));
        requireFixture(
          trace.databaseCalls === calls && same(await counts(), after),
        );
        const replayedJournal = await options.readJournal(observer);
        requireFixture(same(replayedJournal.anchor, anchor));
      }
      if (test === "substituted frame")
        requireFixture(frameReads > 0 && !failureLocation);
      if (test === "preparation expiry")
        requireFixture(
          frameReads === 0 && request.requestExpiresAt <= Date.now(),
        );
      return { preparation, release };
    } finally {
      controller.abort();
      await close();
    }
  }

  async function waitForReservation(
    test: DocumentFault | "success",
  ) {
    const result = await attempt(test);
    if (result.preparation) {
      await pause(Math.max(0, result.preparation.deadline - Date.now()) + 20);
    }
    return result;
  }

  try {
    if (scenarios === "single transfer") {
      const { release } = await attempt("success");
      requireFixture(release);
      return release;
    }
    if (preview) {
      await attempt("preparation commit");
      await waitForReservation("substituted frame");
      await waitForReservation("preparation expiry");
      await waitForReservation("release confirmation");
      const { preparation, release } = await attempt("interrupted");
      const resumed = await waitForReservation("success");
      requireFixture(
        preparation &&
          release &&
          resumed.preparation &&
          resumed.release &&
          resumed.preparation.preparationId !== preparation.preparationId &&
          resumed.release.releaseId !== release.releaseId,
      );
      await attempt("stale authority");
    } else {
      if (mode === "standard") await attempt("narrow grant");
      await attempt("success");
    }
    process.stdout.write(
      `Checked document exchange ${mode} ${selection.command} completed in ${latestMs} ms for the delivered fixture.\n`,
    );
  } catch (error) {
    process.stderr.write(
      `Checked document fixture failed at ${mode} ${
        selection.command
      }, ${phase}: ${diagnostic(error)}.\n`,
    );
    throw error;
  }
}

function contentType(mode: Options["mode"], preview: boolean) {
  if (mode === "sealed") return "application/octet-stream";
  return preview
    ? "application/vnd.opencharter.guest-preview"
    : "application/pdf";
}

async function denied(response: Response) {
  requireFixture(
    response.status === 400 &&
      !response.headers.has("Content-Digest") &&
      (await response.text()) === '{"error":"Unable to continue."}',
  );
}

function diagnostic(error: unknown) {
  const location =
    error instanceof Error
      ? error.stack?.match(/isolated-checked-document-[a-z]+\.ts:\d+:\d+/)?.[0]
      : undefined;
  return (
    [fixtureSqlState(error), location].filter(Boolean).join(" ") ||
    "unavailable"
  );
}
