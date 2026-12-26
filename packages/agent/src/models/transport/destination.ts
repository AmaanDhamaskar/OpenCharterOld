import { Resolver } from "node:dns/promises";
import { BlockList, isIP } from "node:net";
import type { EnabledModelSettings, ModelTask } from "../settings/index.ts";

type Route = EnabledModelSettings["routes"][ModelTask];

const compatibleBase = /^https:\/\/[A-Za-z0-9.:[\]-]+(?:\/[A-Za-z0-9._~/-]*)?$/;
const dnsLabel = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

export function providerDestination(route: Route): URL | undefined {
  switch (route.provider) {
    case "openai":
      return new URL("https://api.openai.com/v1/chat/completions");
    case "anthropic":
      return new URL("https://api.anthropic.com/v1/messages");
    case "google": {
      const model = route.model.replace(/^models\//, "");
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(model)) return;
      return new URL(
        "https://generativelanguage.googleapis.com/v1beta/models/" +
          model +
          ":generateContent",
      );
    }
    case "openai-compatible": {
      const base = route.baseUrl;
      if (!compatibleBase.test(base) || base.split("/").some(isDotSegment)) {
        return;
      }
      const url = URL.parse(base);
      if (
        !url ||
        !hostname(url) ||
        url.username ||
        url.password ||
        url.pathname.includes("//")
      ) {
        return;
      }
      url.pathname = url.pathname.replace(/\/$/, "") + "/chat/completions";
      return url;
    }
  }
}

function isDotSegment(segment: string): boolean {
  return segment === "." || segment === "..";
}

export function hostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, "");
}

// IANA special-purpose IPv4 ranges, including globally reachable protocol
// assignments. 224/3 also denies multicast and the reserved high addresses.
const blockedIpv4 = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const) {
  blockedIpv4.addSubnet(address, prefix);
}

const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");
const blockedIpv6 = new BlockList();
for (const [address, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["2620:4f:8000::", 48],
  ["3ffe::", 16],
  ["3fff::", 20],
] as const) {
  blockedIpv6.addSubnet(address, prefix, "ipv6");
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedIpv4.check(address);
  return (
    family === 6 &&
    !address.includes("%") &&
    globalIpv6.check(address, "ipv6") &&
    !blockedIpv6.check(address, "ipv6")
  );
}

function allowMissingFamily(error: unknown): string[] {
  if (error instanceof Error && "code" in error && error.code === "ENODATA") {
    return [];
  }
  throw error;
}

export async function resolveAddresses(
  name: string,
  signal: AbortSignal,
): Promise<string[]> {
  if (isIP(name)) return [name];

  const labels = name.split(".");
  if (
    name.length > 253 ||
    labels.length < 2 ||
    !labels.every((label) => dnsLabel.test(label))
  ) {
    return [];
  }

  signal.throwIfAborted();
  const resolver = new Resolver({ tries: 1 });
  const cancel = () => resolver.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    // A trailing dot makes the configured hostname absolute for DNS queries.
    const [ipv4, ipv6] = await Promise.all([
      resolver.resolve4(name + ".").catch(allowMissingFamily),
      resolver.resolve6(name + ".").catch(allowMissingFamily),
    ]);
    return [...ipv4, ...ipv6];
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
  }
}
