// SPDX-License-Identifier: AGPL-3.0-or-later

import { env } from "node:process";

export function sealedIntakeEnabled(): boolean {
  return env.SIGNING_SEALED_INTAKE_ENABLED === "1";
}
