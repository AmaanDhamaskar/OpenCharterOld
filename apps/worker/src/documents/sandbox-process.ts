import { spawn } from "node:child_process";
import { addAbortListener } from "node:events";
import { accessSync, constants, realpathSync } from "node:fs";
import { endianness } from "node:os";
import { isAbsolute, join } from "node:path";
import process from "node:process";
import type { Writable } from "node:stream";
import { types } from "node:util";
import { sandboxFilter } from "./sandbox-seccomp.ts";

export type SandboxMode = "inspect" | "convert";

export const MAX_SANDBOX_INPUT_BYTES = 8 * 1024 * 1024;
export const MAX_SANDBOX_OUTPUT_BYTES = 24 * 1024 * 1024;

export class DocumentSandboxError extends Error {
  constructor() {
    super("Document conversion sandbox failed");
    this.name = "DocumentSandboxError";
    this.stack = `${this.name}: ${this.message}`;
  }
}

// These options are set by the worker wrapper or synthetic tests, never by the document.
type SandboxOptions = {
  entryPath: string;
  officeRoot?: string | undefined;
  timeoutMs: number;
  signal?: AbortSignal;
  // Lower budgets for the synthetic integration probe.
  memoryLimits?: typeof defaultMemoryLimits;
};

// RLIMIT_NPROC counts both processes and threads in the job's user namespace.
const defaultMemoryLimits = { addressSpaceBytes: 768 * 1024 * 1024, tasks: 5 };
const entry = "/app/conversion.py";
const python = "/usr/bin/python3";
const prlimit = "/usr/bin/prlimit";
const typedArray = Object.getPrototypeOf(Uint8Array.prototype);
const byteLength = Object.getOwnPropertyDescriptor(
  typedArray,
  "byteLength",
)!.get!;
const byteOffset = Object.getOwnPropertyDescriptor(
  typedArray,
  "byteOffset",
)!.get!;
const backingBuffer = Object.getOwnPropertyDescriptor(
  typedArray,
  "buffer",
)!.get!;

function sandboxArgs(mode: SandboxMode, options: SandboxOptions): string[] {
  const { addressSpaceBytes, tasks } =
    options.memoryLimits ?? defaultMemoryLimits;
  const environment = {
    PATH: "/usr/bin",
    HOME: "/tmp",
    TMPDIR: "/tmp",
    LC_ALL: "C.UTF-8",
    MALLOC_ARENA_MAX: "1",
  };
  const optionalRuntime = ["/usr/share/poppler", "/usr/lib64"];
  const runtime = [
    python,
    prlimit,
    "/usr/bin/pdfinfo",
    "/usr/bin/pdftoppm",
    "/usr/bin/pdftotext",
    "/usr/lib",
    "/usr/share/fonts",
    "/usr/share/fontconfig",
    "/etc/fonts",
  ];
  const office: string[] = [];
  if (options.officeRoot !== undefined) {
    if (!isAbsolute(options.officeRoot)) throw new DocumentSandboxError();
    const root = realpathSync(options.officeRoot);
    if (!root.startsWith("/opt/") && !root.startsWith("/usr/lib/")) {
      throw new DocumentSandboxError();
    }
    accessSync(join(root, "program/soffice"), constants.X_OK);
    office.push("--ro-bind", root, "/opt/libreoffice");
    for (const program of ["sh", "basename", "dirname", "ls", "sed", "uname"]) {
      runtime.push(`/usr/bin/${program}`);
    }
  }

  return [
    "--unshare-all",
    "--unshare-user",
    "--disable-userns",
    "--assert-userns-disabled",
    "--uid",
    "65534",
    "--gid",
    "65534",
    "--cap-drop",
    "ALL",
    "--new-session",
    "--die-with-parent",
    "--clearenv",
    ...Object.entries(environment).flatMap(([key, value]) => [
      "--setenv",
      key,
      value,
    ]),
    ...runtime.flatMap((path) => ["--ro-bind", path, path]),
    ...optionalRuntime.flatMap((path) => ["--ro-bind-try", path, path]),
    "--symlink",
    "usr/lib",
    "/lib",
    "--symlink",
    "usr/lib64",
    "/lib64",
    "--symlink",
    "usr/bin",
    "/bin",
    ...office,
    "--ro-bind",
    options.entryPath,
    entry,
    ...["null", "random", "urandom"].flatMap((name) => [
      "--dev-bind",
      `/dev/${name}`,
      `/dev/${name}`,
    ]),
    "--symlink",
    "/tmp",
    "/dev/shm",
    "--size",
    "67108864",
    "--tmpfs",
    "/tmp",
    "--chdir",
    "/tmp",
    "--remount-ro",
    "/",
    "--seccomp",
    "3",
    "--",
    // Set limits inside the user namespace so the process ceiling applies to this job.
    prlimit,
    "--core=0",
    `--as=${addressSpaceBytes}`,
    "--cpu=12",
    "--fsize=33554432",
    "--memlock=0",
    "--nofile=64",
    `--nproc=${tasks}`,
    "--sigpending=64",
    "--",
    python,
    "-I",
    "-B",
    entry,
    mode,
  ];
}

