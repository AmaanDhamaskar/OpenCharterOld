import { fileURLToPath } from "node:url";
import { runSandboxedPython, type SandboxMode } from "./sandbox-process.ts";

const entryPath = fileURLToPath(new URL("./conversion.py", import.meta.url));

export {
  DocumentSandboxError,
  MAX_SANDBOX_INPUT_BYTES,
  type SandboxMode,
} from "./sandbox-process.ts";

export function runDocumentSandbox(
  mode: SandboxMode,
  input: Uint8Array,
  signal?: AbortSignal,
): Promise<Buffer> {
  return runSandboxedPython(mode, input, {
    entryPath,
    officeRoot:
      mode === "convert"
        ? process.env.OPENCHARTER_CONVERTER_LIBREOFFICE || undefined
        : undefined,
    timeoutMs: 20_000,
    signal,
  });
}
