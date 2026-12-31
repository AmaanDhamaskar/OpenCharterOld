// SPDX-License-Identifier: AGPL-3.0-or-later

export const standardSigningProcessLimitBytes = 384 * 1024 * 1024;

let active: symbol | undefined;

/** Reserve the private T88 artifact process through work and staged custody. */
export function reserveStandardSigningProcess() {
  if (active) return undefined;
  const reservation = Symbol();
  active = reservation;
  return () => {
    if (active === reservation) active = undefined;
  };
}
