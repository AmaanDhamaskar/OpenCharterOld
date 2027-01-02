// SPDX-License-Identifier: AGPL-3.0-or-later

import { vi } from "vitest";
import { grantSigningRoster } from "./pdf/grant-signing-roster.fixture.ts";

export {
  holderEmail,
  issuerEmail,
} from "./pdf/grant-signing-roster.fixture.ts";

export function protectGrantRosterFixture(
  ...args: Parameters<typeof grantSigningRoster>
) {
  const roster = grantSigningRoster(...args);
  return {
    ...roster,
    keys: {
      grantContact: vi.fn(roster.keys.grantContact),
      deliveryContact: vi.fn(roster.keys.deliveryContact),
    },
  };
}
