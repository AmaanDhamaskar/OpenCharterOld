// SPDX-License-Identifier: AGPL-3.0-or-later
/* global window, document, fetch, AbortController, AbortSignal, TextDecoder, performance */

// This expression runs inline before the rest of the document is parsed.
(
  path,
  family,
  shellProof,
  expiresAt,
  issuedAt,
  limits,
  createNotice,
  createDocuments,
  createFieldEditor,
  loadDraftReview,
) => {
  const shellBudget = 300_000;
  const shellStarted = performance.now();
  const shellDeadline = shellStarted + shellBudget;
  // Issuance bounds wall time at navigation start. The monotonic clock
  // counts elapsed navigation time, including transit before this script.
  let wallOffset = Math.max(issuedAt, Date.now() - shellStarted);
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
  const exited = "You exited guest access in this tab.";
  const startPath = "/signing/guest/start";
  const redeemPath = "/signing/guest/redeem";
  const continuePath = "/signing/guest/continue";
  const verifyPath = "/signing/guest/verify";
  const noticePath = "/signing/guest/open-notice";
  const consentPath = "/signing/guest/consent";
  const fieldPlanPath = "/signing/guest/field-plan";
  const submitDraftPath = "/signing/guest/submit-draft";
  const confirmDraftPath = "/signing/guest/confirm-draft";
  const signatureReplyBytes = '{"signed":true}'.length;
  const draftUnavailable =
    "We couldn't open your checked draft. Contact the sender.";
  const signatureUnavailable =
    "We couldn't confirm your signature. Contact the sender.";
  const privateReplyPolicy =
    "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";
  const logoutPath = "/signing/guest/logout";
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab]/;
  const secret = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
  const replyLimit = 512;
  const noticeReplyLimit = 4_096;
  const consentAcknowledgementBytes = '{"status":"recorded"}'.length;
  const consentReplyLimit =
    '{"status":"recorded","fieldPlanProof":""}'.length + 47;
  const requestBudget = 15_000;
  const flowBudget = 60_000;
  const codeBudget = 300_000;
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

  function invitationPurpose(value) {
    const fields = value.split(".");
    if (fields.length !== 11) return;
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
    if (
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
    ) {
      return purpose;
    }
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

  function hasFreshCommands(reply, tab, names) {
    if (!hasCommands(reply.commands, names)) return false;
    const priorProofs = [tab.proof, ...Object.values(tab.commands)];
    const prior = priorProofs.map((proof) => proof.slice(4));
    const next = Object.values(reply.commands).map((proof) => proof.slice(4));
    if (reply.proof) next.push(reply.proof.slice(4));
    return (
      new Set(next).size === next.length &&
      next.every((proof) => !prior.includes(proof))
    );
  }

  function isCodeEntry(reply, tab) {
    return (
      hasFields(reply, ["flowId", "challengeId", "commands"]) &&
      reply.flowId === tab.flowId &&
      isUuid(reply.challengeId) &&
      uuidV4.test(reply.challengeId) &&
      (tab.stage === "redeem" || reply.challengeId === tab.challengeId) &&
      hasFreshCommands(reply, tab, ["verify", "resend", "continue", "logout"])
    );
  }

  function isVerified(reply, tab) {
    return (
      hasFields(reply, ["flowId", "proof", "commands"]) &&
      reply.flowId === tab.flowId &&
      isProof(reply.proof, "gt1") &&
      hasFreshCommands(reply, tab, ["open-notice", "logout"])
    );
  }

  const notice = createNotice(hasFields, isProof, limits.documents);
  const documents = createDocuments(limits);
  const fields = createFieldEditor(limits);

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

  async function readReply(response, target, limit = replyLimit, signal) {
    const { headers } = response;
    const draftReply =
      target === submitDraftPath || target === confirmDraftPath;
    const privateReply =
      target === consentPath || target === fieldPlanPath || draftReply;
    const length = privateReply ? headers.get("content-length") : null;
    if (
      response.status !== 200 ||
      response.redirected ||
      response.url !== window.location.origin + target ||
      headers.get("content-type") !== "application/json; charset=utf-8" ||
      ((target === noticePath || privateReply) &&
        (headers.get("cache-control") !== "private, no-store" ||
          headers.get("referrer-policy") !== "no-referrer")) ||
      (privateReply &&
        (headers.get("content-security-policy") !== privateReplyPolicy ||
          headers.get("x-content-type-options") !== "nosniff" ||
          headers.has("content-encoding") ||
          headers.has("content-range"))) ||
      (length !== null && (!isDecimal(length, 1) || Number(length) > limit)) ||
      ((target === fieldPlanPath || draftReply) && length === null) ||
      (draftReply && response.type !== "basic") ||
      signal?.aborted ||
      !response.body
    ) {
      discard(response.body);
      return;
    }

    const reader = response.body.getReader();
    const bytes = new Uint8Array(length === null ? limit : Number(length));
    const cancel = () => {
      bytes.fill(0);
      discard(reader);
    };
    let size = 0;
    let complete = false;
    signal?.addEventListener("abort", cancel, { once: true });
    try {
      while (!complete && !signal?.aborted) {
        const { done, value } = await reader.read();
        complete = done;
        if (complete) break;
        try {
          if (signal?.aborted || size + value.length > bytes.length) return;
          bytes.set(value, size);
          size += value.length;
        } finally {
          if (privateReply) value.fill(0);
        }
      }
      if (
        signal?.aborted ||
        (length !== null && size !== Number(length)) ||
        (target === consentPath &&
          length === null &&
          size !== consentAcknowledgementBytes)
      ) {
        return;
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
      signal?.removeEventListener("abort", cancel);
      bytes.fill(0);
      if (!complete) discard(reader);
      reader.releaseLock();
    }
  }

  const isVisible = () => document.visibilityState === "visible";
  const isLanding = () =>
    window.location.href === window.location.origin + path;
  let action;
  let exitAction;
  let instructions;
  let pressedPointer;
  let status;
  let codeEntry;
  let codeInput;
  let title;
  let noticePanel;
  let noticeAccess;
  let noticeRows;
  let consentVersion;
  let standardSigner = false;
  let fieldPlanProof;
  let fieldPanel;
  let fieldEditor;
  let openDraftReview;
  let draftPanel;
  let draft;
  const previewDeadlines = new Map();
  let documentPanel;
  let documentView;
  let documentTimer;
  let revokeDownload;
  const documentButtons = new Set();
  let pending;
  let timer;
  let tab;
  let flowDeadline = Infinity;
  let codeDeadline;
  let sequence = 0;
  let purpose = isLanding() && isVisible() && invitationPurpose(invitation);
  let ready = Boolean(purpose);
  if (!ready) {
    invitation = "";
    shellProof = "";
  }

  function stopRequest() {
    const request = pending;
    pending = undefined;
    window.clearTimeout(timer);
    if (request) {
      request.sourceProof = undefined;
      request.controller.abort();
    }
  }

  function clearCode() {
    codeInput.value = "";
    codeInput.disabled = true;
    codeInput.autocomplete = "off";
    codeInput.removeAttribute("aria-invalid");
  }

  function retire() {
    ready = false;
    invitation = "";
    shellProof = "";
    tab = undefined;
    purpose = undefined;
    noticeAccess = undefined;
    noticeRows = undefined;
    consentVersion = undefined;
    standardSigner = false;
    fieldPlanProof = undefined;
    clearDraft();
    openDraftReview = undefined;
    previewDeadlines.clear();
    clearFieldEditor();
    clearDocument();
    documentButtons.clear();
    pressedPointer = undefined;
    stopRequest();
    if (codeEntry) {
      clearCode();
      codeEntry.hidden = true;
    }
    if (exitAction) {
      exitAction.disabled = true;
      exitAction.hidden = true;
    }
    if (noticePanel) {
      noticePanel.hidden = true;
      noticePanel.replaceChildren();
      title.textContent = "Verify your access";
    }
  }

  function reset() {
    retire();
    if (instructions) instructions.hidden = false;
    if (action) {
      action.disabled = true;
      action.textContent = "Send verification code";
      action.removeAttribute("aria-describedby");
      action.hidden = false;
    }
    if (status) status.textContent = unavailable;
  }

  function observeWallOffset(now) {
    // Keep the issuance bound and the highest observed browser offset.
    wallOffset = Math.max(wallOffset, Date.now() - now);
    return wallOffset;
  }

  function remaining(now = performance.now(), offset = observeWallOffset(now)) {
    if (noticeAccess) {
      return Math.min(codeDeadline, noticeAccess.expiresAt - offset) - now;
    }
    if (tab?.stage === "code-entry" || tab?.stage === "verified") {
      return codeDeadline - now;
    }
    return Math.min(shellDeadline, flowDeadline, expiresAt - offset) - now;
  }

  function isLive(now, offset) {
    return isVisible() && isLanding() && remaining(now, offset) > 0;
  }

  function handleRequestLoss(request) {
    if (pending !== request) return;
    if (tab?.stage !== "redeem" || sequence >= maxAttempts || !isLive()) {
      reset();
      return;
    }

    stopRequest();
    timer = window.setTimeout(reset, remaining());
    status.textContent =
      "The reply was interrupted. You can continue this request.";
    replaceAction("Continue");
    action.focus();
  }

  function current(request) {
    if (pending !== request || request.sequence !== sequence) return false;
    if (!isLive()) {
      reset();
      return false;
    }
    if (
      performance.now() >= request.deadline ||
      (request.expiresAt && releaseRemaining(request.expiresAt) <= 0)
    ) {
      request.onLoss(request);
      return false;
    }
    return true;
  }

  function beginRequest(message, onLoss = handleRequestLoss) {
    window.clearTimeout(timer);
    action.disabled = true;
    exitAction.disabled = true;
    for (const button of documentButtons) button.disabled = true;
    status.textContent = message;
    const budget = Math.min(requestBudget, remaining());
    const request = {
      controller: new AbortController(),
      deadline: performance.now() + budget,
      sequence,
      onLoss,
    };
    pending = request;
    timer = window.setTimeout(() => onLoss(request), budget);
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

      offerCodeEntry(reply, "Verification request accepted.");
    } catch {
      handleRequestLoss(request);
    }
  }

  function offerCodeEntry(reply, message) {
    // Replace the entire command bundle and keep the original tab proof.
    tab = { stage: "code-entry", proof: tab.proof, ...reply };
    stopRequest();
    timer = window.setTimeout(reset, remaining());
    instructions.hidden = true;
    codeEntry.hidden = false;
    codeInput.disabled = false;
    codeInput.autocomplete = "one-time-code";
    status.textContent = message;
    replaceAction("Verify code");
    offerExit();
    codeInput.focus();
  }

  async function receiveVerification(work, request) {
    try {
      const response = await work;
      if (!current(request)) {
        discard(response.body);
        return;
      }
      const reply = await readReply(response, verifyPath);
      if (!current(request)) return;
      if (isVerified(reply, tab)) {
        tab = { stage: "verified", ...reply };
        stopRequest();
        timer = window.setTimeout(reset, remaining());
        codeEntry.hidden = true;
        status.textContent = "Code verified.";
        offerExit();
        if (purpose === "sign" || purpose === "view") {
          replaceAction("Show access notice");
          action.focus();
        } else {
          action.hidden = true;
          status.focus();
        }
      } else if (isCodeEntry(reply, tab)) {
        offerCodeEntry(
          reply,
          "Check the code from your message and try again.",
        );
      } else {
        reset();
      }
    } catch {
      handleRequestLoss(request);
    }
  }

  async function receiveNotice(work, request) {
    try {
      const response = await work;
      if (!current(request)) {
        discard(response.body);
        return;
      }
      const reply = await readReply(response, noticePath, noticeReplyLimit);
      if (!current(request)) return;
      const expiresAt = notice.check(reply, purpose, tab);
      if (expiresAt === undefined) {
        reset();
        return;
      }

      if (!current(request)) return;
      const now = performance.now();
      const deadline = expiresAt - observeWallOffset(now);
      const budget = Math.min(codeDeadline, deadline) - now;
      if (budget <= 0) {
        reset();
        return;
      }

      noticeAccess = { proofs: reply.proofs, expiresAt };
      tab.commands = { logout: tab.commands.logout };
      noticeRows = notice.render(noticePanel, reply.notice);
      consentVersion = reply.notice.consent?.version;
      standardSigner = purpose === "sign" && reply.notice.mode === "standard";
      stopRequest();
      timer = window.setTimeout(reset, budget);
      offerNoticeActions();
      status.textContent = "Access notice opened.";
      title.textContent = "Document access notice";
      offerExit();
      title.focus();
    } catch {
      handleRequestLoss(request);
    }
  }

  function activateNotice() {
    const proof = tab.commands["open-notice"];
    if (!proof) return;
    if (!isLive()) {
      reset();
      return;
    }

    const request = beginRequest("Opening your access notice…");
    status.focus();
    if (!current(request)) return;
    try {
      void receiveNotice(
        post(
          noticePath,
          request.controller.signal,
          proof,
          { flowId: tab.flowId },
          tab.proof,
        ),
        request,
      );
    } catch {
      handleRequestLoss(request);
    }
  }

  function freshDraftProof(proof, request) {
    if (!isProof(proof, "gc1")) return false;
    const liveProofs = [
      request.sourceProof,
      tab.proof,
      tab.commands.logout,
      ...noticeAccess.proofs.documents.flatMap(({ preview, download }) => [
        preview,
        download,
      ]),
    ];
    const secret = proof.slice(4);
    return liveProofs.every((current) => current?.slice(4) !== secret);
  }

  function finishConsent(request, recorded = false, proof) {
    if (pending !== request) return;
    if (!isLive()) {
      reset();
      return;
    }

    stopRequest();
    fieldPlanProof = proof;
    timer = window.setTimeout(reset, remaining());
    offerNoticeActions();
    status.textContent = recorded
      ? "Electronic consent recorded."
      : "We couldn't confirm electronic consent. Contact the sender.";
    offerExit();
    if (fieldPlanProof) action.focus();
  }

  async function receiveConsent(work, request) {
    try {
      const response = await work;
      if (!current(request)) {
        discard(response.body);
        return;
      }
      const reply = await readReply(
        response,
        consentPath,
        consentReplyLimit,
        request.controller.signal,
      );
      if (!current(request)) return;
      if (hasFields(reply, ["status"]) && reply.status === "recorded") {
        finishConsent(request, true);
      } else if (
        standardSigner &&
        hasFields(reply, ["status", "fieldPlanProof"]) &&
        Object.keys(reply)[0] === "status" &&
        reply.status === "recorded" &&
        freshDraftProof(reply.fieldPlanProof, request)
      ) {
        finishConsent(request, true, reply.fieldPlanProof);
      } else {
        finishConsent(request);
      }
    } catch {
      finishConsent(request);
    }
  }

  function activateConsent(version) {
    const proof = noticeAccess?.proofs.consent;
    if (purpose !== "sign" || tab?.stage !== "verified" || !proof) return;
    if (!isLive()) {
      reset();
      return;
    }

    // The proof belongs to this attempt. Keep the independent document grants.
    noticeAccess.proofs.consent = null;
    clearDocument();
    const request = beginRequest(
      "Recording electronic consent…",
      finishConsent,
    );
    request.sourceProof = proof;
    status.focus();
    if (!current(request)) return;
    try {
      void receiveConsent(
        post(
          consentPath,
          request.controller.signal,
          proof,
          { flowId: tab.flowId, version, accepted: true },
          tab.proof,
        ),
        request,
      );
    } catch {
      finishConsent(request);
    }
  }

  function addDocumentButton(container, label, command) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    documentButtons.add(button);
    enableAction(button, command);
    container.append(button);
    return button;
  }

  function offerNoticeActions() {
    if (noticeAccess.proofs.consent) {
      replaceAction("Accept electronic consent", () =>
        activateConsent(consentVersion),
      );
      action.setAttribute(
        "aria-describedby",
        "consent-version consent-affirmation",
      );
    } else if (fieldPlanProof) {
      replaceAction("Enter assigned fields", activateFieldPlan);
      action.removeAttribute("aria-describedby");
    } else {
      action.hidden = true;
    }
    noticeRows.forEach(({ actions, label }, index) => {
      for (const button of actions.children) documentButtons.delete(button);
      actions.replaceChildren();
      const grant = noticeAccess.proofs.documents[index];
      if (grant.preview) {
        addDocumentButton(actions, "Preview " + label, () =>
          activateDocument("preview", index + 1),
        );
      }
      if (grant.download) {
        addDocumentButton(actions, "Request download of " + label, () =>
          activateDocument("download", index + 1),
        );
      }
    });
  }

  function clearFieldEditor() {
    const editor = fieldEditor;
    fieldEditor = undefined;
    if (editor?.previewAction) documentButtons.delete(editor.previewAction);
    editor?.clear();
    if (!fieldPanel) return;
    fieldPanel.hidden = true;
    fieldPanel.replaceChildren();
  }

  function fieldEditorLive() {
    if (!fieldEditor) return false;
    if (isLive()) return true;
    reset();
    return false;
  }

  function finishFieldPlan(request, reply) {
    if (pending !== request) return;
    if (!isLive()) {
      reset();
      return;
    }

    stopRequest();
    timer = window.setTimeout(reset, remaining());
    offerNoticeActions();
    offerExit();
    if (documentView && viewLive(documentView)) {
      for (const button of request.viewActions) button.disabled = false;
    }
    if (!tab) return;
    if (reply) {
      try {
        const editor = fields.mount(
          fieldPanel,
          reply.fields,
          tab.flowId,
          fieldEditorLive,
          editDraft,
        );
        fieldEditor = {
          ...editor,
          rows: reply.fields,
          submitDraftProof: reply.submitDraftProof,
        };
        offerDraftReview();
        if (!fieldEditorLive()) return;
        status.textContent = "Assigned fields opened.";
        editor.heading.focus();
        return;
      } catch {
        clearFieldEditor();
      }
    }
    status.textContent =
      "We couldn't open your assigned fields. Contact the sender.";
    status.focus();
  }

  async function receiveFieldPlan(work, request) {
    let reply;
    try {
      const response = await work;
      if (!current(request)) {
        discard(response.body);
        return;
      }
      const candidate = await readReply(
        response,
        fieldPlanPath,
        limits.metadataBytes,
        request.controller.signal,
      );
      if (!current(request)) return;
      if (
        hasFields(candidate, ["fields", "submitDraftProof"]) &&
        Object.keys(candidate)[0] === "fields" &&
        freshDraftProof(candidate.submitDraftProof, request) &&
        fields.checkPlan(candidate.fields, noticeRows.length)
      ) {
        reply = candidate;
      }
      if (!current(request)) return;
    } catch {
      // Loss consumes the plan command and leaves the other grants available.
    }
    finishFieldPlan(request, reply);
  }

  function activateFieldPlan() {
    if (!standardSigner || tab?.stage !== "verified" || !fieldPlanProof) return;
    if (!isLive()) {
      reset();
      return;
    }

    const proof = fieldPlanProof;
    fieldPlanProof = undefined;
    const viewActions = [...documentPanel.querySelectorAll("button")].filter(
      (button) => !button.disabled,
    );
    const request = beginRequest(
      "Opening your assigned fields…",
      finishFieldPlan,
    );
    request.sourceProof = proof;
    request.viewActions = viewActions;
    offerExit();
    status.focus();
    if (!current(request)) return;
    try {
      void receiveFieldPlan(
        post(
          fieldPlanPath,
          request.controller.signal,
          proof,
          { flowId: tab.flowId },
          tab.proof,
        ),
        request,
      );
    } catch {
      finishFieldPlan(request);
    }
  }

  function offerDraftReview() {
    if (!loadDraftReview) return;
    try {
      openDraftReview = loadDraftReview();
    } catch {
      return;
    }
    if (typeof openDraftReview !== "function") return;
    fieldEditor.previewAction = addDocumentButton(
      fieldPanel,
      "Review checked draft",
      activateDraftPreview,
    );
    updateDraftOffer();
  }

  function draftDeadline() {
    if (!noticeRows || previewDeadlines.size !== noticeRows.length) return 0;
    const now = performance.now();
    const offset = observeWallOffset(now);
    return Math.min(
      now + remaining(now, offset),
      ...[...previewDeadlines.values()].map((expiresAt) => expiresAt - offset),
    );
  }

  function updateDraftOffer() {
    if (fieldEditor?.previewAction) {
      fieldEditor.previewAction.disabled =
        Boolean(pending) ||
        !fieldEditor.submitDraftProof ||
        !fieldEditor.values() ||
        !(draftDeadline() > performance.now());
    }
  }

  function clearDraft() {
    const old = draft;
    draft = undefined;
    if (!old) return;
    old.proof = undefined;
    old.values.length = 0;
    old.controller.abort();
    if (old.request === pending) stopRequest();
  }

  function restoreDraftActions() {
    if (!isLive()) {
      reset();
      return false;
    }
    window.clearTimeout(timer);
    timer = window.setTimeout(reset, remaining());
    offerNoticeActions();
    offerExit();
    updateDraftOffer();
    return true;
  }

  function retireDraftView(view, focusStatus = true) {
    if (draft !== view) return;
    const message = view.signing ? signatureUnavailable : draftUnavailable;
    clearDraft();
    if (!restoreDraftActions()) return;
    status.textContent = message;
    if (focusStatus) status.focus();
  }

  function editDraft() {
    if (draft) retireDraftView(draft, false);
    updateDraftOffer();
  }

  function loseDraftPreview(request) {
    if (draft?.request === request) retireDraftView(draft);
  }

  function checkDraftPages(reply, request, rows) {
    return (
      hasFields(reply, ["pages", "confirmDraftProof"]) &&
      Object.keys(reply)[0] === "pages" &&
      freshDraftProof(reply.confirmDraftProof, request) &&
      Array.isArray(reply.pages) &&
      reply.pages.length === noticeRows.length &&
      reply.pages.every(
        (count) =>
          Number.isInteger(count) &&
          count > 0 &&
          count <= limits.pagesPerDocument,
      ) &&
      reply.pages.reduce((total, count) => total + count, 0) <=
        limits.pagesPerSet &&
      rows.every(([ordinal, page]) => page <= reply.pages[ordinal - 1])
    );
  }

  function draftIsCurrent(view) {
    if (
      view !== draft ||
      view.controller.signal.aborted ||
      !isLive() ||
      draftDeadline() <= performance.now()
    ) {
      return false;
    }
    const currentValues = fieldEditor?.values();
    return (
      currentValues?.length === view.values.length &&
      currentValues.every((value, index) => value === view.values[index])
    );
  }

  function activateDraftPreview() {
    if (
      !standardSigner ||
      !openDraftReview ||
      draft ||
      !fieldEditor?.submitDraftProof
    ) {
      return;
    }
    const values = fieldEditor.values();
    if (!values || !isLive() || draftDeadline() <= performance.now()) {
      updateDraftOffer();
      return;
    }

    const rows = fieldEditor.rows;
    clearDocument();
    const request = beginRequest("Checking your draft…", loseDraftPreview);
    request.sourceProof = fieldEditor.submitDraftProof;
    fieldEditor.submitDraftProof = undefined;
    const view = { controller: new AbortController(), request, values };
    draft = view;
    const { flowId } = tab;
    offerExit();
    status.focus();

    let dispatched = false;
    void (async () => {
      try {
        const opened = await openDraftReview({
          panel: draftPanel,
          flowId,
          rows,
          values,
          signal: view.controller.signal,
          current: () => draftIsCurrent(view),
          documentDeadline: draftDeadline,
          offer(button, command) {
            documentButtons.add(button);
            enableAction(button, command);
          },
          dismiss: (button) => documentButtons.delete(button),
          async submit(signal) {
            if (
              dispatched ||
              signal.aborted ||
              !current(request) ||
              !draftIsCurrent(view)
            ) {
              throw new Error("Draft unavailable.");
            }
            dispatched = true;
            const response = await post(
              submitDraftPath,
              AbortSignal.any([signal, request.controller.signal]),
              request.sourceProof,
              { flowId, values },
              tab.proof,
            );
            const reply = await readReply(
              response,
              submitDraftPath,
              replyLimit,
              request.controller.signal,
            );
            if (
              !current(request) ||
              !draftIsCurrent(view) ||
              !checkDraftPages(reply, request, rows)
            ) {
              throw new Error("Draft unavailable.");
            }
            view.proof = reply.confirmDraftProof;
            return { response, pages: reply.pages };
          },
          confirm: (bind, isCurrent) =>
            activateSignature(view, bind, isCurrent),
          retired: () => retireDraftView(view),
        });
        if (
          !opened ||
          !current(request) ||
          !draftIsCurrent(view) ||
          !view.proof
        ) {
          retireDraftView(view);
          return;
        }
        stopRequest();
        view.request = undefined;
        restoreDraftActions();
        status.textContent = "Checked draft ready to review.";
      } catch {
        retireDraftView(view);
      }
    })();
  }

  function finishSignature(request, signed) {
    const view = draft;
    if (!view || view.request !== request || pending !== request) return;
    clearDraft();
    clearFieldEditor();
    if (!restoreDraftActions()) return;
    status.textContent = signed ? "Signature recorded." : signatureUnavailable;
    status.focus();
  }

  function loseSignature(request) {
    finishSignature(request, false);
  }

  async function receiveSignature(work, request, isCurrent) {
    try {
      const response = await work;
      if (!current(request)) {
        discard(response.body);
        return;
      }
      const reply = await readReply(
        response,
        confirmDraftPath,
        signatureReplyBytes,
        request.controller.signal,
      );
      if (!current(request)) return;
      finishSignature(
        request,
        isCurrent() && hasFields(reply, ["signed"]) && reply.signed === true,
      );
    } catch {
      loseSignature(request);
    }
  }

  function activateSignature(view, bind, isCurrent) {
    if (pending || !view.proof || !draftIsCurrent(view) || !isCurrent()) {
      return;
    }
    const proof = view.proof;
    view.proof = undefined;
    view.signing = true;
    const request = beginRequest("Recording your signature…", loseSignature);
    view.request = request;
    offerExit();
    status.focus();
    let dispatchable = true;
    let sent = false;
    try {
      bind(() => {
        if (!dispatchable || sent || !isCurrent() || !current(request)) return;
        sent = true;
        void receiveSignature(
          post(
            confirmDraftPath,
            request.controller.signal,
            proof,
            { flowId: tab.flowId, confirmed: true },
            tab.proof,
          ),
          request,
          isCurrent,
        );
      });
    } catch {
      loseSignature(request);
    } finally {
      dispatchable = false;
      if (!sent) loseSignature(request);
    }
  }

  function clearDocument() {
    window.clearTimeout(documentTimer);
    revokeDownload?.();
    revokeDownload = undefined;
    documentView?.bytes.fill(0);
    documentView = undefined;
    if (!documentPanel) return;
    documentPanel.hidden = true;
    const canvas = documentPanel.querySelector("canvas");
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    for (const button of documentPanel.querySelectorAll("button")) {
      documentButtons.delete(button);
    }
    documentPanel.replaceChildren();
  }

  function expireDocument() {
    clearDocument();
    status.textContent = "Document access expired.";
    status.focus();
  }

  function releaseRemaining(expiresAt) {
    const now = performance.now();
    return expiresAt - observeWallOffset(now) - now;
  }

  function viewLive(view) {
    if (documentView !== view) return false;
    const now = performance.now();
    const offset = observeWallOffset(now);
    if (!isLive(now, offset)) {
      reset();
      return false;
    }
    if (view.expiresAt - offset <= now) {
      expireDocument();
      return false;
    }
    return true;
  }

  function presentDocument(view, ordinal) {
    const label = "Document " + ordinal;
    const heading = document.createElement("h2");
    heading.textContent = label;
    heading.tabIndex = -1;
    documentView = view;
    documentPanel.append(heading);

    if (view.pages) {
      const canvas = document.createElement("canvas");
      canvas.setAttribute("role", "img");
      const position = document.createElement("p");
      position.setAttribute("role", "status");
      position.setAttribute("aria-atomic", "true");
      const nav = document.createElement("nav");
      nav.setAttribute("aria-label", label + " pages");
      const pages = view.pages;
      let index = 0;
      const previous = addDocumentButton(nav, "Previous page", () =>
        showPage(index - 1),
      );
      const next = addDocumentButton(nav, "Next page", () =>
        showPage(index + 1),
      );
      function showPage(page) {
        if (!viewLive(view) || page < 0 || page >= pages.length) return;
        try {
          documents.paint(canvas, view.bytes, pages[page]);
        } catch {
          clearDocument();
          status.textContent = documentUnavailable;
          status.focus();
          return;
        }
        if (!viewLive(view)) return;
        index = page;
        position.textContent = "Page " + (index + 1) + " of " + pages.length;
        canvas.setAttribute(
          "aria-label",
          label + ", page " + (index + 1) + " of " + pages.length,
        );
        const focus = document.activeElement;
        previous.disabled = index === 0;
        next.disabled = index === pages.length - 1;
        if (focus === previous && previous.disabled) next.focus();
        if (focus === next && next.disabled) previous.focus();
      }

      nav.hidden = pages.length === 1;
      documentPanel.append(position, canvas, nav);
      showPage(0);
    } else {
      addDocumentButton(documentPanel, "Save document", () => {
        if (!viewLive(view)) return;
        let save;
        try {
          save = documents.prepareSave(view.bytes);
          // The synchronous copy can consume the remaining release window.
          if (!viewLive(view)) return;
          save.dispatch();
          clearDocument();
          revokeDownload = save.revoke;
          save = undefined;
          status.textContent = "Document download started.";
        } catch {
          clearDocument();
          status.textContent = documentUnavailable;
        } finally {
          save?.revoke();
        }
        status.focus();
      });
    }

    if (!viewLive(view)) return;
    documentPanel.hidden = false;
    documentTimer = window.setTimeout(
      expireDocument,
      releaseRemaining(view.expiresAt),
    );
    heading.focus();
  }

  const documentUnavailable =
    "We couldn't open this document. Contact the sender.";

  function finishDocument(request, output) {
    if (pending !== request) return;
    if (!isLive()) {
      reset();
      return;
    }
    stopRequest();
    timer = window.setTimeout(reset, remaining());
    offerNoticeActions();
    offerExit();
    if (output && releaseRemaining(request.expiresAt) > 0) {
      try {
        status.textContent = output.pages
          ? "Document preview opened."
          : "Document ready to download.";
        const view = { ...output, expiresAt: request.expiresAt };
        presentDocument(view, request.ordinal);
        if (documentView) {
          if (output.pages) {
            previewDeadlines.set(request.ordinal, view.expiresAt);
          }
          updateDraftOffer();
          return true;
        }
      } catch {
        clearDocument();
      }
    }
    updateDraftOffer();
    status.textContent = documentUnavailable;
    status.focus();
  }

  async function receiveDocument(work, target, request) {
    let output;
    try {
      const response = await work;
      output = await documents.read(
        response,
        target,
        request.controller.signal,
        () => current(request),
        (expiresAt) => {
          request.expiresAt = expiresAt;
          const now = performance.now();
          const deadline = expiresAt - observeWallOffset(now);
          const budget = deadline - now;
          if (budget <= 0) return false;
          if (deadline < request.deadline) {
            request.deadline = deadline;
            window.clearTimeout(timer);
            timer = window.setTimeout(() => finishDocument(request), budget);
          }
          return true;
        },
      );
      if (current(request) && finishDocument(request, output)) {
        output = undefined;
      }
    } catch {
      finishDocument(request);
    } finally {
      output?.bytes.fill(0);
    }
  }

  function activateDocument(command, ordinal) {
    const grant = noticeAccess?.proofs.documents[ordinal - 1];
    const proof = grant?.[command];
    if (tab?.stage !== "verified" || !proof) return;
    if (!isLive()) {
      reset();
      return;
    }

    grant[command] = null;
    clearDraft();
    clearDocument();
    const request = beginRequest(
      command === "preview"
        ? "Opening document preview…"
        : "Checking download…",
      finishDocument,
    );
    request.ordinal = ordinal;
    // Exit may cancel a document transfer and retire its local custody.
    offerExit();
    status.focus();
    if (!current(request)) return;
    const target = "/signing/guest/" + command;
    try {
      void receiveDocument(
        post(
          target,
          request.controller.signal,
          proof,
          { flowId: tab.flowId, ordinal },
          tab.proof,
        ),
        target,
        request,
      );
    } catch {
      finishDocument(request);
    }
  }

  function showInvalidCode() {
    codeInput.setAttribute("aria-invalid", "true");
    status.textContent = "Enter exactly eight digits.";
    codeInput.focus();
  }

  function submitCode() {
    if (tab?.stage !== "code-entry" || codeInput.disabled || pending) return;
    if (!isLive()) {
      reset();
      return;
    }
    const code = codeInput.value;
    if (code.length !== 8 || !/^[0-9]{8}$/.test(code)) {
      showInvalidCode();
      return;
    }

    clearCode();
    const request = beginRequest("Checking your code…");
    if (!current(request)) return;
    try {
      void receiveVerification(
        post(
          verifyPath,
          request.controller.signal,
          tab.commands.verify,
          { flowId: tab.flowId, challengeId: tab.challengeId, code },
          tab.proof,
        ),
        request,
      );
    } catch {
      handleRequestLoss(request);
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
      handleRequestLoss(request);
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
      handleRequestLoss(request);
    }
  }

  function replaceAction(label, command = activate) {
    const nextAction = action.cloneNode();
    nextAction.textContent = label;
    action.replaceWith(nextAction);
    action = nextAction;
    enableAction(action, command);
  }

  function offerExit() {
    const nextAction = exitAction.cloneNode(true);
    exitAction.replaceWith(nextAction);
    exitAction = nextAction;
    exitAction.hidden = false;
    enableAction(exitAction, activateExit);
  }

  async function receiveExit(work, request) {
    try {
      const response = await work;
      discard(response.body);
    } catch {
      // All outcomes leave the same local exit in place.
    } finally {
      if (pending === request) stopRequest();
    }
  }

  function activateExit() {
    if (tab?.stage !== "code-entry" && tab?.stage !== "verified") return;
    if (!isLive()) {
      reset();
      return;
    }

    const deadline = performance.now() + Math.min(requestBudget, remaining());
    const { flowId, proof } = tab;
    const logoutProof = tab.commands.logout;
    const body =
      tab.stage === "code-entry"
        ? { flowId, challengeId: tab.challengeId }
        : { flowId };

    retire();
    instructions.hidden = true;
    action.disabled = true;
    action.hidden = true;
    status.textContent = exited;
    status.focus();

    const budget = deadline - performance.now();
    if (budget <= 0) return;
    const request = { controller: new AbortController() };
    pending = request;
    timer = window.setTimeout(stopRequest, budget);
    try {
      void receiveExit(
        post(logoutPath, request.controller.signal, logoutProof, body, proof),
        request,
      );
    } catch {
      stopRequest();
    }
  }

  function isOffered(button) {
    return (
      button === action || button === exitAction || documentButtons.has(button)
    );
  }

  function enableAction(button, command) {
    // Each offer needs a new activation target and a new pointer press.
    pressedPointer = undefined;
    let spacePressed = false;
    button.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      if (event.repeat) {
        event.preventDefault();
      } else if (event.key === " ") {
        spacePressed = event.isTrusted;
      }
    });
    button.addEventListener("keyup", (event) => {
      if (event.key !== " ") return;
      if (!spacePressed) event.preventDefault();
      spacePressed = false;
    });
    button.addEventListener("blur", () => {
      spacePressed = false;
    });
    button.addEventListener("click", (event) => {
      if (
        !event.isTrusted ||
        !isOffered(button) ||
        button.disabled ||
        button.hidden ||
        (pending &&
          (button !== exitAction ||
            (pending.onLoss !== finishDocument &&
              pending.onLoss !== finishFieldPlan &&
              pending.onLoss !== loseDraftPreview &&
              pending.onLoss !== loseSignature)))
      ) {
        return;
      }
      const pointerId = event.pointerId;
      const isPointerClick =
        pointerId === undefined ? event.detail > 0 : pointerId >= 0;
      if (
        isPointerClick &&
        (pressedPointer?.button !== button ||
          (pointerId !== undefined && pressedPointer.id !== pointerId))
      ) {
        return;
      }
      pressedPointer = undefined;
      command();
    });
    button.disabled = false;
  }

  function activate() {
    if (ready) {
      ready = false;
      const now = performance.now();
      flowDeadline = now + flowBudget;
      codeDeadline = now + codeBudget;
      if (!isLive()) {
        reset();
        return;
      }
      void sendCodeRequest(beginRequest("Requesting a verification code…"));
      return;
    }

    if (tab?.stage === "code-entry") {
      submitCode();
      return;
    }

    if (tab?.stage === "verified") {
      activateNotice();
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
      const button = event.target;
      pressedPointer =
        isOffered(button) &&
        !button.disabled &&
        !button.hidden &&
        event.button === 0
          ? { button, id: event.pointerId }
          : undefined;
    },
    true,
  );
  document.addEventListener(
    "pointercancel",
    (event) => {
      if (event.isTrusted && event.pointerId === pressedPointer?.id) {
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
  window.addEventListener("focus", () => {
    if (fieldEditor) fieldEditorLive();
    if (draft && draftDeadline() <= performance.now()) {
      retireDraftView(draft);
    }
  });
  document.addEventListener(
    "DOMContentLoaded",
    () => {
      action = document.querySelector("button");
      exitAction = document.querySelector("#exit-action");
      instructions = document.querySelector("#request-instructions");
      status = document.querySelector("#status");
      title = document.querySelector("#title");
      noticePanel = document.querySelector("#access-notice");
      documentPanel = document.querySelector("#document-view");
      fieldPanel = document.querySelector("#field-editor");
      draftPanel = document.querySelector("#draft-review");
      codeEntry = document.querySelector("#code-entry");
      codeInput = document.querySelector("#verification-code");
      codeInput.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing) return;
        event.preventDefault();
        if (event.isTrusted && !event.repeat) submitCode();
      });
      codeInput.addEventListener("input", () => {
        codeInput.removeAttribute("aria-invalid");
      });
      codeInput.addEventListener("paste", (event) => {
        if (!event.isTrusted || codeInput.disabled) return;
        // A single-line control would otherwise remove pasted line breaks.
        if (!/[\r\n]/.test(event.clipboardData?.getData("text/plain") ?? "")) {
          return;
        }
        event.preventDefault();
        codeInput.value = "";
        showInvalidCode();
      });
      const budget = remaining();
      if (!ready || !isVisible() || !isLanding() || budget <= 0) {
        reset();
        return;
      }
      timer = window.setTimeout(reset, budget);
      enableAction(action, activate);
    },
    { once: true },
  );
};
