// SPDX-License-Identifier: AGPL-3.0-or-later
/* global document */

// Runs inside the nonce-bearing guest script. Keep T222 display validation
// separate from T229 command custody and from rendering.
(hasFields, isProof, maxDocuments) => {
  const accessNotice = "Document access is logged.";
  const affirmation = "I agree to sign these documents electronically.";
  const confirmation = "You will confirm your signature separately.";
  const evidenceDisclosure =
    "We record your verified signing identity, the time and the address observed by the service, when available, as private signing evidence.";
  const evidenceAudience =
    "An authorized company administrator may receive private evidence through an audited export. Verified recipients may receive only the certificate evidence permitted for their assigned documents under the original share and current access.";
  const retentionRule =
    "The period starts when the evidence is captured or the certificate projection is completed. Applicable holds extend retention.";
  const sealedCustody =
    "Use a trusted browser and OpenCharter origin. The passphrase, decryption keys and decrypted documents stay in authorized browsers. Only you and the designated administrator's assembler browser can open your private field submissions. Signatures, initials and other completed fields intended to be visible appear on the completed documents and can be seen by authorized document recipients.";
  const common = ["purpose", "mode", "expiresAt", "accessNotice", "documents"];
  const signingFields = [...common, "consent", "privateEvidence"];
  const canonicalExpiry =
    /^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

  function expiryTime(value) {
    if (
      typeof value !== "string" ||
      value.length !== 27 ||
      !canonicalExpiry.test(value)
    ) {
      return;
    }

    // Apply the worker cutoff while preserving six digits on screen.
    const milliseconds = value.slice(0, -4) + "Z";
    const time = Date.parse(milliseconds);
    if (
      Number.isFinite(time) &&
      new Date(time).toISOString() === milliseconds
    ) {
      return time;
    }
  }

  function isSigningNotice(notice) {
    const { consent, privateEvidence } = notice;
    return (
      hasFields(consent, ["version", "affirmation", "confirmationNotice"]) &&
      consent.version === 1 &&
      consent.affirmation === affirmation &&
      consent.confirmationNotice === confirmation &&
      hasFields(privateEvidence, [
        "disclosure",
        "audience",
        "retentionDays",
        "retentionRule",
      ]) &&
      privateEvidence.disclosure === evidenceDisclosure &&
      privateEvidence.audience === evidenceAudience &&
      Number.isInteger(privateEvidence.retentionDays) &&
      privateEvidence.retentionDays > 0 &&
      privateEvidence.retentionDays <= 2_147_483_647 &&
      privateEvidence.retentionRule === retentionRule
    );
  }

  function hasNoticeProofs(proofs, documents, signing, tab) {
    if (
      !hasFields(proofs, ["documents", "consent"]) ||
      !Array.isArray(proofs.documents) ||
      proofs.documents.length !== documents.length
    ) {
      return false;
    }

    const source = [tab.proof, ...Object.values(tab.commands)];
    const used = new Set(source.map((proof) => proof.slice(4)));
    function fresh(value) {
      if (!isProof(value, "gc1") || used.has(value.slice(4))) return false;
      used.add(value.slice(4));
      return true;
    }

    return (
      proofs.documents.every(
        (grant, index) =>
          hasFields(grant, ["preview", "download"]) &&
          fresh(grant.preview) &&
          (documents[index].access === "preview-and-download"
            ? fresh(grant.download)
            : grant.download === null),
      ) && (signing ? fresh(proofs.consent) : proofs.consent === null)
    );
  }

  function check(reply, purpose, tab) {
    if (
      (purpose !== "sign" && purpose !== "view") ||
      !hasFields(reply, ["notice", "proofs"])
    ) {
      return;
    }
    const { notice, proofs } = reply;
    const signing = purpose === "sign";
    const sealed = notice?.mode === "sealed";
    const fields = signing
      ? sealed
        ? [...signingFields, "sealedCustody"]
        : signingFields
      : common;
    if (
      !hasFields(notice, fields) ||
      notice.purpose !== (signing ? "signing" : "secure-send") ||
      (notice.mode !== "standard" && !(signing && sealed)) ||
      notice.accessNotice !== accessNotice ||
      (signing && !isSigningNotice(notice)) ||
      (sealed && notice.sealedCustody !== sealedCustody) ||
      !Array.isArray(notice.documents) ||
      notice.documents.length < 1 ||
      notice.documents.length > maxDocuments ||
      !notice.documents.every(
        (document, index) =>
          hasFields(document, ["label", "access"]) &&
          document.label === "Document " + (index + 1) &&
          (document.access === "preview-only" ||
            document.access === "preview-and-download") &&
          (!sealed || document.access === "preview-and-download"),
      ) ||
      !hasNoticeProofs(proofs, notice.documents, signing, tab)
    ) {
      return;
    }
    return expiryTime(notice.expiresAt);
  }

  function element(tag, value) {
    const node = document.createElement(tag);
    node.textContent = value;
    return node;
  }

  function render(panel, notice) {
    const [date, time] = notice.expiresAt.slice(0, -1).split("T");
    const expiresAt = element("time", date + " " + time + " UTC");
    expiresAt.dateTime = notice.expiresAt;
    const signing = notice.purpose === "signing";
    const mode =
      notice.mode === "sealed" ? "Sealed signing" : "Standard signing";
    const grants = document.createElement("ul");
    const standardActions = [];
    for (const { label, access } of notice.documents) {
      const row = document.createElement("li");
      row.append(
        element("strong", label),
        " ",
        element(
          "span",
          access === "preview-only" ? "Preview only" : "Preview and download",
        ),
      );
      if (notice.mode === "standard") {
        const actions = document.createElement("div");
        actions.className = "document-actions";
        row.append(actions);
        standardActions.push({ label, actions });
      }
      grants.append(row);
    }

    panel.append(
      element("p", signing ? mode : "Secure send"),
      element("p", notice.accessNotice),
      element("h2", "Access expires"),
      expiresAt,
      element("h2", "Document permissions"),
      grants,
    );
    if (signing) {
      const { consent, privateEvidence } = notice;
      const version = element("p", "Notice version " + consent.version);
      version.id = "consent-version";
      const affirmation = element("blockquote", consent.affirmation);
      affirmation.id = "consent-affirmation";
      panel.append(
        element("h2", "Electronic consent"),
        version,
        affirmation,
        element("p", consent.confirmationNotice),
        element("h2", "Private signing evidence"),
        element("p", privateEvidence.disclosure),
        element("p", privateEvidence.audience),
        element(
          "p",
          "Private signing evidence is kept for " +
            privateEvidence.retentionDays +
            (privateEvidence.retentionDays === 1 ? " day." : " days."),
        ),
        element("p", privateEvidence.retentionRule),
      );
    }
    if (notice.mode === "sealed") {
      panel.append(
        element("h2", "Sealed document handling"),
        element("p", notice.sealedCustody),
      );
    }
    panel.hidden = false;
    return standardActions;
  }

  return { check, render };
};
