import process from "node:process";
import { URL } from "node:url";
import { types } from "node:util";
import { z } from "zod";
import {
  requestVerifiedSupabase,
  unavailable,
} from "./verified-supabase-request.ts";

const readUrlHref = Object.getOwnPropertyDescriptor(URL.prototype, "href")?.get;
const forEachHeader = Headers.prototype.forEach;
// Use fixed validation messages without inspecting the type of rejected values.
const requestText = z.string({ error: "Expected request text" });
const headerPairsSchema = z.array(z.tuple([requestText, requestText]));

const requestInitSchema = z.strictObject({
  method: z.optional(requestText.regex(/^[A-Za-z]+$/)),
  headers: z.unknown().transform(snapshotHeaders).optional(),
  body: requestText.nullish(),
  signal: z
    .custom<AbortSignal>(
      (value) =>
        typeof value === "object" &&
        value !== null &&
        !types.isProxy(value) &&
        Object.getPrototypeOf(value) === AbortSignal.prototype &&
        Object.getOwnPropertyNames(value).length === 0,
    )
    // The native brand check rejects prototype lookalikes. Keep the derived
    // signal private so later changes to the caller's properties cannot affect reads.
    .transform((value) => AbortSignal.any([value]))
    .nullish(),
  cache: z.literal("no-store").optional(),
  redirect: z.literal("error").optional(),
});

// Only the standard Object.prototype members may be inherited.
const objectPrototypeKeys = new Set<PropertyKey>([
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
  "__proto__",
  "constructor",
  "hasOwnProperty",
  "isPrototypeOf",
  "propertyIsEnumerable",
  "toLocaleString",
  "toString",
  "valueOf",
]);
const transportHeaders = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "expect",
  "host",
  "keep-alive",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);
const requestPath = /^\/(?:auth|rest)\/v1\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/iu;
const jsonType =
  /^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/iu;

function dataProperty(object: object, key: PropertyKey): unknown {
  const property = Object.getOwnPropertyDescriptor(object, key);
  if (!property || !Object.hasOwn(property, "value")) throw unavailable();
  return property.value;
}

function snapshotHeaderArray(input: unknown) {
  if (
    types.isProxy(input) ||
    !Array.isArray(input) ||
    Object.getPrototypeOf(input) !== Array.prototype ||
    Reflect.ownKeys(input).length !== input.length + 1
  ) {
    throw unavailable();
  }

  return Array.from({ length: input.length }, (_, index) =>
    dataProperty(input, String(index)),
  );
}

function snapshotHeaders(input: unknown) {
  if (typeof input !== "object" || input === null || types.isProxy(input))
    throw unavailable();

  const prototype = Object.getPrototypeOf(input);
  if (prototype === Headers.prototype) {
    // Use native header state without calling the caller's iterator or methods.
    const headers = new Headers();
    forEachHeader.call(input as Headers, (value, name) =>
      headers.append(name, value),
    );
    return headers;
  }
  if (Array.isArray(input)) {
    const pairs = snapshotHeaderArray(input).map(snapshotHeaderArray);
    return new Headers(headerPairsSchema.parse(pairs));
  }
  if (prototype !== Object.prototype && prototype !== null) {
    throw unavailable();
  }

  const pairs: [string, unknown][] = [];
  for (const key of Reflect.ownKeys(input)) {
    if (
      typeof key !== "string" ||
      key === "__proto__" ||
      !Object.prototype.propertyIsEnumerable.call(input, key)
    ) {
      throw unavailable();
    }
    pairs.push([key, dataProperty(input, key)]);
  }
  return new Headers(headerPairsSchema.parse(pairs));
}

function parseRequestInit(init: unknown) {
  if (typeof init !== "object" || init === null || types.isProxy(init))
    throw unavailable();

  const prototype = Object.getPrototypeOf(init);
  if (
    prototype !== null &&
    (prototype !== Object.prototype ||
      Reflect.ownKeys(prototype).some((key) => !objectPrototypeKeys.has(key)))
  ) {
    throw unavailable();
  }

  // Take one copy of the own data properties, including non-enumerable ones.
  const snapshot: Record<string, unknown> = Object.create(null);
  for (const key of Reflect.ownKeys(init)) {
    if (typeof key !== "string" || !Object.hasOwn(requestInitSchema.shape, key))
      throw unavailable();
    snapshot[key] = dataProperty(init, key);
  }
  return requestInitSchema.parse(snapshot);
}

function requestOptions({
  method: configuredMethod,
  headers = new Headers(),
  body: configuredBody,
}: z.output<typeof requestInitSchema>) {
  const method = (configuredMethod ?? "GET").toUpperCase();
  for (const [name] of headers) {
    if (transportHeaders.has(name) || name.startsWith("proxy-"))
      throw unavailable();
  }

  const body = configuredBody ?? undefined;
  if (method === "POST") {
    const contentType = headers.get("content-type") ?? "";
    if (typeof body !== "string" || !jsonType.test(contentType))
      throw unavailable();
    JSON.parse(body);
  } else if (method !== "GET" || body !== undefined) {
    throw unavailable();
  }

  headers.set("accept-encoding", "identity");
  headers.set("cache-control", "no-store, no-cache");
  return { method, headers, body };
}

export function createVerifiedSupabaseFetch(
  configuredOrigin: string,
  hasUnsafeNetworkDiagnostics: () => boolean,
): typeof fetch {
  const origin =
    typeof configuredOrigin === "string" ? URL.parse(configuredOrigin) : null;
  if (
    !origin ||
    origin.href !== origin.origin + "/" ||
    (origin.protocol !== "https:" &&
      (origin.protocol !== "http:" || origin.hostname !== "127.0.0.1"))
  ) {
    throw unavailable();
  }

  return async (input, init = {}) => {
    let signal: AbortSignal | null | undefined;
    try {
      const parsedInit = parseRequestInit(init);
      signal = parsedInit.signal;
      // The native getter verifies URL state and avoids user-defined coercion.
      const href: unknown =
        typeof input === "string" ? input : readUrlHref?.call(input);
      if (typeof href !== "string") throw unavailable();
      const url = new URL(href);
      if (
        url.origin !== origin.origin ||
        url.href.includes("#") ||
        url.username ||
        url.password ||
        !requestPath.test(url.pathname)
      ) {
        throw unavailable();
      }

      const options = requestOptions(parsedInit);
      if (
        signal?.aborted ||
        hasUnsafeNetworkDiagnostics() ||
        (url.protocol === "https:" &&
          process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0")
      ) {
        throw unavailable(signal);
      }

      return await requestVerifiedSupabase(url, options, signal);
    } catch {
      throw unavailable(signal);
    }
  };
}
