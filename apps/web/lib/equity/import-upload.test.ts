import { decodeOcfPackage, encodeOcfPackage } from "@opencharter/equity/server";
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

it("retains the names and exact bytes of a compact OCF export", async () => {
  const source = decodeOcfPackage(files);
  if (!source.ok) throw new Error(source.message);
  const { issuer, as_of, generated_at } = source.value.manifest;
  const siblings = source.value.objects.slice(1);
  const metadata = { as_of, generated_at };
  const ordinary = encodeOcfPackage(
    [{ ...issuer, comments: [] }, ...siblings],
    metadata,
  );
  if (!ordinary.ok) throw new Error(ordinary.message);

  // Leave room for compact names in the manifest's 4 MiB text budget.
  let textLength = 0;
  const manifest = Buffer.from(ordinary.value[0].bytes).toString();
  JSON.parse(manifest, function (key, value: unknown) {
    if (!Array.isArray(this)) textLength += key.length;
    if (typeof value === "string") textLength += value.length;
    return value;
  });
  const remaining = 4 * 1024 * 1024 - textLength + 1;
  const stringLimit = 16 * 1024;
  const comments = Array<string>(Math.floor(remaining / stringLimit)).fill(
    "x".repeat(stringLimit),
  );
  comments.push("x".repeat(remaining % stringLimit));
  const compact = encodeOcfPackage(
    [{ ...issuer, comments }, ...siblings],
    metadata,
  );
  if (!compact.ok) throw new Error(compact.message);
  expect(compact.value.map(({ name }) => name)).toContain("0");

  const input = compact.value.map(({ name, bytes }) => ({
    name,
    bytes: Buffer.from(bytes),
  }));
  expect((await parse(frame(input))).files).toEqual(input);
});

it("rejects hostile names, duplicate names and ambiguous framing", async () => {
  for (const name of [
    "../nested.json",
    "other\\file.json",
    "CON.json",
    "NUL",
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
  const archive = {
    name: "archive.zip",
    bytes: Buffer.from([0x50, 0x4b, 3, 4]),
  };
  await expect(parse(frame([...files, archive]))).rejects.toMatchObject({
    code: "invalid_package",
  });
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
