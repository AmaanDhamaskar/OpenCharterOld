import "server-only";

import {
  OCF_PACKAGE_LIMITS as limits,
  type OcfPackageFileInput,
} from "@opencharter/equity/server";
import { Buffer } from "node:buffer";
import { crc32 } from "node:zlib";
import { EquityLedgerReadError } from "./ledger-read";

const localHeaderBytes = 30;
const directoryHeaderBytes = 46;
const footerBytes = 22;
const zipVersion = 20;
const dosDate = 0x21; // 1980-01-01, with time fixed at midnight.

function isPortableName(name: string) {
  return (
    name.length <= limits.nameLength &&
    /^[A-Za-z0-9][A-Za-z0-9_-]*(?:\.[A-Za-z0-9][A-Za-z0-9_-]*)*$/u.test(name) &&
    !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(name)
  );
}

/** Wrap the validated T13 files in the same order and with their exact bytes. */
export function writeOcfZip(
  files: readonly OcfPackageFileInput[],
  checkActive: () => void,
) {
  checkActive();
  if (files.length === 0 || files.length > limits.files)
    throw new EquityLedgerReadError("unavailable");

  const names = new Set<string>();
  let localBytes = 0;
  let directoryBytes = 0;
  let dataBytes = 0;
  for (const { name, bytes } of files) {
    const lowerName = name.toLowerCase();
    dataBytes += bytes.byteLength;
    if (
      !isPortableName(name) ||
      names.has(lowerName) ||
      bytes.byteLength > limits.fileBytes ||
      dataBytes > limits.packageBytes
    ) {
      throw new EquityLedgerReadError("unavailable");
    }
    names.add(lowerName);
    localBytes += localHeaderBytes + name.length + bytes.byteLength;
    directoryBytes += directoryHeaderBytes + name.length;
  }

  // All ZIP fields fit without ZIP64 under the package limits.
  const zip = Buffer.alloc(localBytes + directoryBytes + footerBytes);
  let local = 0;
  let directory = localBytes;
  for (const { name, bytes } of files) {
    checkActive();
    const size = bytes.byteLength;
    const checksum = crc32(bytes);
    // Flags, compression, time, attributes and optional fields are all zero.
    zip.writeUInt32LE(0x04034b50, local);
    zip.writeUInt16LE(zipVersion, local + 4);
    zip.writeUInt16LE(dosDate, local + 12);
    zip.writeUInt32LE(checksum, local + 14);
    zip.writeUInt32LE(size, local + 18);
    zip.writeUInt32LE(size, local + 22);
    zip.writeUInt16LE(name.length, local + 26);
    zip.write(name, local + localHeaderBytes, name.length, "ascii");
    zip.set(bytes, local + localHeaderBytes + name.length);

    zip.writeUInt32LE(0x02014b50, directory);
    zip.writeUInt16LE(zipVersion, directory + 4);
    zip.writeUInt16LE(zipVersion, directory + 6);
    zip.writeUInt16LE(dosDate, directory + 14);
    zip.writeUInt32LE(checksum, directory + 16);
    zip.writeUInt32LE(size, directory + 20);
    zip.writeUInt32LE(size, directory + 24);
    zip.writeUInt16LE(name.length, directory + 28);
    zip.writeUInt32LE(local, directory + 42);
    zip.write(name, directory + directoryHeaderBytes, name.length, "ascii");

    local += localHeaderBytes + name.length + size;
    directory += directoryHeaderBytes + name.length;
  }

  zip.writeUInt32LE(0x06054b50, directory);
  zip.writeUInt16LE(files.length, directory + 8);
  zip.writeUInt16LE(files.length, directory + 10);
  zip.writeUInt32LE(directoryBytes, directory + 12);
  zip.writeUInt32LE(localBytes, directory + 16);
  checkActive();
  return zip;
}
