// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import { setImmediate } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadGuestCredentials } from "../guest-credentials.ts";
import { invitationUs } from "./invitation-checks.ts";
import {
  committedClaim,
  committedIssuance,
  issuanceReceipt,
  type SubscribeInvitationCancellation,
} from "./invitation-contracts.ts";
import { fixture, id } from "./invitation-issuer.fixture.ts";
import { createInitialInvitationIssuer } from "./invitation-issuer.ts";

const issuers = new Set<ReturnType<typeof createInitialInvitationIssuer>>();

beforeEach(() => {
  vi.stubEnv("APP_SIGNING_GUEST_KEY", Buffer.alloc(32, 17).toString("base64"));
});

afterEach(() => {
  for (const issuer of issuers) issuer.dispose();
  issuers.clear();
  vi.unstubAllEnvs();
});

function setup(purpose: "sign" | "view" = "sign") {
  const test = fixture(purpose);
  const issuer = createInitialInvitationIssuer(test.adapters, test.worker);
  const cancellation = new AbortController();
  issuers.add(issuer);
  return {
    ...test,
    cancellation,
    dispose: issuer.dispose,
    issue: (reference: unknown = test.issueRef, signal = cancellation.signal) =>
      issuer.issue(reference, signal),
    consume: (
      reference: unknown = test.dispatchRef,
      signal = new AbortController().signal,
    ) =>
      issuer.consume(
        test.operation.companyId,
        test.operation.operationId,
        reference,
        signal,
      ),
  };
}

function observeWindowSubscription(
  test: ReturnType<typeof setup>,
  observe: (onCancel: SubscribeInvitationCancellation) => void,
) {
  const authenticate = test.adapters.authenticate;
  test.adapters.authenticate = (reference, onCancel) => {
    observe(onCancel);
    return authenticate(reference, onCancel);
  };
}

function stopIncomingAbortPropagation(test: ReturnType<typeof setup>) {
  const stopped = vi.fn((event: Event) => event.stopImmediatePropagation());
  test.cancellation.signal.addEventListener("abort", stopped, { once: true });
  return stopped;
}

function throwDuringCleanup(): void {
  throw new Error("Synthetic private notification failure.");
}

async function rejectDuringCleanup(): Promise<void> {
  await setImmediate();
  throwDuringCleanup();
}

