// SPDX-License-Identifier: AGPL-3.0-or-later

import { randomUUID } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { takeAdmittedDocument } from "../guest-browser/request-admission.ts";
import { readGuestSessionId } from "../guest-credentials.ts";
import type { SessionRequest } from "../guest-proofs/verified-contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import {
  custodyWindow,
  observeAbort,
  transaction,
} from "../guest-redemption/contracts.ts";
import { digestSigningEvent } from "../signing-events.ts";
import {
  checkDocumentAuthorization,
  checkDocumentClock,
  persistentDocumentAuthority,
  requireDocument,
} from "./document-authorization.ts";
import {
  documentAuthorization,
  documentConfiguration,
  lockingDocument,
  originalRequest,
  preparationAudit,
  preparationCommit,
  preparedDocument,
  releaseAudit,
  releaseCommit,
  releasedDocument,
  type DocumentArtifactAdapter,
  type DocumentArtifactScope,
  type DocumentConfiguration,
  type DocumentDatabase,
  type DocumentGuard,
  type DocumentOutput,
  type DocumentReleaseVerdict,
  type DocumentSelector,
  type PreparationVerdict,
} from "./document-contracts.ts";
import {
  sendDocumentOutput,
  stageDocumentOutput,
} from "./document-response.ts";
import { unavailable, watchRequest, type Options } from "./response.ts";

type Physical = ReturnType<typeof transaction.parse>;
type TransactionGuard = DocumentGuard & { beforeCommit: () => void };

type OriginalPreparation = Readonly<{
  scope: DocumentArtifactScope;
  audit: ReturnType<typeof preparationAudit.parse>;
  authority: ReturnType<typeof persistentDocumentAuthority>;
  disclosure: ReturnType<typeof documentAuthorization.parse>["disclosure"];
}>;

const originalPreparations = new WeakMap<DocumentGuard, OriginalPreparation>();

async function withOriginalPreparation<Result>(
  guard: DocumentGuard,
  context: OriginalPreparation,
  stage: () => Promise<Result>,
) {
  guard.requireLive();
  originalPreparations.set(guard, structuredClone(context));
  try {
    return await stage();
  } finally {
    originalPreparations.delete(guard);
  }
}

/** Consume only the original T242 execution's verified COMMIT and audit. */
export function takeOriginalPreparation(
  guard: DocumentGuard,
  scope: DocumentArtifactScope,
) {
  const context = originalPreparations.get(guard);
  originalPreparations.delete(guard);
  return context && same(context.scope, scope) ? context : undefined;
}

async function confirmOriginal<Commands, Result>(
  selector: DocumentSelector,
  run: (
    selector: DocumentSelector,
    use: (connection: unknown, commands: Commands) => Promise<void>,
    guard: TransactionGuard,
  ) => Promise<unknown>,
  use: (physical: Physical, commands: Commands) => Promise<Result>,
  parse: (input: unknown) => {
    selector: DocumentSelector;
    transaction: Physical;
    result: Result;
  },
  guard: DocumentGuard,
  invalidate: () => void,
) {
  const pending: { complete?: { physical: Physical; result: Result } } = {};
  let entered = false;
  let commitSubmitted = false;
  const reply = await observeAbort(
    run(
      selector,
      async (connection, commands) => {
        try {
          if (entered) invalidate();
          guard.requireLive();
          entered = true;
          const physical = transaction.parse(connection);
          pending.complete = {
            physical,
            result: await use(physical, commands),
          };
          guard.requireLive();
        } catch {
          invalidate();
          throw new Error("Guest document unavailable.");
        }
      },
      Object.freeze({
        ...guard,
        beforeCommit() {
          if (commitSubmitted || !pending.complete) invalidate();
          guard.requireLive();
          commitSubmitted = true;
        },
      }),
    ),
    guard.signal,
  );
  guard.requireLive();
  const completed = pending.complete;
  requireDocument(completed && commitSubmitted);
  const ack = parse(reply);
  requireDocument(
    same(ack.selector, selector) &&
      same(ack.transaction, completed.physical) &&
      same(ack.result, completed.result),
  );
  return completed;
}

