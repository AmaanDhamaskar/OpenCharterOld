import type { z } from "zod";

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function parseCanonicalAgentJson<T>(
  bytes: Uint8Array,
  limit: number,
  schema: z.ZodType<T>,
): T | undefined {
  if (bytes.length > limit) return undefined;
  try {
    const text = decoder.decode(bytes);
    const json: unknown = JSON.parse(text, (key, value: unknown) => {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        throw new Error();
      }
      return value;
    });
    // Reject duplicate keys and alternate encodings before accepting the frame.
    if (JSON.stringify(json) !== text) return undefined;
    const result = schema.safeParse(json);
    if (result.success) return result.data;
  } catch {
    // Parsing errors can contain private text.
  }
  return undefined;
}
