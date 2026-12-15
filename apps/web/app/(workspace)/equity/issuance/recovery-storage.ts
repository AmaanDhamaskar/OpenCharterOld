import { z } from "zod";

const recoveryId = z.uuid();
const recoveryReferences = z.strictObject({
  active: recoveryId.nullable(),
  previous: z.array(recoveryId),
});

export type RecoveryReferences = z.infer<typeof recoveryReferences>;

export function parseRecovery(saved: string | null): RecoveryReferences {
  // Older tabs kept the active reference as a single UUID.
  const legacy = recoveryId.safeParse(saved);
  if (legacy.success) return { active: legacy.data, previous: [] };
  if (saved) {
    try {
      const stored = recoveryReferences.safeParse(JSON.parse(saved));
      if (stored.success) return stored.data;
    } catch {
      // Ignore an invalid entry.
    }
  }
  return { active: null, previous: [] };
}

export function storedRecovery(key: string) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeRecovery(key: string, references: RecoveryReferences) {
  if (references.active || references.previous.length) {
    sessionStorage.setItem(key, JSON.stringify(references));
  } else {
    sessionStorage.removeItem(key);
  }
}

export function subscribeToStorage(notify: () => void) {
  window.addEventListener("storage", notify);
  return () => window.removeEventListener("storage", notify);
}
