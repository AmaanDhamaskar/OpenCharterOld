import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./theme.css", import.meta.url), "utf8");
const surfaces = ["surface", "surface-raised", "surface-sunken"];
const statusRoles = ["success", "warning", "danger", "info"];
const targets = [
  ...surfaces.flatMap((surface) =>
    ["text", "text-secondary", "text-tertiary", "accent"].map(
      (foreground) => [foreground, surface, 4.5] as const,
    ),
  ),
  ...surfaces.flatMap((surface) =>
    ["outline", "accent", "danger"].map(
      (foreground) => [foreground, surface, 3] as const,
    ),
  ),
  ...statusRoles.map((role) => [role, `${role}-container`, 4.5] as const),
  ["on-accent", "accent", 4.5],
  ["accent", "accent-container", 4.5],
  ["text", "accent-container", 4.5],
] as const;

function luminance(hex: string) {
  const channels = hex
    .match(/\w{2}/g)
    ?.map((channel) => Number.parseInt(channel, 16) / 255);
  if (!channels) throw new Error(`Invalid color: ${hex}`);
  const [red, green, blue] = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return red * 0.2126 + green * 0.7152 + blue * 0.0722;
}

describe.each([
  ["light", /:root\s*\{([^}]+)\}/],
  ["dark", /@utility oc-dark-roles\s*\{([^}]+)\}/],
] as const)("%s theme contrast", (_theme, selector) => {
  const roles = new Map(
    [...css.match(selector)![1].matchAll(/--oc-([\w-]+): #([\da-f]{6});/g)].map(
      ([, role, color]) => [role, color],
    ),
  );
  it.each(targets)("%s on %s meets %d:1", (foreground, background, minimum) => {
    expect(roles.has(foreground)).toBe(true);
    expect(roles.has(background)).toBe(true);
    const colors = [
      luminance(roles.get(foreground)!),
      luminance(roles.get(background)!),
    ];
    expect(
      (Math.max(...colors) + 0.05) / (Math.min(...colors) + 0.05),
    ).toBeGreaterThanOrEqual(minimum);
  });
});