async function withSubmitGuard(
  send: (beforeSubmit: () => void) => Promise<unknown>,
  live: () => number,
  invalidate: () => void,
) {
  let submitted = false;
  const result = await send(() => {
    if (submitted) invalidate();
    live();
    submitted = true;
  });
  live();
  requireDocument(submitted);
  return result;
}

/** Keep one admitted T230 request in custody through the two original commits. */
export function loadGuestDocumentWorker(
  config: DocumentConfiguration,
  database: DocumentDatabase,
  artifact: DocumentArtifactAdapter,
) {
  const { loginRole, executionRole, ...settings } =
    documentConfiguration.parse(config);
  const { companyId, origin, purpose, servicePrincipalId, workloadExpiresAt } =
    settings;
  const proofs = loadGuestProofs({
    companyId,
    origin,
    keyGeneration: settings.proofKeyGeneration,
  }).verifiedFlow(settings.credentialKeyVersion);

  async function complete(
    request: Readonly<SessionRequest> | undefined,
    selection: DocumentSelector["selection"],
    options: Options,
  ) {
    const watch = watchRequest(
      options.trustedNow,
      options.requestExpiresAt,
      options.signal,
    );
    let responseOwnsBody = false;
    let body: Uint8Array<ArrayBuffer> | undefined;
    function discard() {
      request = undefined;
      body?.fill(0);
      body = undefined;
    }
    watch.signal.addEventListener("abort", discard, { once: true });
    function invalidate() {
      discard();
      watch.dispose();
    }

    try {
      const startedAt = watch.requireLive();
      requireDocument(request && request.origin === origin);
      const { flowId } = request;
      const sessionId = readGuestSessionId(request.cookie);
      requireDocument(sessionId);
      const operationId = randomUUID();
      const selector = Object.freeze({
        ...settings,
        flowId,
        sessionId,
        operationId,
        requestExpiresAt: Math.min(
          options.requestExpiresAt,
          startedAt + custodyWindow,
        ),
        selection: Object.freeze(selection),
      });
      let deadline = Math.min(workloadExpiresAt, selector.requestExpiresAt);
      function live() {
        if (database.stillCurrent(selector) !== true) invalidate();
        return watch.requireLive(deadline);
      }
      const guard = Object.freeze({ signal: watch.signal, requireLive: live });

      async function readAuthority(earliest: number) {
        live();
        const input = documentAuthorization.parse(
          await observeAbort(
            database.readAuthorization(selector, guard),
            watch.signal,
          ),
        );
        const { authority, disclosure, scopeDigest } = input;
        const preparationDeadline = checkDocumentClock(
          authority,
          selector,
          earliest,
          live(),
        );
        deadline = Math.min(
          deadline,
          preparationDeadline,
          Date.parse(authority.access.expiresAt),
        );
        const checked = checkDocumentAuthorization(input, selector, loginRole);
        requireDocument(
          proofs.notice.verify(
            authority.receipt,
            checked.current,
            request,
            selector.selection,
            live(),
            watch.signal,
          ),
        );
        return {
          authority,
          stable: persistentDocumentAuthority(authority),
          disclosure,
          scopeDigest,
          preparationDeadline,
          artifacts: checked.artifacts,
          rendition: checked.rendition,
          lastEvent: checked.chain.events.at(-1),
        };
      }

      const initial = await readAuthority(startedAt);
      const prepared = await confirmOriginal(
        selector,
        database.runPreparation.bind(database),
        async (physical, commands) => {
          live();
          requireDocument(
            physical.loginRole === loginRole &&
              physical.xid !== initial.disclosure.transaction.xid,
          );
          const { proofCheck, ...locked } = lockingDocument.parse(
            await commands.prepare(),
          );
          const observed = checkDocumentClock(
            locked,
            selector,
            initial.authority.locked.checkedAt,
            live(),
          );
          requireDocument(
            observed === initial.preparationDeadline &&
              locked.access.checkedAt > initial.authority.access.checkedAt &&
              same(persistentDocumentAuthority(locked), initial.stable) &&
              proofCheck.stage === "verify-document" &&
              proofCheck.checkedAt === locked.access.checkedAt &&
              proofCheck.companyId === companyId &&
              proofCheck.flowId === flowId &&
              proofCheck.sessionId === sessionId &&
              proofCheck.principal === servicePrincipalId &&
              proofCheck.purpose === purpose &&
              proofCheck.operationId === operationId &&
              proofCheck.backendPid === physical.backendPid &&
              proofCheck.xid === physical.xid &&
              proofCheck.loginRole === loginRole &&
              proofCheck.executionRole === executionRole &&
              proofCheck.workloadExpiresAt === workloadExpiresAt &&
              proofCheck.requestExpiresAt === selector.requestExpiresAt,
          );
          const verdict: PreparationVerdict = {
            ...proofCheck,
            verified: true,
            eligible: true,
            review: locked.review,
            journal: locked.journal,
            link: locked.link,
            recipient: locked.recipient,
            disclosureOperationId: locked.receipt.operationId,
            stageResult: locked.stageResult,
            selection: locked.selection,
          };
          const result = preparedDocument.parse(
            await withSubmitGuard(
              (beforeSubmit) =>
                commands.finish(structuredClone(verdict), beforeSubmit),
              live,
              invalidate,
            ),
          );
          requireDocument(
            result.operationId === operationId &&
              result.preparationId !== operationId &&
              result.deadline === initial.preparationDeadline &&
              same(result.selection, locked.selection) &&
              same(result.journal, locked.journal) &&
              same(result.artifacts, initial.artifacts),
          );
          return { result, checkedAt: locked.access.checkedAt };
        },
        (input) => {
          const ack = preparationCommit.parse(input);
          return {
            ...ack,
            result: { result: ack.result, checkedAt: ack.checkedAt },
          };
        },
        guard,
        invalidate,
      );

      const { result: preparation, checkedAt } = prepared.result;
      const { preparationId } = preparation;
      const audit = preparationAudit.parse(
        await observeAbort(
          database.readPreparation(
            selector,
            prepared.physical,
            preparationId,
            guard,
          ),
          watch.signal,
        ),
      );
      const { review, link, recipient, stageResult, receipt } =
        initial.authority;
      requireDocument(
        same(audit.selector, selector) &&
          same(audit.transaction, prepared.physical) &&
          audit.executionRole === executionRole &&
          same(audit.request, originalRequest(selector)) &&
          audit.scopeDigest === initial.scopeDigest &&
          audit.commitment === review.commitment &&
          audit.mode === review.mode &&
          audit.envelopeId === review.envelopeId &&
          audit.reviewRevisionId === review.reviewRevisionId &&
          audit.reviewRevisionNumber === review.reviewRevisionNumber &&
          audit.reviewExpiresAt === review.expiresAt &&
          audit.disclosureOperationId === receipt.operationId &&
          same(audit.link, link) &&
          same(audit.recipient, recipient) &&
          audit.stageResult === stageResult &&
          same(audit.result, preparation) &&
          audit.preparedAt >= checkedAt &&
          audit.checkedAt > audit.preparedAt &&
          Date.parse(audit.checkedAt) <= live() &&
          Date.parse(audit.preparedAt) < deadline,
      );

      const kind: DocumentOutput["kind"] =
        review.mode === "sealed"
          ? "sealed-ciphertext"
          : selection.command === "preview"
            ? "rendered-preview"
            : "normalized-pdf";
      const artifactScope = {
        companyId,
        envelopeId: review.envelopeId,
        reviewRevisionId: review.reviewRevisionId,
        commitment: review.commitment,
        mode: review.mode,
        operationId,
        preparationId,
        preparationTransaction: prepared.physical,
        preparedAt: audit.preparedAt,
        scopeDigest: audit.scopeDigest,
        journal: preparation.journal,
        selection: preparation.selection,
        artifacts: preparation.artifacts,
        kind,
        expiresAt: deadline,
      };
      const stage = () =>
        stageDocumentOutput(artifact, artifactScope, initial.rendition, guard);
      const staged = await withOriginalPreparation(
        guard,
        {
          scope: artifactScope,
          audit,
          authority: initial.stable,
          disclosure: initial.disclosure,
        },
        stage,
      );
      body = staged.body;
      const { output } = staged;

      const second = await readAuthority(Date.parse(audit.checkedAt));
      requireDocument(
        second.authority.access.checkedAt > audit.checkedAt &&
          same(second.stable, initial.stable) &&
          same(second.artifacts, preparation.artifacts) &&
          same(second.disclosure, initial.disclosure) &&
          second.scopeDigest === audit.scopeDigest,
      );
      const {
        link: confirmedLink,
        recipient: confirmedRecipient,
        stageResult: confirmedStage,
        ...scope
      } = second.stable;
      const verdict: DocumentReleaseVerdict = {
        verified: true,
        eligible: true,
        preparationId,
        operationId,
        request: originalRequest(selector),
        loginRole,
        executionRole,
        principal: servicePrincipalId,
        scope,
        link: confirmedLink,
        recipient: confirmedRecipient,
        stageResult: confirmedStage,
        artifacts: preparation.artifacts,
        output,
      };
      const released = await confirmOriginal(
        selector,
        database.runRelease.bind(database),
        async (physical, commands) => {
          requireDocument(
            physical.loginRole === loginRole &&
              physical.xid !== prepared.physical.xid &&
              physical.xid !== initial.disclosure.transaction.xid,
          );
          live();
          const result = releasedDocument.parse(
            await withSubmitGuard(
              (beforeSubmit) =>
                commands.accept(structuredClone(verdict), beforeSubmit),
              live,
              invalidate,
            ),
          );
          const { journal } = preparation;
          requireDocument(
            result.operationId === operationId &&
              result.preparationId === preparationId &&
              result.releaseId !== preparationId &&
              result.releaseId !== operationId &&
              result.deadline === preparation.deadline &&
              same(result.selection, preparation.selection) &&
              same(result.output, output) &&
              result.journal.companyId === companyId &&
              result.journal.envelopeId === review.envelopeId &&
              result.journal.count === journal.count + 1 &&
              result.journal.head !== journal.head,
          );
          return result;
        },
        releaseCommit.parse,
        guard,
        invalidate,
      );

      const { result } = released;
      const accessAudit = releaseAudit.parse(
        await observeAbort(
          database.readRelease(
            selector,
            released.physical,
            result.releaseId,
            guard,
          ),
          watch.signal,
        ),
      );
      requireDocument(
        accessAudit.companyId === companyId &&
          accessAudit.envelopeId === review.envelopeId &&
          accessAudit.transactionId === released.physical.xid &&
          accessAudit.preparationId === preparationId &&
          accessAudit.operationId === operationId &&
          accessAudit.releaseId === result.releaseId &&
          same(accessAudit.journal, result.journal) &&
          same(accessAudit.output, output) &&
          accessAudit.acceptedAt >= second.authority.access.checkedAt &&
          accessAudit.checkedAt > accessAudit.acceptedAt &&
          Date.parse(accessAudit.checkedAt) <= live() &&
          Date.parse(accessAudit.acceptedAt) < deadline,
      );

      const final = await readAuthority(Date.parse(accessAudit.checkedAt));
      const event = final.lastEvent;
      requireDocument(
        final.authority.access.checkedAt > accessAudit.checkedAt &&
          same(final.stable, { ...second.stable, journal: result.journal }) &&
          same(final.disclosure, initial.disclosure) &&
          same(final.artifacts, preparation.artifacts) &&
          event &&
          event.type ===
            (selection.command === "preview" ? "viewed" : "downloaded") &&
          event.principalKind === "recipient" &&
          event.principalId === review.assignmentId &&
          event.reviewRevisionId === review.reviewRevisionId &&
          event.sourceCommitment === review.commitment &&
          event.previousDigest === preparation.journal.head &&
          event.evidenceId === result.releaseId &&
          Date.parse(event.occurredAt) >= Date.parse(accessAudit.acceptedAt) &&
          Date.parse(event.occurredAt) <= Date.parse(accessAudit.checkedAt) &&
          digestSigningEvent(event) === result.journal.head &&
          body,
      );

      request = undefined;
      const response = sendDocumentOutput(
        body,
        output,
        deadline,
        guard,
        invalidate,
      );
      responseOwnsBody = true;
      return response;
    } catch {
      return unavailable();
    } finally {
      if (!responseOwnsBody) invalidate();
    }
  }

  return (input: unknown, options: Options) => {
    if (!takeAdmittedDocument(input)) return Promise.resolve(unavailable());
    const { request, command, ordinal } = input;
    return complete(request, { command, ordinal }, options);
  };
}
