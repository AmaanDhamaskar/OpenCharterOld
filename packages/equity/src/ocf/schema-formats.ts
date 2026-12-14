import { isIPv6 } from "node:net";

const fullDate = /^\d{4}-\d{2}-\d{2}$/;
const timeAndOffset =
  /^[Tt]([01]\d|2[0-3]):([0-5]\d):([0-5]\d|60)(?:\.\d+)?([Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

// UTC dates of positive leap seconds from the IANA leap-seconds.list.
const leapSecondDates = new Set([
  "1972-06-30",
  "1972-12-31",
  "1973-12-31",
  "1974-12-31",
  "1975-12-31",
  "1976-12-31",
  "1977-12-31",
  "1978-12-31",
  "1979-12-31",
  "1981-06-30",
  "1982-06-30",
  "1983-06-30",
  "1985-06-30",
  "1987-12-31",
  "1989-12-31",
  "1990-12-31",
  "1992-06-30",
  "1993-06-30",
  "1994-06-30",
  "1995-12-31",
  "1997-06-30",
  "1998-12-31",
  "2005-12-31",
  "2008-12-31",
  "2012-06-30",
  "2015-06-30",
  "2016-12-31",
]);

export function isDate(value: string): boolean {
  if (!fullDate.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().startsWith(value)
  );
}

export function isDateTime(value: string): boolean {
  const date = value.slice(0, 10);
  if (!isDate(date)) return false;
  const time = timeAndOffset.exec(value.slice(10));
  if (!time) return false;
  const [, hour, minute, second, offset] = time;
  if (second !== "60") return true;

  // Normalize the preceding second to UTC so an offset can cross midnight.
  const utc = new Date(`${date}T${hour}:${minute}:59${offset.toUpperCase()}`);
  const iso = utc.toISOString();
  return (
    iso.endsWith("T23:59:59.000Z") && leapSecondDates.has(iso.slice(0, 10))
  );
}

const dotString =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i;
// SMTP permits ASCII space and graphics, including escaped quotes and backslashes.
const quotedString = /^"(?:[\x20-\x21\x23-\x5b\x5d-\x7e]|\\[\x20-\x7e])*"$/;
const domainLabel = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i;
const ipv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

function ipv4Octets(value: string): number[] | undefined {
  if (!ipv4.test(value)) return;
  const octets = value.split(".").map(Number);
  if (octets.every((octet) => octet <= 255)) return octets;
}

function isAddressLiteral(domain: string): boolean {
  if (!domain.endsWith("]")) return false;
  const literal = domain.slice(1, -1);
  if (!/^ipv6:/i.test(literal)) return ipv4Octets(literal) !== undefined;

  let address = literal.slice(5);
  if (!/^[a-f0-9:.]+$/i.test(address)) return false;
  if (address.includes(".")) {
    const boundary = address.lastIndexOf(":") + 1;
    if (boundary === 0) return false;
    const octets = ipv4Octets(address.slice(boundary));
    if (!octets) return false;
    // SMTP Snum allows leading zeroes. Node's IP parser expects canonical octets.
    address = address.slice(0, boundary) + octets.join(".");
  }
  if (!isIPv6(address)) return false;
  if (!address.includes("::")) return true;

  // RFC 5321 compresses at least two 16-bit groups. A dotted suffix uses two.
  const groups = address.split(":").filter(Boolean).length;
  return groups + Number(address.includes(".")) <= 6;
}

export function isEmail(value: string): boolean {
  const separator = value.lastIndexOf("@");
  if (separator <= 0) return false;
  const local = value.slice(0, separator);
  if (!(local.startsWith('"') ? quotedString : dotString).test(local))
    return false;
  const domain = value.slice(separator + 1);
  return domain.startsWith("[")
    ? isAddressLiteral(domain)
    : domain.split(".").every((label) => domainLabel.test(label));
}
