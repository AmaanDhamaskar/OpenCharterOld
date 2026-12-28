// SPDX-License-Identifier: AGPL-3.0-or-later

import { Buffer } from "node:buffer";
import {
  createHmac,
  createSecretKey,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import * as contract from "./contracts.ts";

const invalidIssue = "Unable to issue guest proof.";
const invalidKey = "Invalid guest proof configuration.";

type Anchor = Omit<contract.Binding, "cookieVerifier" | "tabVerifier">;
type Command = contract.OrdinaryCommand | "continue";

function invitationFields(value: contract.Challenge) {
  const { scope } = value;
  return [
    scope.companyId,
    scope.envelopeId,
    scope.reviewRevisionId,
    scope.assignmentId,
    scope.purpose,
    scope.attemptId,
    value.invitationId,
    value.invitationVerifier,
    value.invitationExpiresAt,
  ];
}

function challengeFields(value: contract.Challenge) {
  return [
    ...invitationFields(value),
    value.challengeId,
    value.issuedAt,
    value.expiresAt,
  ];
}

function sameInvitation(left: contract.Challenge, right: contract.Challenge) {
  return (
    JSON.stringify(invitationFields(left)) ===
    JSON.stringify(invitationFields(right))
  );
}

function commandDeadline(stage: contract.Stage, command: Command) {
  return command === "verify" && stage.stage === "code"
    ? Math.min(stage.expiresAt, stage.challenge.expiresAt)
    : stage.expiresAt;
}

function target(stage: contract.Stage) {
  return stage.stage === "code" ? stage.challenge.challengeId : null;
}

/** Parse only a candidate locator for a bounded lookup in the configured company. */
export function readGuestFlowId(cookie: unknown) {
  return contract.readCookie(cookie)?.id;
}

/** Configure only in the guest worker, with a dedicated key independent of T13. */
export function loadGuestProofs(settings: contract.Configuration) {
  const config = contract.configuration.safeParse(settings);
  const secret = process.env.APP_SIGNING_GUEST_PROOF_KEY;
  if (
    !config.success ||
    !secret ||
    secret.length !== 44 ||
    !/^[A-Za-z0-9+/]{43}=$/.test(secret)
  ) {
    throw new Error(invalidKey);
  }
  const configuration = config.data;
  const bytes = Buffer.from(secret, "base64");
  const key = (() => {
    try {
      if (
        bytes.length !== contract.secretBytes ||
        bytes.toString("base64") !== secret
      ) {
        throw new Error(invalidKey);
      }
      return createSecretKey(bytes);
    } catch {
      throw new Error(invalidKey);
    } finally {
      bytes.fill(0);
    }
  })();

  function mac(
    domain: "binding" | "tab" | "command",
    binding: Anchor,
    ...fields: unknown[]
  ) {
    const input = [
      "opencharter",
      "guest-proofs",
      1,
      domain,
      binding.keyGeneration,
      binding.companyId,
      binding.origin,
      binding.family,
      binding.flowId,
      binding.bindingGeneration,
      binding.startedAt,
      binding.expiresAt,
      ...fields,
    ];
    return createHmac("sha256", key).update(JSON.stringify(input)).digest();
  }

  function commandMac(
    binding: contract.Binding,
    stage: contract.Stage,
    command: Command,
    secret: string,
  ) {
    return mac(
      "command",
      binding,
      "gc1",
      binding.cookieVerifier,
      binding.tabVerifier,
      command,
      stage.stage,
      stage.generation,
      stage.issuedAt,
      stage.expiresAt,
      commandDeadline(stage, command),
      command === "continue"
        ? stage.stage === "redeem"
          ? "redeem"
          : "resend"
        : null,
      stage.stage === "code" ? challengeFields(stage.challenge) : null,
      secret,
    );
  }

  function matches(expected: Buffer, verifier: string) {
    return timingSafeEqual(expected, Buffer.from(verifier, "base64url"));
  }

  function checkBinding(input: contract.Binding, now: number) {
    const value = contract.binding.parse(input);
    if (
      value.companyId !== configuration.companyId ||
      value.origin !== configuration.origin ||
      value.keyGeneration !== configuration.keyGeneration ||
      now < value.startedAt ||
      now >= value.expiresAt
    ) {
      throw new Error(invalidIssue);
    }
    return value;
  }

  function liveStage(
    binding: contract.Binding,
    stage: contract.Stage,
    now: number,
  ) {
    if (
      stage.flowId !== binding.flowId ||
      stage.issuedAt < binding.startedAt ||
      stage.issuedAt > now ||
      stage.expiresAt > binding.expiresAt ||
      now >= stage.expiresAt
    ) {
      return false;
    }

    if (stage.stage === "redeem") {
      return (
        stage.issuedAt === binding.startedAt &&
        stage.expiresAt === binding.expiresAt
      );
    }
    const { challenge } = stage;
    return (
      challenge.scope.companyId === binding.companyId &&
      (challenge.scope.purpose === "view") === (binding.family === "viewer") &&
      challenge.issuedAt >= binding.startedAt &&
      challenge.issuedAt <= stage.issuedAt
    );
  }

  function readRequest(binding: contract.Binding, rawRequest: unknown) {
    const request = contract.request.parse(rawRequest);
    const cookie = contract.readCookie(request.cookie);
    const tab = contract.readProof(request.tab, "gt1");
    const proof = contract.readProof(request.proof, "gc1");
    if (
      !cookie ||
      !tab ||
      !proof ||
      cookie.id !== binding.flowId ||
      request.flowId !== binding.flowId ||
      request.origin !== binding.origin ||
      !matches(
        mac("binding", binding, "gb1", cookie.secret),
        binding.cookieVerifier,
      ) ||
      !matches(
        mac("tab", binding, "gt1", binding.cookieVerifier, tab),
        binding.tabVerifier,
      )
    ) {
      return undefined;
    }
    return { challengeId: request.challengeId, proof };
  }

  function newCommand(
    binding: contract.Binding,
    stage: contract.Stage,
    command: Command,
  ) {
    const secret = randomBytes(contract.secretBytes).toString("base64url");
    const verifier = commandMac(binding, stage, command, secret).toString(
      "base64url",
    );
    return { proof: "gc1." + secret, verifier };
  }

  const worker = {
    issueStart(family: contract.Family, now: number) {
      try {
        const startedAt = contract.time.parse(now);
        const anchor: Anchor = {
          ...configuration,
          family: contract.family.parse(family),
          flowId: randomUUID(),
          bindingGeneration: 1,
          startedAt,
          expiresAt: contract.time.parse(startedAt + contract.bindingWindow),
        };
        const cookie = randomBytes(contract.secretBytes).toString("base64url");
        const tab = randomBytes(contract.secretBytes).toString("base64url");
        const cookieVerifier = mac("binding", anchor, "gb1", cookie).toString(
          "base64url",
        );
        const tabMac = mac("tab", anchor, "gt1", cookieVerifier, tab);
        const tabVerifier = tabMac.toString("base64url");
        const binding: contract.Binding = {
          ...anchor,
          cookieVerifier,
          tabVerifier,
        };
        const context = {
          stage: "redeem" as const,
          generation: 1 as const,
          flowId: binding.flowId,
          issuedAt: startedAt,
          expiresAt: binding.expiresAt,
        };
        const redeem = newCommand(binding, context, "redeem");
        const next = newCommand(binding, context, "continue");
        const logout = newCommand(binding, context, "logout");
        return {
          cookie: "gb1." + binding.flowId + "." + cookie,
          tab: {
            flowId: binding.flowId,
            proof: "gt1." + tab,
            commands: {
              redeem: redeem.proof,
              continue: next.proof,
              logout: logout.proof,
            },
          },
          durable: {
            binding,
            current: {
              context,
              redeem: redeem.verifier,
              continue: next.verifier,
              logout: logout.verifier,
            },
          },
        };
      } catch {
        throw new Error(invalidIssue);
      }
    },

    issueCodeEntry(
      input: contract.Binding,
      previous: contract.Current,
      candidate: contract.Challenge,
      liveUntil: number,
      now: number,
    ) {
      try {
        contract.time.parse(now);
        const binding = checkBinding(input, now);
        const { context: source } = contract.current.parse(previous);
        const challenge = contract.challenge.parse(candidate);
        const expiresAt = Math.min(
          source.expiresAt,
          contract.time.parse(liveUntil),
        );
        const context = {
          stage: "code" as const,
          generation: source.generation + 1,
          flowId: binding.flowId,
          issuedAt: now,
          expiresAt,
          challenge,
        };
        if (
          !liveStage(binding, source, now) ||
          !liveStage(binding, context, now) ||
          context.generation > 0xffff_ffff
        ) {
          throw new Error(invalidIssue);
        }

        if (
          source.stage === "code" &&
          !sameInvitation(source.challenge, challenge)
        ) {
          throw new Error(invalidIssue);
        }
        if (
          source.stage === "code" &&
          source.challenge.challengeId === challenge.challengeId
        ) {
          if (
            JSON.stringify(challengeFields(source.challenge)) !==
            JSON.stringify(challengeFields(challenge))
          ) {
            throw new Error(invalidIssue);
          }
        } else if (
          challenge.issuedAt < source.issuedAt ||
          challenge.expiresAt > expiresAt ||
          now >= challenge.expiresAt ||
          (source.stage === "redeem" && now >= challenge.invitationExpiresAt)
        ) {
          throw new Error(invalidIssue);
        }

        const verify = newCommand(binding, context, "verify");
        const resend = newCommand(binding, context, "resend");
        const next = newCommand(binding, context, "continue");
        const logout = newCommand(binding, context, "logout");
        return {
          tab: {
            flowId: binding.flowId,
            challengeId: challenge.challengeId,
            commands: {
              verify: verify.proof,
              resend: resend.proof,
              continue: next.proof,
              logout: logout.proof,
            },
          },
          durable: {
            current: {
              context,
              verify: verify.verifier,
              resend: resend.verifier,
              continue: next.verifier,
              logout: logout.verifier,
            },
          },
        };
      } catch {
        throw new Error(invalidIssue);
      }
    },

    verifyCurrent(
      input: contract.Binding,
      stored: contract.Current,
      rawRequest: unknown,
      command: contract.OrdinaryCommand,
      eligibility: contract.Live,
      now: number,
    ) {
      try {
        contract.time.parse(now);
        const binding = checkBinding(input, now);
        const current = contract.current.parse(stored);
        const stage = current.context;
        const live = contract.live.parse(eligibility);
        const operation = contract.ordinaryCommand.parse(command);
        const request = readRequest(binding, rawRequest);
        if (
          !request ||
          request.challengeId !== target(stage) ||
          (live.challenge?.id ?? null) !== target(stage) ||
          live.challenge?.state === "retired" ||
          !liveStage(binding, stage, now) ||
          now >= Math.min(commandDeadline(stage, operation), live.expiresAt)
        ) {
          return false;
        }

        if (operation === "verify" && live.challenge?.state !== "pending")
          return false;
        if (operation === "redeem" && "redeem" in current) {
          return matches(
            commandMac(binding, stage, operation, request.proof),
            current.redeem,
          );
        }
        if (
          (operation === "verify" || operation === "resend") &&
          "verify" in current
        ) {
          return matches(
            commandMac(binding, stage, operation, request.proof),
            current[operation],
          );
        }
        return (
          operation === "logout" &&
          matches(
            commandMac(binding, stage, operation, request.proof),
            current.logout,
          )
        );
      } catch {
        return false;
      }
    },

    /** Call only after independently matching the exact committed issuance under lock. */
    verifyRetainedContinue(
      input: contract.Binding,
      retained: contract.Retained,
      stored: contract.Current,
      rawRequest: unknown,
      eligibility: contract.Live,
      now: number,
    ) {
      try {
        contract.time.parse(now);
        const binding = checkBinding(input, now);
        const { context: current } = contract.current.parse(stored);
        const storedProof = contract.retained.parse(retained);
        const { source } = storedProof;
        const request = readRequest(binding, rawRequest);
        const live = contract.live.parse(eligibility);
        if (
          !request ||
          current.stage !== "code" ||
          request.challengeId !== target(source) ||
          live.challenge?.state !== "pending" ||
          live.challenge.id !== current.challenge.challengeId ||
          !liveStage(binding, source, now) ||
          !liveStage(binding, current, now) ||
          storedProof.firstResultGeneration !== source.generation + 1 ||
          storedProof.firstResultGeneration > current.generation ||
          storedProof.resultInvitationId !== current.challenge.invitationId ||
          storedProof.resultChallengeId !== current.challenge.challengeId ||
          current.challenge.issuedAt < source.issuedAt ||
          now >= storedProof.expiresAt ||
          now >= current.challenge.expiresAt ||
          now >= live.expiresAt
        ) {
          return false;
        }

        if (source.stage === "redeem") {
          if (now >= current.challenge.invitationExpiresAt) return false;
        } else if (
          source.challenge.challengeId === current.challenge.challengeId ||
          !sameInvitation(source.challenge, current.challenge)
        ) {
          return false;
        }

        const expected = commandMac(binding, source, "continue", request.proof);
        return matches(expected, storedProof.verifier);
      } catch {
        return false;
      }
    },
  };
  return worker;
}
