import { readdirSync, readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { importBodyLimit } from "./import-contract";
import { readImportUpload } from "./import-upload";

vi.mock("server-only", () => ({}));

const fixture = new URL(
  "../../../../packages/equity/test/fixtures/lumen-labs-ocf/",
  import.meta.url,
);
const names = readdirSync(fixture).filter((name) => name !== "manifest.json");
const files = ["manifest.json", ...names].map((name) => ({
  name,
  bytes: readFileSync(new URL(name, fixture)),
}));

function frame(input: typeof files, trailing = "") {
  const header = input.map(({ name, bytes }) => ({ name, size: bytes.length }));
  return Buffer.concat([
    Buffer.from(JSON.stringify(header) + "\n"),
    ...input.map(({ bytes }) => bytes),
    Buffer.from(trailing),
  ]);
}

function parse(body: Uint8Array) {
  const request = new Request("https://fictional.example/api/equity/import", {
    method: "POST",
    body: new Uint8Array(body),
  });
  return readImportUpload(request, new AbortController().signal);
}

it("retains the original ordered names and exact OCF bytes", async () => {
  const input = [files[0], ...files.slice(1).reverse()];
  expect((await parse(frame(input))).files).toEqual(input);
});

it("rejects hostile names, duplicate names and ambiguous framing", async () => {
  for (const name of [
    "../nested.json",
    "other\\file.json",
    "CON.json",
    "archive.zip",
    "MANIFEST.JSON",
  ]) {
    const input = [...files, { name, bytes: Buffer.from("{}") }];
    await expect(parse(frame(input))).rejects.toMatchObject({
      code: "invalid_files",
    });
  }
  await expect(parse(frame(files, "extra"))).rejects.toMatchObject({
    code: "invalid_request",
  });
  await expect(parse(Buffer.alloc(importBodyLimit + 1))).rejects.toMatchObject({
    code: "invalid_files",
  });
});

it("rejects a misplaced manifest and malformed package bytes", async () => {
  const misplaced = [...files.slice(1), files[0]];
  await expect(parse(frame(misplaced))).rejects.toMatchObject({
    code: "invalid_manifest",
  });
  for (const bytes of [
    Buffer.concat([files[1].bytes, Buffer.from(" ")]),
    Buffer.from([0xff]),
  ]) {
    const input = [files[0], { ...files[1], bytes }, ...files.slice(2)];
    await expect(parse(frame(input))).rejects.toMatchObject({
      code: "invalid_package",
    });
  }
  const manifest = Buffer.from(
    files[0].bytes.toString().replace('"1.2.1"', '"1.2.0"'),
  );
  const duplicate = Buffer.from(
    files[0].bytes
      .toString()
      .replace('"lumen-issuer"', '"lumen-holder-founder-a"'),
  );
  for (const bytes of [manifest, duplicate]) {
    const input = [{ ...files[0], bytes }, ...files.slice(1)];
    await expect(parse(frame(input))).rejects.toMatchObject({
      code: "invalid_package",
    });
  }
});

it("cancels a stalled upload", async () => {
  const controller = new AbortController();
  const cancel = vi.fn();
  const body = new ReadableStream<Uint8Array>({ cancel });
  const received = readImportUpload({ body } as Request, controller.signal);
  controller.abort();
  await expect(received).rejects.toMatchObject({ name: "AbortError" });
  expect(cancel).toHaveBeenCalledOnce();
});
