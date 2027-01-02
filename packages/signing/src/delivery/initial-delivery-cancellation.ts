// SPDX-License-Identifier: AGPL-3.0-or-later

import { addAbortListener } from "node:events";
import type { SubscribeInvitationCancellation } from "./invitation-contracts.ts";

type Listener = Parameters<SubscribeInvitationCancellation>[0];

const handoffRecoveryLimitMs = 5_000;

function boundHandoffRecovery<Result>(terminal: Promise<Result>) {
  let timer: ReturnType<typeof setTimeout>;
  const expired = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, handoffRecoveryLimitMs, undefined);
    timer.unref();
  });
  return Promise.race([terminal, expired]).finally(() => clearTimeout(timer));
}

async function notify(listener: Listener) {
  try {
    await listener();
  } catch {
    // Cancellation cleanup cannot surface adapter diagnostics.
  }
}

export function deliveryCancellation(
  signal: AbortSignal,
  discard?: () => void,
) {
  const listeners = new Set<Listener>();
  let closed = false;

  function close() {
    if (closed) return;
    closed = true;
    abort[Symbol.dispose]();
    discard?.();

    const pending = [...listeners];
    listeners.clear();
    for (const listener of pending) void notify(listener);
  }

  const abort = addAbortListener(signal, close);
  if (signal.aborted) close();

  function check() {
    if (closed || signal.aborted) {
      throw new Error("Initial delivery unavailable.");
    }
  }

  const onCancel: SubscribeInvitationCancellation = (listener) => {
    check();
    if (listeners.size >= 16) {
      throw new Error("Initial delivery unavailable.");
    }
    const subscription = () => listener();
    listeners.add(subscription);
    return () => {
      listeners.delete(subscription);
    };
  };

  async function observe<Result>(work: () => Promise<Result>) {
    let interrupt!: (error: Error) => void;
    const interrupted = new Promise<never>((_, reject) => {
      interrupt = reject;
    });
    const unsubscribe = onCancel(() => {
      interrupt(new Error("Initial delivery unavailable."));
    });
    try {
      const result = await Promise.race([
        interrupted,
        Promise.resolve().then(() => {
          check();
          return work();
        }),
      ]);
      check();
      return result;
    } finally {
      unsubscribe();
    }
  }

  async function observeHandoff<Result>(work: () => Promise<Result>) {
    let abandon!: (value: {
      delayed: Promise<Result | undefined>;
    }) => void;
    const interrupted = new Promise<{
      delayed: Promise<Result | undefined>;
    }>((resolve) => {
      abandon = resolve;
    });
    let fallback: ReturnType<typeof setImmediate> | undefined;
    const unsubscribe = onCancel(() => {
      // Prefer the receiver's immediate terminal result. If its adapter is
      // still cleaning up, keep only a bounded wait for the original result.
      fallback = setImmediate(() => {
        abandon({ delayed: boundHandoffRecovery(terminal) });
      });
    });
    const terminal = Promise.resolve()
      .then(() => {
        check();
        return work();
      })
      .catch(() => undefined);
    try {
      return await Promise.race([
        terminal.then((result) => ({ result })),
        interrupted,
      ]);
    } finally {
      clearImmediate(fallback);
      unsubscribe();
    }
  }

  return { onCancel, observe, observeHandoff, close };
}