export async function runSandboxedPython(
  mode: SandboxMode,
  input: Uint8Array,
  options: SandboxOptions,
): Promise<Buffer> {
  let bytes: Buffer | undefined;
  try {
    options.signal?.throwIfAborted();
    if (
      (mode !== "inspect" && mode !== "convert") ||
      !types.isUint8Array(input) ||
      process.platform !== "linux" ||
      process.getuid?.() === 0 ||
      endianness() !== "LE"
    ) {
      throw new DocumentSandboxError();
    }

    const length = byteLength.call(input);
    if (length > MAX_SANDBOX_INPUT_BYTES) throw new DocumentSandboxError();
    // Fix the span before copying, including for length-tracking shared views.
    const view = new Uint8Array(
      backingBuffer.call(input),
      byteOffset.call(input),
      length,
    );
    const inputCopy = Buffer.from(view);
    bytes = inputCopy;
    const filter = sandboxFilter(process.arch);
    const child = spawn("/usr/bin/bwrap", sandboxArgs(mode, options), {
      cwd: "/",
      env: {},
      detached: true,
      stdio: ["pipe", "pipe", "ignore", "pipe"],
    });
    // The spawn overload for four descriptors does not infer the explicit pipes.
    const stdin = child.stdin!;
    const stdout = child.stdout!;
    const seccomp = child.stdio[3] as Writable;

    return await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let failed = false;
      const stop = () => {
        if (failed) return;
        failed = true;
        chunks.length = 0;
        if (child.pid === undefined) return;
        try {
          // Stop the launcher and namespace init even during Bubblewrap startup.
          process.kill(-child.pid, "SIGKILL");
        } catch {
          child.kill("SIGKILL");
        }
      };
      const timer = setTimeout(stop, options.timeoutMs);
      const abortListener =
        options.signal && addAbortListener(options.signal, stop);
      child.on("error", stop);
      stdin.on("error", stop);
      stdout.on("error", stop);
      seccomp.on("error", stop);
      stdout.on("data", (chunk: Buffer) => {
        if (failed) return;
        size += chunk.length;
        if (size > MAX_SANDBOX_OUTPUT_BYTES) stop();
        else chunks.push(chunk);
      });
      child.once("close", (code) => {
        clearTimeout(timer);
        abortListener?.[Symbol.dispose]();
        if (failed || code !== 0) reject(new DocumentSandboxError());
        else resolve(Buffer.concat(chunks, size));
      });

      try {
        seccomp.end(filter);
        stdin.end(inputCopy);
      } catch {
        stop();
      }
    });
  } catch {
    throw new DocumentSandboxError();
  } finally {
    bytes?.fill(0);
  }
}
