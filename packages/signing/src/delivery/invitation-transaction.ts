// SPDX-License-Identifier: AGPL-3.0-or-later

import { same } from "./invitation-checks.ts";
import type {
  InvitationOperation,
  PhysicalTransaction,
  RunTransaction,
} from "./invitation-contracts.ts";
import { deny, type invitationWindow } from "./invitation-window.ts";

type Window = ReturnType<typeof invitationWindow>;

type CheckedWrite<Command, Receipt> = {
  transaction: PhysicalTransaction;
  command: Command;
  readReceipt(value: unknown): Receipt;
};

export async function commitInvitationStep<Command, Receipt extends object>(
  operation: InvitationOperation,
  window: Window,
  run: RunTransaction<Command>,
  prepare: (value: unknown) => CheckedWrite<Command, Receipt>,
  readCommit: (value: unknown) => {
    transaction: PhysicalTransaction;
    receipt: Receipt;
  },
) {
  let entered = false;
  let committed = false;
  let finished = false;
  let prepared:
    | { transaction: PhysicalTransaction; receipt: Receipt }
    | undefined;

  try {
    const result = await window.observe(() =>
      run(
        operation,
        async (locked) => {
          if (entered || finished) deny();
          entered = true;
          const step = prepare(await window.observe(() => locked.lock()));
          let submitted = false;
          const reply = await window.observe(() =>
            locked.write(step.command, () => {
              if (submitted || finished) deny();
              window.check();
              submitted = true;
            }),
          );
          if (!submitted || finished) deny();
          prepared = {
            transaction: step.transaction,
            receipt: step.readReceipt(reply),
          };
        },
        () => {
          if (!prepared || committed || finished) deny();
          window.check();
          committed = true;
        },
        window.signal,
      ),
    );

    if (!committed || !prepared) deny();
    const confirmed = readCommit(result);
    if (
      !same(prepared.transaction, confirmed.transaction) ||
      !same(prepared.receipt, confirmed.receipt)
    ) {
      deny();
    }
    return confirmed;
  } finally {
    finished = true;
  }
}
