import { Buffer } from "node:buffer";
import { addAbortListener } from "node:events";
import { URL } from "node:url";
import { z } from "zod";
import { authId, createVerifiedUserLookup } from "./auth-user.ts";
import { parseUniqueJson, unavailable } from "./unique-json.ts";

const maxLookupMs = 5_000;
const profileSchema = z.strictObject({
  authOrigin: z.string().min(1).max(2_048),
  authIssuer: z.string().min(1).max(2_048),
  publicApiKey: z.string().refine(isPublicApiKey),
});
const brokerEvidenceSchema = z.strictObject({
  userId: authId,
  sessionId: authId,
});
const requestSchema = z.strictObject({
  bearer: z.string().min(1).max(16_384),
  brokerSession: brokerEvidenceSchema,
});
const headerSchema = z.object({
  alg: z.string().min(1),
  b64: z.never().optional(),
  crit: z.never().optional(),
});
const legacyKeyHeader = headerSchema.extend({ alg: z.literal("HS256") });
const legacyKeyClaims = z.object({ role: z.literal("anon") });
const legacyKeyClaimFields = new Set(Object.keys(legacyKeyClaims.shape));
const seconds = z.int().min(0).max(9_999_999_999);
const claimsSchema = z.object({
  iss: z.string().min(1).max(2_048),
  aud: z.union([
    z.literal("authenticated"),
    z.tuple([z.literal("authenticated")]),
  ]),
  role: z.literal("authenticated"),
  sub: authId,
  session_id: authId,
  is_anonymous: z.literal(false).optional(),
  exp: seconds,
  nbf: seconds.optional(),
  iat: seconds.optional(),
});
const headerFields = new Set(Object.keys(headerSchema.shape));
const claimFields = new Set(Object.keys(claimsSchema.shape));
const decode = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

type LookupInput = Readonly<{
  bearer: string;
  brokerSession: Readonly<z.infer<typeof brokerEvidenceSchema>>;
}>;
type VerifiedMember = Readonly<{
  userId: string;
  sessionId: string;
  tokenExpiresAtMs: number;
  tokenNotBeforeMs: number | null;
}>;
type VerifyMember = (
  input: LookupInput,
  signal?: AbortSignal,
) => Promise<VerifiedMember | null>;

function decodeSegment(segment: string, maxLength: number) {
  if (segment.length === 0 || segment.length > maxLength) throw unavailable();
  const bytes = Buffer.from(segment, "base64url");
  if (bytes.toString("base64url") !== segment) throw unavailable();
  return bytes;
}

function decodeCompactJwt(value: string) {
  const segments = value.split(".");
  if (segments.length !== 3) throw unavailable();
  const [header, payload, signature] = segments;
  return {
    header: decodeSegment(header, 2_048),
    payload: decodeSegment(payload, 16_384),
    signature: decodeSegment(signature, 2_048),
  };
}

function isPublicApiKey(key: string): boolean {
  if (key.length > 4_096) return false;
  if (/^sb_publishable_[A-Za-z0-9_-]+$/u.test(key)) return true;

  // Classify the legacy key locally. The gateway checks its validity.
  try {
    const { header, payload, signature } = decodeCompactJwt(key);
    if (signature.length !== 32) return false;
    legacyKeyHeader.parse(parseUniqueJson(decode.decode(header), headerFields));
    legacyKeyClaims.parse(
      parseUniqueJson(decode.decode(payload), legacyKeyClaimFields),
    );
    return true;
  } catch {
    return false;
  }
}

export function createMemberBearerVerifier(
  configuredProfile: unknown,
  createFetch?: Parameters<typeof createVerifiedUserLookup>[2],
): VerifyMember {
  try {
    const { authOrigin, authIssuer, publicApiKey } =
      profileSchema.parse(configuredProfile);
    const origin = new URL(authOrigin);
    const issuer = new URL(authIssuer);
    if (
      origin.protocol !== "https:" ||
      (authOrigin !== origin.origin && authOrigin !== origin.origin + "/") ||
      issuer.origin !== origin.origin ||
      (authIssuer !== issuer.href && authIssuer !== issuer.origin) ||
      issuer.username ||
      issuer.password ||
      authIssuer.includes("?") ||
      authIssuer.includes("#")
    )
      throw unavailable();

    const getVerifiedUser = createVerifiedUserLookup(
      origin.origin,
      publicApiKey,
      createFetch,
    );

    return async (input, callerSignal) => {
      try {
        const { bearer, brokerSession } = requestSchema.parse(input);
        const { header, payload } = decodeCompactJwt(bearer);
        const stop = new AbortController();
        const signal = callerSignal
          ? AbortSignal.any([callerSignal, stop.signal])
          : stop.signal;
        if (signal.aborted) return null;

        const expires = performance.now() + maxLookupMs;
        let cancel!: () => void;
        const cancelled = new Promise<null>((resolve) => {
          cancel = () => resolve(null);
        });
        const abort = addAbortListener(signal, cancel);
        const timer = setTimeout(() => stop.abort(), maxLookupMs);
        try {
          const userId = await Promise.race([
            getVerifiedUser(bearer, signal),
            cancelled,
          ]);
          if (userId !== brokerSession.userId || signal.aborted) return null;

          // The trusted Auth lookup has verified the exact immutable string.
          headerSchema.parse(
            parseUniqueJson(decode.decode(header), headerFields),
          );
          const claims = claimsSchema.parse(
            parseUniqueJson(decode.decode(payload), claimFields, true),
          );
          const tokenExpiresAtMs = claims.exp * 1_000;
          const tokenNotBeforeMs =
            claims.nbf === undefined ? null : claims.nbf * 1_000;
          const now = Date.now();
          if (
            claims.iss !== authIssuer ||
            claims.sub !== userId ||
            claims.session_id !== brokerSession.sessionId ||
            signal.aborted ||
            performance.now() >= expires ||
            now >= tokenExpiresAtMs ||
            (tokenNotBeforeMs !== null && tokenNotBeforeMs > now) ||
            (claims.iat !== undefined && claims.iat * 1_000 > now)
          )
            return null;

          return Object.freeze({
            userId,
            sessionId: claims.session_id,
            tokenExpiresAtMs,
            tokenNotBeforeMs,
          });
        } finally {
          clearTimeout(timer);
          abort[Symbol.dispose]();
        }
      } catch {
        return null;
      }
    };
  } catch {
    return async () => null;
  }
}
