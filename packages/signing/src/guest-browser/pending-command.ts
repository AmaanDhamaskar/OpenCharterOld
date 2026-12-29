// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";
import type { ProofRequest } from "../guest-proofs/contracts.ts";
import { closed, encodedSecret, flowId, uuid } from "./contracts.ts";

export type PendingCommand =
  | "redeem"
  | "verify"
  | "resend"
  | "continue"
  | "logout";

const decimalVersion = /^[1-9][0-9]{0,15}$/;
const decimalTime = /^(?:0|[1-9][0-9]{0,15})$/;

// Check the T13 wire representation only. The worker authenticates the opaque value.
const invitation = z
  .string()
  .max(329)
  .refine((value) => {
    const [
      version,
      key,
      company,
      envelope,
      review,
      assignment,
      purpose,
      attempt,
      expiry,
      nonce,
      tag,
      ...extra
    ] = value.split(".");
    const allowedAttempt =
      purpose === "final-confirmation"
        ? uuid.safeParse(attempt).success
        : (purpose === "sign" || purpose === "view") && attempt === "-";
    return (
      version === "gi1" &&
      extra.length === 0 &&
      decimalVersion.test(key) &&
      Number.isSafeInteger(Number(key)) &&
      [company, envelope, review, assignment].every(
        (id) => uuid.safeParse(id).success,
      ) &&
      allowedAttempt &&
      decimalTime.test(expiry) &&
      Number.isSafeInteger(Number(expiry)) &&
      encodedSecret.safeParse(nonce).success &&
      encodedSecret.safeParse(tag).success
    );
  });

// The fields occur once, in schema order, with literal names and unescaped values.
// This rejects aliases and duplicates before JSON.parse can coalesce them.
function exactBody<Shape extends z.ZodRawShape>(shape: Shape) {
  const token = '(?:"[A-Za-z0-9_.-]+"|null|[1-9][0-9]{0,9})';
  const members = Object.keys(shape).map((field) => `"${field}":${token}`);
  const wire = new RegExp("^\\{" + members.join(",") + "\\}$");
  const schema = closed(shape);

  return (body: string) => {
    if (wire.exec(body)?.[0] !== body) return undefined;
    const parsed = schema.safeParse(JSON.parse(body));
    return parsed.success ? parsed.data : undefined;
  };
}

const redeem = exactBody({ flowId, invitation });
const verify = exactBody({
  flowId,
  challengeId: uuid,
  code: z.string().regex(/^[0-9]{8}$/),
});
const resend = exactBody({ flowId, challengeId: uuid });
const continuation = exactBody({
  flowId,
  sourceChallengeId: uuid.nullable(),
  sequence: z.int().min(1).max(0xffff_ffff),
});
const logout = exactBody({ flowId, challengeId: uuid.nullable() });

export function readPendingBody(command: PendingCommand, body: string) {
  switch (command) {
    case "redeem": {
      const parsed = redeem(body);
      if (parsed) return { command, challengeId: null, ...parsed };
      break;
    }
    case "verify": {
      const parsed = verify(body);
      if (parsed) return { command, ...parsed };
      break;
    }
    case "resend": {
      const parsed = resend(body);
      if (parsed) return { command, ...parsed };
      break;
    }
    case "continue": {
      const parsed = continuation(body);
      if (parsed) {
        const { flowId, sourceChallengeId, sequence } = parsed;
        return { command, flowId, challengeId: sourceChallengeId, sequence };
      }
      break;
    }
    case "logout": {
      const parsed = logout(body);
      if (parsed) return { command, ...parsed };
      break;
    }
  }
}

type PendingBody = NonNullable<ReturnType<typeof readPendingBody>>;
type ProofHeaders = Pick<ProofRequest, "origin" | "tab" | "proof">;

export function makePendingCommand(
  body: PendingBody,
  headers: ProofHeaders,
  cookie: string,
) {
  const { command, flowId, challengeId } = body;
  const request: Readonly<ProofRequest> = Object.freeze({
    ...headers,
    flowId,
    challengeId,
    cookie,
  });
  switch (command) {
    case "redeem":
      return Object.freeze({ command, request, invitation: body.invitation });
    case "verify":
      return Object.freeze({ command, request, code: body.code });
    case "continue":
      return Object.freeze({ command, request, sequence: body.sequence });
    case "resend":
    case "logout":
      return Object.freeze({ command, request });
  }
}
