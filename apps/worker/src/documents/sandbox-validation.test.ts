import { spawn } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DocumentSandboxError,
  MAX_SANDBOX_INPUT_BYTES,
  runDocumentSandbox,
  type SandboxMode,
} from "./sandbox.ts";

vi.mock("node:child_process", () => ({ spawn: vi.fn() }));
vi.mock("node:os", () => ({ endianness: () => "LE" }));
vi.mock("node:process", () => ({
  default: { platform: "linux", arch: "x64", getuid: () => 1000 },
}));

describe("document sandbox validation before launch", () => {
  const failure = new DocumentSandboxError();

  beforeEach(() => {
    vi.stubEnv("OPENCHARTER_CONVERTER_LIBREOFFICE", undefined);
    vi.mocked(spawn)
      .mockReset()
      .mockImplementation(() => {
        throw new Error("synthetic launcher failure");
      });
  });
  afterEach(() => vi.unstubAllEnvs());

  it("reaches the launcher with valid arguments", async () => {
    await expect(
      runDocumentSandbox("inspect", new Uint8Array()),
    ).rejects.toEqual(failure);
    expect(spawn).toHaveBeenCalledOnce();
  });

  it("rejects an already cancelled operation without reaching the launcher", async () => {
    const signal = AbortSignal.abort(new Error("fictional abort reason"));
    await expect(
      runDocumentSandbox("inspect", new Uint8Array(), signal),
    ).rejects.toEqual(failure);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("rejects inputs over 8 MiB even with a shadowed byteLength", async () => {
    const input = new Uint8Array(MAX_SANDBOX_INPUT_BYTES + 1);
    Object.defineProperty(input, "byteLength", { value: 0 });
    await expect(runDocumentSandbox("inspect", input)).rejects.toEqual(failure);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("rejects an unsupported mode", async () => {
    await expect(
      runDocumentSandbox("parse" as SandboxMode, new Uint8Array()),
    ).rejects.toEqual(failure);
    expect(spawn).not.toHaveBeenCalled();
  });

  it("rejects input with non-byte elements", async () => {
    await expect(
      runDocumentSandbox(
        "convert",
        new Uint16Array(2) as unknown as Uint8Array,
      ),
    ).rejects.toEqual(failure);
    expect(spawn).not.toHaveBeenCalled();
  });
});
