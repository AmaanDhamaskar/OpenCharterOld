// SPDX-License-Identifier: AGPL-3.0-or-later

import { z } from "zod";

export const maxSigningMailboxBytes = 254;

const domainLabelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
export const signingMailboxSchema = z
  .string()
  .max(maxSigningMailboxBytes)
  .pipe(
    z.email().refine((value) => {
      const separator = value.indexOf("@");
      return (
        !/[^!-~]/.test(value) &&
        separator <= 64 &&
        value
          .slice(separator + 1)
          .split(".")
          .every((label) => domainLabelPattern.test(label))
      );
    }),
  );
