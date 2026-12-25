import "server-only";

import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { ComplianceReadControls } from "../compliance/access.ts";
import type { ObligationTarget } from "../compliance/operations.ts";
import { readExactObligation } from "./evidence/compliance.ts";
import {
  AgentRunError,
  openAgentRunSession,
  readAgentRunGrant,
  withAgentRunDeadline,
} from "./run/index.ts";
import type { RunActivity } from "./run/transport.ts";

async function readScope(activity: RunActivity) {
  const session = await openAgentRunSession(activity);
  const { companyId, userId, bearer } = session;
  const run = await readAgentRunGrant(
    session,
    "compliance",
    "compliance_close",
    activity,
  );
  const controls: ComplianceReadControls = {
    companyId,
    userId,
    bearer,
    signal: activity.signal,
  };
  const authority = {
    run,
    // The encrypted server action captures the digest, never the bearer.
    sessionDigest: createHash("sha256").update(bearer).digest("hex"),
  };
  return { authority, controls };
}

type ClosureScope = Awaited<ReturnType<typeof readScope>>;
export type ClosureSelectionAuthority = ClosureScope["authority"];

/** Check the displayed obligation and original authority around each read. */
export function withClosureSelection<T>(
  displayed: ObligationTarget,
  expected: ClosureSelectionAuthority | undefined,
  read: (scope: ClosureScope) => Promise<T>,
) {
  return withAgentRunDeadline(
    new AbortController().signal,
    async (activity) => {
      const scope = await readScope(activity);
      const { authority, controls } = scope;
      if (
        controls.companyId !== displayed.companyId ||
        (expected && !isDeepStrictEqual(authority, expected))
      ) {
        throw new AgentRunError("forbidden");
      }

      await readExactObligation(
        {
          kind: "exact",
          obligationId: displayed.obligationId,
          revision: displayed.revision,
          status: "open",
        },
        controls,
      );
      const result = await read(scope);
      const latest = await readScope(activity);
      if (!isDeepStrictEqual(latest.authority, authority))
        throw new AgentRunError("forbidden");
      return result;
    },
  );
}
