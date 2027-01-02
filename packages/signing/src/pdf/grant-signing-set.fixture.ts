// SPDX-License-Identifier: AGPL-3.0-or-later

import { vi } from "vitest";
import { grantSigningDocuments } from "./grant-signing-documents.fixture.ts";

export async function grantSetFixture(
  ...args: Parameters<typeof grantSigningDocuments>
) {
  const fixture = await grantSigningDocuments(...args);
  const open = vi.fn(fixture.open);
  const render = vi.fn(fixture.render);
  const roster = {
    ...fixture.roster,
    keys: {
      grantContact: vi.fn(fixture.roster.keys.grantContact),
      deliveryContact: vi.fn(fixture.roster.keys.deliveryContact),
    },
  };
  return {
    ...fixture,
    open,
    render,
    roster,
    options: { ...fixture.options, open, render },
  };
}
