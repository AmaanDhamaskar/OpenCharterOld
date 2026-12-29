// SPDX-License-Identifier: AGPL-3.0-or-later
/* global window, document, fetch, AbortController, TextDecoder, performance */

// This expression runs inline before the rest of the document is parsed.
(path, family, shellProof, expiresAt) => {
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
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]/;
  const secret = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
  const replyLimit = 512;
  const requestBudget = 15_000;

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
        ? isUuid(attempt)
        : (purpose === "sign" || purpose === "view") && attempt === "-") &&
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

  function isRedemption(reply, tab) {
    const names = ["verify", "resend", "continue", "logout"];
    const prior = Object.values(tab.commands);
    return (
      hasFields(reply, ["flowId", "challengeId", "commands"]) &&
      reply.flowId === tab.flowId &&
      isUuid(reply.challengeId) &&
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

  async function readReply(response, target) {
    const mediaType = response.headers.get("content-type");
    if (
      response.status !== 200 ||
      response.redirected ||
      response.url !== window.location.origin + target ||
      mediaType !== "application/json; charset=utf-8" ||
      !response.body
    ) {
      throw new Error();
    }

    const reader = response.body.getReader();
    const bytes = new Uint8Array(replyLimit);
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (size + value.length > bytes.length) throw new Error();
        bytes.set(value, size);
        size += value.length;
      }
      const text = new TextDecoder("utf-8", {
        fatal: true,
        ignoreBOM: true,
      }).decode(bytes.subarray(0, size));
      const reply = JSON.parse(text);
      // The broker emits compact JSON. This also rejects duplicate and escaped fields.
      if (JSON.stringify(reply) !== text) throw new Error();
      return reply;
    } finally {
      bytes.fill(0);
      reader.releaseLock();
    }
  }

  const isVisible = () => document.visibilityState === "visible";
  const isLanding = () =>
    window.location.href === window.location.origin + path;
  let action;
  let status;
  let pending;
  let timer;
  let ready = isLanding() && isVisible() && isInvitation(invitation);
  if (!ready) {
    invitation = "";
    shellProof = "";
  }

  function reset(message = unavailable) {
    ready = false;
    invitation = "";
    shellProof = "";
    window.clearTimeout(timer);
    pending?.abort();
    pending = undefined;
    if (action) action.disabled = true;
    if (status) status.textContent = message;
  }

  async function activate(event) {
    if (!event.isTrusted || !ready) return;
    if (!isVisible() || !isLanding() || Date.now() >= expiresAt) {
      reset();
      return;
    }

    ready = false;
    action.disabled = true;
    status.textContent = "Requesting a verification code…";
    window.clearTimeout(timer);
    const controller = new AbortController();
    pending = controller;
    const deadline = performance.now() + requestBudget;
    timer = window.setTimeout(reset, requestBudget);

    function stillActive() {
      return (
        pending === controller &&
        isVisible() &&
        isLanding() &&
        performance.now() < deadline
      );
    }

    try {
      const start = post(startPath, controller.signal, shellProof, { family });
      shellProof = "";
      const tab = await readReply(await start, startPath);
      if (!stillActive() || !isStart(tab)) throw new Error();

      const redeem = post(
        redeemPath,
        controller.signal,
        tab.commands.redeem,
        { flowId: tab.flowId, invitation },
        tab.proof,
      );
      invitation = "";
      const reply = await readReply(await redeem, redeemPath);
      if (!stillActive() || !isRedemption(reply, tab)) throw new Error();
      reset("Verification request accepted.");
    } catch {
      if (pending === controller) reset();
    }
  }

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
      if (!ready || !isVisible() || !isLanding() || Date.now() >= expiresAt) {
        reset();
        return;
      }
      const remaining = expiresAt - Date.now();
      timer = window.setTimeout(reset, Math.min(remaining, 300_000));
      action.addEventListener("click", activate);
      action.disabled = false;
    },
    { once: true },
  );
};
