import "server-only";

import { headers } from "next/headers";
import { appOrigin } from "../auth/config";
import {
  decideVaultTerm,
  readVaultTermReviewForDisplay,
  type VaultTermReviewTarget,
} from "./term-review";

async function checkReviewOrigin() {
  const origin = appOrigin();
  if (!origin) return { ok: false, code: "unavailable" } as const;
  const request = await headers();
  const fetchSite = request.get("Sec-Fetch-Site");
  if (
    request.get("Origin") !== origin.origin ||
    request.get("Host")?.toLowerCase() !== origin.host ||
    (fetchSite !== null && fetchSite !== "same-origin")
  ) {
    return { ok: false, code: "forbidden" } as const;
  }
  return { ok: true } as const;
}

// These helpers take the render-bound target only from an inline Server Action.
// Next accepts Server Action invocations over POST only.
export async function readReviewFromAction(
  target: VaultTermReviewTarget,
  page: unknown,
) {
  const origin = await checkReviewOrigin();
  return origin.ok ? readVaultTermReviewForDisplay(target, page) : origin;
}

export async function decideFromAction(
  target: VaultTermReviewTarget,
  submission: unknown,
) {
  const origin = await checkReviewOrigin();
  return origin.ok ? decideVaultTerm(target, submission) : origin;
}
