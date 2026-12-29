// SPDX-License-Identifier: AGPL-3.0-or-later
/* global window, document, fetch, AbortController, TextDecoder, performance */

// This expression runs inline before the rest of the document is parsed.
(path, family, shellProof, expiresAt) => {
  const shellBudget = 300_000;
  let shellDeadline =
    performance.now() + Math.min(shellBudget, expiresAt - Date.now());
  let invitation = "";
  try {
    const fragment = window.location.hash;
    if (fragment.length <= 330) invitation = fragment.slice(1);
    window.history.replaceState(null, "", path);
  } catch {
    invitation = "";
  }

  document.currentScript.remove();
  const unavailable =
    "We couldn't continue. Check your message or ask the sender for a new link.";
  const startPath = "/signing/guest/start";
  const redeemPath = "/signing/guest/redeem";
  const continuePath = "/signing/guest/continue";
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]/;
  const secret = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
  const replyLimit = 512;
  const requestBudget = 15_000;
  const flowBudget = 60_000;
  // This cap keeps the positive uint32 sequence from ever wrapping.
  const maxAttempts = 3;

  function isUuid(value) {
    return typeof value === "string" && value.length === 36 && uuid.test(value);
  }

  function isDecimal(value, minimum) {
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= minimum && String(n) === value;
  }

  function isSecret(value) {
    if (typeof value !== "string") return false;
    return value.length === 43 && secret.test(value);
  }

  function isInvitation(value) {
    const fields = value.split(".");
    if (fields.length !== 11) return false;
    const [
      format,
      key,
      company,
      envelope,
      review,
      assignment,
      purpose,
      attempt,
      expiry,
      nonce,
      tag,
    ] = fields;
    return (
      format === "gi1" &&
      isDecimal(key, 1) &&
      [company, envelope, review, assignment].every(isUuid) &&
      (purpose === "final-confirmation"
        ? family === "signer" && isUuid(attempt)
        : purpose === (family === "signer" ? "sign" : "view") &&
          attempt === "-") &&
      isDecimal(expiry, 0) &&
      isSecret(nonce) &&
      isSecret(tag)
    );
  }

  function isProof(value, prefix) {
    return (
      typeof value === "string" &&
      value.startsWith(prefix + ".") &&
      isSecret(value.slice(4))
    );
  }

  function hasFields(value, fields) {
    return (
      value !== null &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.keys(value).length === fields.length &&
      fields.every((field) => Object.hasOwn(value, field))
    );
  }

  function hasCommands(commands, names) {
    return (
      hasFields(commands, names) &&
      names.every((name) => isProof(commands[name], "gc1")) &&
      new Set(Object.values(commands)).size === names.length
    );
  }

  function isStart(reply) {
    return (
      hasFields(reply, ["flowId", "proof", "commands"]) &&
      isUuid(reply.flowId) &&
      uuidV4.test(reply.flowId) &&
      isProof(reply.proof, "gt1") &&
      hasCommands(reply.commands, ["redeem", "continue", "logout"])
    );
  }

  function isCodeEntry(reply, tab) {
    const names = ["verify", "resend", "continue", "logout"];
    const prior = Object.values(tab.commands);
    return (
      hasFields(reply, ["flowId", "challengeId", "commands"]) &&
      reply.flowId === tab.flowId &&
      isUuid(reply.challengeId) &&
      uuidV4.test(reply.challengeId) &&
      hasCommands(reply.commands, names) &&
      names.every((name) => !prior.includes(reply.commands[name]))
    );
  }

  function post(target, signal, csrf, body, tab) {
    const headers = {
      "Content-Type": "application/json",
      "X-OpenCharter-CSRF": csrf,
    };
    if (tab) headers["X-OpenCharter-Guest-Tab"] = tab;
    return fetch(target, {
      method: "POST",
      mode: "cors",
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal,
      headers,
      body: JSON.stringify(body),
    });
  }

  function discard(stream) {
    void stream?.cancel().catch(() => {});
  }

  async function readReply(response, target) {
    const mediaType = response.headers.get("content-type");
    if (
      response.status !== 200 ||
      response.redirected ||
      response.url !== window.location.origin + target ||
      mediaType !== "application/json; charset=utf-8" ||
      !response.body
    ) {
      discard(response.body);
      return;
    }

    const reader = response.body.getReader();
    const bytes = new Uint8Array(replyLimit);
    let size = 0;
    let complete = false;
    try {
      while (!complete) {
        const { done, value } = await reader.read();
        complete = done;
        if (complete) break;
        if (size + value.length > bytes.length) return;
        bytes.set(value, size);
        size += value.length;
      }
      try {
        const text = new TextDecoder("utf-8", {
          fatal: true,
          ignoreBOM: true,
        }).decode(bytes.subarray(0, size));
        const reply = JSON.parse(text);
        // Compact JSON also rejects duplicate and escaped fields.
        if (JSON.stringify(reply) === text) return reply;
      } catch {
        // A complete malformed reply is a refusal, not a transport loss.
      }
    } finally {
      bytes.fill(0);
      if (!complete) discard(reader);
      reader.releaseLock();
    }
  }

  const isVisible = () => document.visibilityState === "visible";
  const isLanding = () =>
    window.location.href === window.location.origin + path;
  let action;
  let pressedPointer;
  let status;
  let pending;
  let timer;
  let tab;
  let flowDeadline = Infinity;
  let sequence = 0;
  let ready = isLanding() && isVisible() && isInvitation(invitation);
  if (!ready) {
    invitation = "";
    shellProof = "";
  }

  function stopRequest() {
    const request = pending;
    pending = undefined;
    window.clearTimeout(timer);
    request?.controller.abort();
  }

  function reset() {
    ready = false;
    invitation = "";
    shellProof = "";
    tab = undefined;
    pressedPointer = undefined;
    stopRequest();
    if (action) {
      action.disabled = true;
      action.textContent = "Send verification code";
    }
    if (status) status.textContent = unavailable;
  }

  function remaining() {
    const now = performance.now();
    // A wall-clock correction may shorten the shell's lifetime.
    shellDeadline = Math.min(shellDeadline, now + (expiresAt - Date.now()));
    return Math.min(shellDeadline, flowDeadline) - now;
  }

  function isLive() {
    return isVisible() && isLanding() && remaining() > 0;
  }

  function offerContinuation(request) {
    if (pending !== request) return;
    if (tab?.stage !== "redeem" || sequence >= maxAttempts || !isLive()) {
      reset();
      return;
    }

    stopRequest();
    timer = window.setTimeout(reset, remaining());
    status.textContent =
      "The reply was interrupted. You can continue this request.";
    // Give each offer a new activation target before moving focus to it.
    const nextAction = action.cloneNode();
    nextAction.textContent = "Continue";
    action.replaceWith(nextAction);
    action = nextAction;
    enableAction();
    action.focus();
  }

  function current(request) {
    if (pending !== request || request.sequence !== sequence) return false;
    if (!isLive()) {
      reset();
      return false;
    }
    if (performance.now() >= request.deadline) {
      offerContinuation(request);
      return false;
    }
    return true;
  }

  function beginRequest(message) {
    window.clearTimeout(timer);
    action.disabled = true;
    status.textContent = message;
    const budget = Math.min(requestBudget, remaining());
    const request = {
      controller: new AbortController(),
      deadline: performance.now() + budget,
      sequence,
    };
    pending = request;
    timer = window.setTimeout(() => offerContinuation(request), budget);
    return request;
  }

  async function receiveCodeEntry(work, target, request) {
    try {
      const response = await work;
      if (!current(request)) {
        discard(response.body);
        return;
      }
      const reply = await readReply(response, target);
      if (!current(request)) return;
      if (tab?.stage !== "redeem" || !isCodeEntry(reply, tab)) {
        reset();
        return;
      }

      // Replace the source commands together and keep the original tab proof.
      tab = { stage: "code-entry", proof: tab.proof, ...reply };
      stopRequest();
      timer = window.setTimeout(reset, remaining());
      status.textContent = "Verification request accepted.";
    } catch {
      offerContinuation(request);
    }
  }

  async function sendCodeRequest(request) {
    if (!current(request)) return;
    const { signal } = request.controller;
    try {
      const start = post(startPath, signal, shellProof, { family });
      shellProof = "";
      const response = await start;
      if (!current(request)) {
        discard(response.body);
        return;
      }
      const startTab = await readReply(response, startPath);
      if (!current(request)) return;
      if (!isStart(startTab)) {
        reset();
        return;
      }

      const body = { flowId: startTab.flowId, invitation };
      invitation = "";
      tab = { stage: "redeem", ...startTab };
      void receiveCodeEntry(
        post(redeemPath, signal, tab.commands.redeem, body, tab.proof),
        redeemPath,
        request,
      );
    } catch {
      offerContinuation(request);
    }
  }

  function continueCodeRequest(request) {
    if (!current(request)) return;
    try {
      void receiveCodeEntry(
        post(
          continuePath,
          request.controller.signal,
          tab.commands.continue,
          {
            flowId: tab.flowId,
            sourceChallengeId: null,
            sequence: request.sequence,
          },
          tab.proof,
        ),
        continuePath,
        request,
      );
    } catch {
      offerContinuation(request);
    }
  }

  function enableAction() {
    pressedPointer = undefined;
    let spacePressed = false;
    action.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.repeat) {
        event.preventDefault();
      } else if (event.key === " ") {
        spacePressed = event.isTrusted;
      }
    });
    action.addEventListener("keyup", (event) => {
      if (event.key !== " ") return;
      if (!spacePressed) event.preventDefault();
      spacePressed = false;
    });
    action.addEventListener("blur", () => {
      spacePressed = false;
    });
    action.addEventListener("click", activate);
    action.disabled = false;
  }

  function activate(event) {
    if (
      !event.isTrusted ||
      event.currentTarget !== action ||
      action.disabled ||
      pending
    ) {
      return;
    }
    const pointerId = event.pointerId;
    const isPointerClick =
      pointerId === undefined ? event.detail > 0 : pointerId >= 0;
    if (
      isPointerClick &&
      (pressedPointer === undefined ||
        (pointerId !== undefined && pressedPointer !== pointerId))
    ) {
      return;
    }
    pressedPointer = undefined;
    if (ready) {
      ready = false;
      flowDeadline = performance.now() + flowBudget;
      if (!isLive()) {
        reset();
        return;
      }
      void sendCodeRequest(beginRequest("Requesting a verification code…"));
      return;
    }

    if (tab?.stage !== "redeem" || sequence >= maxAttempts || !isLive()) {
      reset();
      return;
    }
    sequence++;
    continueCodeRequest(beginRequest("Continuing your verification request…"));
  }

  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isTrusted) return;
      pressedPointer =
        event.target === action && !action.disabled && event.button === 0
          ? event.pointerId
          : undefined;
    },
    true,
  );
  document.addEventListener(
    "pointercancel",
    (event) => {
      if (event.isTrusted && event.pointerId === pressedPointer) {
        pressedPointer = undefined;
      }
    },
    true,
  );
  window.addEventListener("pagehide", () => reset());
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) reset();
  });
  window.addEventListener("popstate", () => reset());
  window.addEventListener("hashchange", () => {
    reset();
    if (window.location.hash) {
      try {
        window.history.replaceState(null, "", path);
      } catch {
        // The shell remains disabled even if the browser refuses replacement.
      }
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!isVisible()) reset();
  });
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      action = document.querySelector("button");
      status = document.querySelector("#status");
      const budget = remaining();
      if (!ready || !isVisible() || !isLanding() || budget <= 0) {
        reset();
        return;
      }
      timer = window.setTimeout(reset, budget);
      enableAction();
    },
    { once: true },
  );
};
