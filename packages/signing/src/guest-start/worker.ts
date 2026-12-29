// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  configuration,
  time,
  type Configuration,
} from "../guest-proofs/contracts.ts";
import { loadGuestProofs } from "../guest-proofs/worker.ts";
import { startCommit, startDispatch, type StartDispatch } from "./contracts.ts";

type IssuedStart = ReturnType<ReturnType<typeof loadGuestProofs>["issueStart"]>;

function creationInput(
  configured: Configuration,
  request: StartDispatch,
  durable: IssuedStart["durable"],
) {
  Object.freeze(durable.current.context);
  Object.freeze(durable.current);
  Object.freeze(durable.binding);
  return Object.freeze({
    operationId: request.operationId,
    companyId: configured.companyId,
    origin: configured.origin,
    family: request.family,
    flowId: durable.binding.flowId,
    keyGeneration: configured.keyGeneration,
    durable: Object.freeze(durable),
  });
}

type CreateAndCommit = (
  input: ReturnType<typeof creationInput>,
  signal: AbortSignal,
) => Promise<unknown>;

/** Configure only in the credential worker with its qualified transaction adapter. */
export function loadGuestStartWorker(
  settings: Configuration,
  trustedNow: () => number,
  createAndCommit: CreateAndCommit,
) {
  const proofs = loadGuestProofs(settings);
  const configured = configuration.parse(settings);

  /** Accept one dispatch from the authenticated broker. */
  return function beginGuestStart(input: unknown) {
    const parsed = startDispatch.safeParse(input);
    if (!parsed.success || parsed.data.origin !== configured.origin) return;
    const request: StartDispatch = parsed.data;

    const cancellation = new AbortController();
    let started = false;
    let closed = false;
    let issued: IssuedStart | undefined;

    async function complete() {
      if (started || closed) return;
      started = true;

      try {
        const startedAt = time.parse(trustedNow());
        if (closed) return;
        issued = proofs.issueStart(request.family, startedAt);
        const result = await createAndCommit(
          creationInput(configured, request, issued.durable),
          cancellation.signal,
        );

        if (!issued) return;
        const commit = startCommit.safeParse(result);
        if (
          !commit.success ||
          commit.data.operationId !== request.operationId ||
          commit.data.flowId !== issued.durable.binding.flowId
        ) {
          return;
        }

        const now = time.parse(trustedNow());
        if (
          !issued ||
          now < startedAt ||
          now >= issued.durable.binding.expiresAt
        ) {
          return;
        }

        return {
          operationId: request.operationId,
          expiresAt: issued.durable.binding.expiresAt,
          cookie: issued.cookie,
          tab: issued.tab,
        };
      } catch {
        return;
      } finally {
        issued = undefined;
        closed = true;
      }
    }

    function abort() {
      if (closed) return;
      issued = undefined;
      closed = true;
      cancellation.abort();
    }

    return Object.freeze({ complete, abort });
  };
}
