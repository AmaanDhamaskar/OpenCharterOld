// SPDX-License-Identifier: AGPL-3.0-or-later

import { isDeepStrictEqual as same } from "node:util";
import type { z } from "zod";
import type { persistentDocumentAuthority } from "./document-authorization.ts";
import type {
  documentAuthorization,
  DocumentArtifactScope,
  DocumentGuard,
  preparationAudit,
} from "./document-contracts.ts";

type Context = Readonly<{
  scope: DocumentArtifactScope;
  audit: z.output<typeof preparationAudit>;
  authority: ReturnType<typeof persistentDocumentAuthority>;
  disclosure: z.output<typeof documentAuthorization>["disclosure"];
}>;

const originalPreparations = new WeakMap<DocumentGuard, Context>();

/** Only the original T242 execution registers its verified COMMIT and audit. */
export async function withOriginalPreparation<Result>(
  guard: DocumentGuard,
  context: Context,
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

export function takeOriginalPreparation(
  guard: DocumentGuard,
  scope: DocumentArtifactScope,
) {
  const context = originalPreparations.get(guard);
  originalPreparations.delete(guard);
  return context && same(context.scope, scope) ? context : undefined;
}
