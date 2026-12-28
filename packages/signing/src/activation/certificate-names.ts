// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Buffer } from "node:buffer";
import { TextDecoder } from "node:util";

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

// Read the Name fields from an already parsed, size-bounded DER certificate.
function derFields(bytes: Buffer) {
  let offset = 0;
  return {
    get done() {
      return offset === bytes.length;
    },
    take(expectedTag?: number) {
      const tag = bytes.readUInt8(offset++);
      const first = bytes.readUInt8(offset++);
      let length = first;
      if (first >= 0x80) {
        const width = first - 0x80;
        if (width < 1 || width > 2 || bytes.readUInt8(offset) === 0) {
          throw new TypeError();
        }
        length = bytes.readUIntBE(offset, width);
        offset += width;
        if (length < 0x80) {
          throw new TypeError();
        }
      }
      const end = offset + length;
      if (
        (tag & 0x1f) === 0x1f ||
        (expectedTag !== undefined && tag !== expectedTag) ||
        end > bytes.length
      ) {
        throw new TypeError();
      }
      const value = bytes.subarray(offset, end);
      offset = end;
      return { tag, value };
    },
  };
}

function fixedWidthString(value: Buffer, width: 2 | 4) {
  let text = "";
  for (let offset = 0; offset < value.length; offset += width) {
    const point = value.readUIntBE(offset, width);
    if (point >= 0xd800 && point <= 0xdfff) {
      throw new TypeError();
    }
    text += String.fromCodePoint(point);
  }
  return text;
}

// OpenSSL 3.5.10 X509_NAME_cmp canonicalizes these string types and folds
// ASCII case and whitespace. Non-ASCII characters retain their code points.
function canonicalAttribute(tag: number, value: Buffer): [number, string] {
  let text: string;
  switch (tag) {
    case 0x0c: // UTF8String
      text = utf8.decode(value);
      break;
    case 0x13: // PrintableString
    case 0x14: // TeletexString
    case 0x16: // IA5String
    case 0x1a: // VisibleString
      text = value.toString("latin1");
      break;
    case 0x1c: // UniversalString
      text = fixedWidthString(value, 4);
      break;
    case 0x1e: // BMPString
      text = fixedWidthString(value, 2);
      break;
    default:
      return [tag, value.toString("hex")];
  }

  return [
    0x0c,
    text
      .replace(/[ \t\n\v\f\r]+/g, " ")
      .replace(/^ | $/g, "")
      .replace(/[A-Z]/g, (letter) => letter.toLowerCase()),
  ];
}

function canonicalName(fields: Buffer) {
  const name = derFields(fields);
  const rdns: string[][] = [];
  while (!name.done) {
    const rdn = derFields(name.take(0x31).value);
    const attributes: string[] = [];
    while (!rdn.done) {
      const attribute = derFields(rdn.take(0x30).value);
      const oid = attribute.take(0x06).value.toString("hex");
      const { tag, value } = attribute.take();
      if (!attribute.done) {
        throw new TypeError();
      }
      attributes.push(JSON.stringify([oid, ...canonicalAttribute(tag, value)]));
    }
    if (attributes.length === 0) {
      throw new TypeError();
    }
    // RDNs are ordered. Attributes within one RDN form a SET OF.
    rdns.push(attributes.sort());
  }
  if (rdns.length === 0) {
    throw new TypeError();
  }
  return JSON.stringify(rdns);
}

export function certificateNames(der: Buffer) {
  const certificate = derFields(derFields(der).take(0x30).value);
  const tbs = derFields(certificate.take(0x30).value);
  tbs.take(0xa0); // Version, present in the T25 v3 profile.
  tbs.take(0x02); // Serial number.
  tbs.take(0x30); // Signature algorithm.
  const issuer = canonicalName(tbs.take(0x30).value);
  tbs.take(0x30); // Validity.
  const subject = canonicalName(tbs.take(0x30).value);
  return { issuer, subject };
}