describe("initial signing invitation issuer", () => {
  it.each(["sign", "view"] as const)(
    "holds one real initial %s invitation through the confirmed handoff",
    async (purpose) => {
      const test = setup(purpose);
      const result = await test.issue();
      expect(result === "retained").toBe(true);
      expect(test.state.claimCommits).toBe(1);
      expect(test.state.issueCommits).toBe(1);
      const command = test.state.command!;
      expect(command.expiresAtUs - test.startUs).toBe(invitationUs);
      expect(command.dispatchDeadlineUs - test.startUs).toBe(5_000_000);
      expect(test.acceptDispatch).toHaveBeenCalledTimes(0);

      const outcomes = await Promise.all([test.consume(), test.consume()]);
      expect(outcomes).toEqual(["consumed", "unavailable"]);
      expect(await test.consume()).toBe("unavailable");
      expect(test.acceptDispatch).toHaveBeenCalledTimes(1);
      const [, binding, bearer] = test.acceptDispatch.mock.calls[0]!;
      const credentials = loadGuestCredentials(test.worker.keyVersion);
      const verified = credentials.verifyInvitation(
        bearer,
        test.operation.companyId,
        purpose,
        test.startUs / 1000,
      );
      expect(verified?.verifier === command.verifier).toBe(true);
      expect(verified?.scope).toEqual({
        companyId: command.companyId,
        envelopeId: command.envelopeId,
        reviewRevisionId: command.reviewRevisionId,
        assignmentId: command.assignmentId,
        purpose,
        attemptId: null,
      });
      expect(verified?.expiresAt).toBe(command.expiresAtUs / 1000);
      expect(binding.issuanceId).toBe(id(40));
      expect(binding.workerInstanceId).toBe(test.worker.instanceId);
    },
  );

  it("admits only one concurrent sequence for the same operation", async () => {
    const test = setup();
    const outcomes = await Promise.all([test.issue(), test.issue()]);
    expect(outcomes.sort()).toEqual(["retained", "unavailable"]);
    expect(test.state.claimWrites).toBe(1);
    expect(test.state.issueWrites).toBe(1);
  });

  it("rejects invalid references and the wrong workload", async () => {
    const test = setup();
    expect(await test.issue(id(96))).toBe("unavailable");
    test.hooks.authenticate = (value) => ({
      ...value,
      workloadPrincipalId: id(96),
    });
    expect(await test.issue()).toBe("unavailable");
    expect(test.state.claimWrites).toBe(0);
    expect(test.state.issueWrites).toBe(0);
  });

  it("requires the approved tenant and reviewed assignment", async () => {
    const test = setup("view");
    test.hooks.checkClaim = (value) => ({
      ...value,
      decision: { ...value.decision, action: "approve_send" },
    });
    expect(await test.issue()).toBe("unavailable");
    test.hooks.checkClaim = (value) => ({
      ...value,
      liveAssignment: { ...value.liveAssignment, assignmentId: id(96) },
    });
    expect(await test.issue()).toBe("unavailable");
    test.hooks.checkClaim = (value) => ({
      ...value,
      decision: { ...value.decision, companyId: id(96) },
    });
    expect(await test.issue()).toBe("unavailable");
    expect(test.state.claimWrites).toBe(0);
    expect(test.state.issueWrites).toBe(0);
  });

  it.each(["stageBinding", "documentGrantBinding", "sourceBinding"] as const)(
    "stops after the claim when the checked %s changes",
    async (field) => {
      const test = setup();
      test.hooks.checkIssue = (value) => ({
        ...value,
        [field]: "9".repeat(64),
      });
      expect(await test.issue()).toBe("unavailable");
      expect(test.state.claimCommits).toBe(1);
      expect(test.state.issueWrites).toBe(0);
    },
  );

  it("stops when the director or administrator changes", async () => {
    const director = setup();
    director.hooks.checkIssue = (value) => ({
      ...value,
      mailbox: { ...value.mailbox, directorBinding: "9".repeat(64) },
    });
    expect(await director.issue()).toBe("unavailable");
    expect(director.state.issueWrites).toBe(0);

    const admin = setup();
    admin.hooks.checkIssue = (value) => ({
      ...value,
      decision: {
        ...value.decision,
        membershipVersion: "2027-01-01T00:00:00.000002Z",
      },
    });
    expect(await admin.issue()).toBe("unavailable");
    expect(admin.state.issueWrites).toBe(0);
  });

  it.each([
    ["beforeClaimWrite", 0],
    ["beforeClaimCommit", 1],
  ] as const)(
    "rejects credential expiry at the %s gate",
    async (gate, claimWrites) => {
      const test = setup();
      const remainingUs = 4_000_000;
      test.hooks.checkClaim = (value) => ({
        ...value,
        credentialUntilUs: test.startUs + remainingUs,
      });
      test.hooks[gate] = () => test.advance(remainingUs);

      expect(await test.issue()).toBe("unavailable");
      expect(test.state.claimWrites).toBe(claimWrites);
      expect(test.state.claimCommits).toBe(0);
      expect(test.state.issueWrites).toBe(0);
    },
  );

  it("requires the committed claim and original lease", async () => {
    const crossed = setup();
    crossed.hooks.claimReply = (input) => {
      const value = committedClaim.parse(input);
      value.receipt.claimCommandId = id(96);
      return value;
    };
    expect(await crossed.issue()).toBe("unavailable");
    expect(crossed.state.issueWrites).toBe(0);

    const takeover = setup();
    takeover.hooks.latestClaim = (value) => ({
      ...value,
      workerInstanceId: id(96),
      fence: value.fence + 1,
    });
    expect(await takeover.issue()).toBe("unavailable");
    expect(takeover.state.issueWrites).toBe(0);
  });

  it("rolls back a crossed custody row before commit", async () => {
    const test = setup();
    test.hooks.issueWrite = (input) => {
      const value = issuanceReceipt.parse(input);
      value.custody.ownerId = id(96);
      return value;
    };
    expect(await test.issue()).toBe("unavailable");
    expect(test.state.issueWrites).toBe(1);
    expect(test.state.issueCommits).toBe(0);
    expect(await test.consume()).toBe("unavailable");
  });

  it.each(["credential", "closure", "audit"] as const)(
    "discards custody after a crossed committed %s receipt",
    async (part) => {
      const test = setup();
      test.hooks.issueReply = (input) => {
        const value = committedIssuance.parse(input);
        value.receipt[part].issuanceId = id(96);
        return value;
      };
      expect(await test.issue()).toBe("unavailable");
      expect(test.state.issueCommits).toBe(1);
      expect(await test.consume()).toBe("unavailable");
      expect(test.acceptDispatch).toHaveBeenCalledTimes(0);
    },
  );

  it("discards custody on rollback or uncertain commit", async () => {
    const aborted = setup();
    aborted.hooks.issueCommit = async () => {
      throw new Error("Synthetic private adapter detail.");
    };
    expect(await aborted.issue()).toBe("unavailable");
    expect(await aborted.consume()).toBe("unavailable");
    expect(aborted.state.issueCommits).toBe(0);

    const ambiguous = setup();
    ambiguous.hooks.issueReply = () => undefined;
    expect(await ambiguous.issue()).toBe("unavailable");
    expect(await ambiguous.consume()).toBe("unavailable");
    expect(ambiguous.state.issueCommits).toBe(1);
  });

  it("drops a receipt arriving at the dispatch deadline", async () => {
    const test = setup();
    test.hooks.issueCommit = async () => test.advance(5_000_000);
    expect(await test.issue()).toBe("unavailable");
    expect(test.state.issueCommits).toBe(1);
    expect(await test.consume()).toBe("unavailable");
  });

  it("drops custody on cancellation, expiry or clock step", async () => {
    const cancelled = setup();
    expect(await cancelled.issue()).toBe("retained");
    cancelled.cancellation.abort();
    expect(await cancelled.consume()).toBe("unavailable");

    const expired = setup();
    expect(await expired.issue()).toBe("retained");
    expired.advance(5_000_000);
    expect(await expired.consume()).toBe("unavailable");

    const stepped = setup();
    expect(await stepped.issue()).toBe("retained");
    stepped.stepClock();
    expect(await stepped.consume()).toBe("unavailable");
    expect(stepped.acceptDispatch).toHaveBeenCalledTimes(0);
  });

  it("releases a retained slot when the incoming signal stops abort propagation", async () => {
    const test = setup();
    const stopped = stopIncomingAbortPropagation(test);
    expect(await test.issue()).toBe("retained");

    test.cancellation.abort();
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(await test.consume()).toBe("unavailable");

    const claim = vi.fn(async () => undefined);
    test.adapters.claim = claim;
    const retry = await test.issue(test.issueRef, new AbortController().signal);
    expect(retry).toBe("unavailable");
    expect(claim).toHaveBeenCalledTimes(1);
    expect(test.acceptDispatch).toHaveBeenCalledTimes(0);
  });

  it("settles pending issuance when the incoming signal stops abort propagation", async () => {
    const test = setup();
    const stopped = stopIncomingAbortPropagation(test);
    const stalled = vi.fn(() => new Promise<never>(() => {}));
    test.adapters.issue = stalled;
    const issuing = test.issue();
    await vi.waitFor(() => expect(stalled).toHaveBeenCalledTimes(1));

    test.cancellation.abort();
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(await issuing).toBe("unavailable");
    expect(test.state.issueWrites).toBe(0);
    expect(await test.consume()).toBe("unavailable");
  });

  it("releases the original owner without reading a shadowed incoming abort getter", async () => {
    const test = setup();
    const readAborted = vi.fn(() => true);
    const notified = vi.fn();
    observeWindowSubscription(test, (onCancel) => {
      onCancel(notified);
    });
    Object.defineProperty(test.cancellation.signal, "aborted", {
      get: readAborted,
    });
    expect(await test.issue()).toBe("retained");

    test.cancellation.abort();
    expect(notified).toHaveBeenCalledTimes(1);
    expect(readAborted).toHaveBeenCalledTimes(0);
    expect(await test.consume()).toBe("unavailable");

    // A separate invocation can reserve the freed slot and reach the claim adapter.
    const claim = vi.fn(async () => undefined);
    test.adapters.claim = claim;
    expect(await test.issue(test.issueRef, new AbortController().signal)).toBe(
      "unavailable",
    );
    expect(claim).toHaveBeenCalledTimes(1);
    expect(test.acceptDispatch).toHaveBeenCalledTimes(0);
  });

  it("bounds active notifications and releases unsubscribed slots", async () => {
    const test = setup();
    let subscribe: SubscribeInvitationCancellation | undefined;
    observeWindowSubscription(test, (onCancel) => {
      subscribe = onCancel;
    });
    expect(await test.issue()).toBe("retained");

    const unsubscribed = vi.fn();
    const unsubscribe = subscribe!(unsubscribed);
    const notified = vi.fn();
    for (let index = 0; index < 15; index++) {
      subscribe!(notified);
    }
    expect(() => subscribe!(notified)).toThrow(
      "Initial invitation unavailable.",
    );
    unsubscribe();
    unsubscribe();
    subscribe!(notified);

    test.cancellation.abort();
    test.dispose();
    expect(unsubscribed).not.toHaveBeenCalled();
    expect(notified).toHaveBeenCalledTimes(16);
    expect(() => subscribe!(notified)).toThrow(
      "Initial invitation unavailable.",
    );
    expect(await test.consume()).toBe("unavailable");
  });

  it.each([
    ["throws synchronously", throwDuringCleanup],
    ["rejects asynchronously", rejectDuringCleanup],
  ] as const)(
    "settles stalled issuance when a cleanup callback %s",
    async (_description, failCleanup) => {
      const test = setup();
      const failing = vi.fn(failCleanup);
      const later = vi.fn();
      const stalled = vi.fn<typeof test.adapters.issue>(
        (_owner, _operation, _execute, _beforeCommit, onCancel) => {
          onCancel(failing);
          onCancel(later);
          return new Promise<never>(() => {});
        },
      );
      test.adapters.issue = stalled;
      const issuing = test.issue();
      await vi.waitFor(() => expect(stalled).toHaveBeenCalledTimes(1));

      test.cancellation.abort();
      expect(await issuing).toBe("unavailable");
      await setImmediate();
      test.dispose();
      expect(failing).toHaveBeenCalledTimes(1);
      expect(later).toHaveBeenCalledTimes(1);
      expect(test.state.issueWrites).toBe(0);
      expect(await test.consume()).toBe("unavailable");
    },
  );

  it.each(["owner", "invocation"] as const)(
    "settles stalled dispatch after %s cancellation despite cleanup failures",
    async (source) => {
      const test = setup();
      const invocation = new AbortController();
      const notifyWindow = vi.fn(throwDuringCleanup);
      const notifyDispatch = vi.fn(rejectDuringCleanup);
      const later = vi.fn();
      observeWindowSubscription(test, (onCancel) => {
        onCancel(notifyWindow);
      });
      const stalled = vi.fn<typeof test.adapters.confirmDispatch>(
        (_reference, _binding, onCancel) => {
          onCancel(notifyDispatch);
          onCancel(later);
          return new Promise<never>(() => {});
        },
      );
      test.adapters.confirmDispatch = stalled;
      expect(await test.issue()).toBe("retained");
      const consuming = test.consume(test.dispatchRef, invocation.signal);
      await vi.waitFor(() => expect(stalled).toHaveBeenCalledTimes(1));

      const cancellation = source === "owner" ? test.cancellation : invocation;
      cancellation.abort();
      expect(await consuming).toBe("unavailable");
      await setImmediate();
      test.cancellation.abort();
      invocation.abort();
      test.dispose();
      expect(notifyWindow).toHaveBeenCalledTimes(1);
      expect(notifyDispatch).toHaveBeenCalledTimes(1);
      expect(later).toHaveBeenCalledTimes(1);
      expect(test.acceptDispatch).toHaveBeenCalledTimes(0);
      expect(await test.consume()).toBe("unavailable");
    },
  );

  it.each(["consumed", "unavailable"] as const)(
    "preserves %s after handoff when dispatch cleanup rejects",
    async (outcome) => {
      const test = setup();
      const notified = vi.fn(rejectDuringCleanup);
      const confirmDispatch = test.adapters.confirmDispatch;
      test.adapters.confirmDispatch = (reference, binding, onCancel) => {
        onCancel(notified);
        return confirmDispatch(reference, binding, onCancel);
      };
      if (outcome === "unavailable") {
        test.acceptDispatch.mockImplementation(() => {
          throw new Error("Synthetic private handoff failure.");
        });
      }

      expect(await test.issue()).toBe("retained");
      expect(await test.consume()).toBe(outcome);
      await setImmediate();
      test.dispose();
      expect(notified).toHaveBeenCalledTimes(1);
      expect(test.acceptDispatch).toHaveBeenCalledTimes(1);
      expect(await test.consume()).toBe("unavailable");
    },
  );

  it("notifies subscribers only after synchronous handoff", async () => {
    const test = setup();
    const invocation = new AbortController();
    const order: string[] = [];
    const confirmDispatch = test.adapters.confirmDispatch;
    test.adapters.confirmDispatch = async (reference, binding, onCancel) => {
      onCancel(() => {
        order.push("cleanup");
        test.advance(5_000_000);
        invocation.abort();
      });
      return confirmDispatch(reference, binding, onCancel);
    };
    test.acceptDispatch.mockImplementation(() => {
      order.push(invocation.signal.aborted ? "cancelled handoff" : "handoff");
      return undefined;
    });

    expect(await test.issue()).toBe("retained");
    expect(await test.consume(test.dispatchRef, invocation.signal)).toBe(
      "consumed",
    );
    expect(order).toEqual(["handoff", "cleanup"]);
    expect(await test.consume()).toBe("unavailable");
  });

  it("drops custody after an invalid first handoff", async () => {
    const test = setup();
    expect(await test.issue()).toBe("retained");
    expect(await test.consume(id(96))).toBe("unavailable");
    expect(await test.consume()).toBe("unavailable");
    expect(test.acceptDispatch).toHaveBeenCalledTimes(0);
  });
});
