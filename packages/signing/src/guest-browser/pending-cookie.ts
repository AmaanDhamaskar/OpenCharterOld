// SPDX-License-Identifier: AGPL-3.0-or-later

import { types } from "node:util";
import { z } from "zod";
import { readGuestSessionId } from "../guest-credentials.ts";
import { readCookie } from "../guest-proofs/contracts.ts";
import { flowId } from "./contracts.ts";

const maxFields = 8;
const maxBytes = 8 * 1024;
const maxGuestFlows = 16;
const guestPrefix = "__Secure-oc-guest-";
const pendingPrefix = guestPrefix + "pre-";
const sessionPrefix = guestPrefix + "session-";
const cookieName = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const cookieValue = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$/;

export const cookieFields = z.preprocess((input) => {
  if (
    types.isProxy(input) ||
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    input.length === 0 ||
    input.length > maxFields ||
    Reflect.ownKeys(input).length !== input.length + 1
  ) {
    return undefined;
  }

  const fields: string[] = [];
  let bytes = 0;
  for (let index = 0; index < input.length; index++) {
    const field = Object.getOwnPropertyDescriptor(input, String(index));
    if (
      !field?.enumerable ||
      !Object.hasOwn(field, "value") ||
      typeof field.value !== "string" ||
      field.value.length === 0 ||
      field.value.length > maxBytes ||
      /[^\t -~]/.test(field.value)
    ) {
      return undefined;
    }
    bytes += field.value.length;
    if (bytes > maxBytes) return undefined;
    fields.push(field.value);
  }
  return fields;
}, z.array(z.string()));

type Selection = { flowId: string; kind: "pending" | "session" };

export function selectGuestCookie(
  fields: readonly string[],
  selection?: Selection,
) {
  const credentials = new Map<string, string>();
  for (const field of fields) {
    for (const rawPair of field.split(";")) {
      const pair = rawPair.trim();
      const equals = pair.indexOf("=");
      if (equals < 1) return undefined;

      const name = pair.slice(0, equals);
      const value = pair.slice(equals + 1);
      const quoted =
        value.length >= 2 && value.startsWith('"') && value.endsWith('"');
      if (
        !cookieName.test(name) ||
        !cookieValue.test(quoted ? value.slice(1, -1) : value)
      ) {
        return undefined;
      }

      if (name.toLowerCase().startsWith(guestPrefix.toLowerCase())) {
        if (credentials.has(name) || credentials.size >= maxGuestFlows * 2) {
          return undefined;
        }
        credentials.set(name, value);
      }
    }
  }

  // Check every guest credential after bounding the complete cookie observation.
  // Only the credential of the selected flow and stage is eligible to leave.
  const flows = new Set<string>();
  let cookie: string | undefined;
  for (const [name, value] of credentials) {
    const pending = name.startsWith(pendingPrefix);
    if (!pending && !name.startsWith(sessionPrefix)) return undefined;

    const id = name.slice((pending ? pendingPrefix : sessionPrefix).length);
    if (!flowId.safeParse(id).success) return undefined;
    flows.add(id);
    if (flows.size > maxGuestFlows) return undefined;

    if (pending ? readCookie(value)?.id !== id : !readGuestSessionId(value)) {
      return undefined;
    }
    if (selection && id === selection.flowId) {
      if (pending !== (selection.kind === "pending")) return undefined;
      cookie = value;
    }
  }
  if (selection && cookie === undefined) return undefined;
  return { cookie };
}

export function selectPendingCookie(
  fields: readonly string[],
  selectedFlow?: string,
) {
  return selectGuestCookie(
    fields,
    selectedFlow === undefined
      ? undefined
      : { flowId: selectedFlow, kind: "pending" },
  );
}
