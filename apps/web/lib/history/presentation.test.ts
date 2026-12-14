import {
  replayCompanyRecordHistory,
  replayVaultHistory,
  type WorkspaceScope,
} from "@opencharter/core";
import { expect, it, vi } from "vitest";
import { replayObligationHistory } from "../compliance/history";
import { describeHistoryEvent, describeHistorySnapshot } from "./presentation";

vi.mock("server-only", () => ({}));

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const companyId = id(1);
const actorId = id(2);
const reviewerId = id(3);
const documentId = id(4);
const source = { document_id: documentId, document_version_id: id(5) };
const time = (n: number) =>
  `2028-02-29T23:59:59.${String(n).padStart(6, "0")}Z`;

function envelope(n: number, workspace_scope: WorkspaceScope, kind: string) {
  return {
    id: id(100 + n),
    company_id: companyId,
    workspace_scope,
    kind,
    created_at: time(n),
    created_by: actorId,
    privileged: false,
  };
}

function history(
  workspaceScope: WorkspaceScope,
  events: readonly unknown[],
  cutoff = time(90),
  includePrivileged = false,
  tenantId = companyId,
) {
  const input = { companyId: tenantId, cutoff };
  const vault = replayVaultHistory({
    ...input,
    workspaceScope,
    includePrivileged,
    events:
      workspaceScope === "record" || workspaceScope === "compliance"
        ? []
        : events,
  });
  const companyRecord =
    workspaceScope === "record"
      ? replayCompanyRecordHistory({ ...input, events })
      : null;
  const compliance =
    workspaceScope === "compliance"
      ? replayObligationHistory({ ...input, events })
      : null;
  return {
    ...input,
    workspaceScope,
    vault,
    companyRecord,
    compliance,
    timeline: [
      ...vault.timeline,
      ...(companyRecord?.timeline ?? []),
      ...(compliance?.timeline ?? []),
    ],
  };
}

function field(
  record: { fields: { label: string; value: unknown }[] } | null | undefined,
  label: string,
) {
  return record?.fields.find((entry) => entry.label === label)?.value;
}

function change(event: ReturnType<typeof describeHistoryEvent>, label: string) {
  return event.changes.find((entry) => entry.label === label);
}

function recordEvent(
  n: number,
  record_type: string,
  record_id: string,
  before: object | null,
  after: object,
  evidence: typeof source | null = null,
) {
  return {
    ...envelope(
      n,
      "record",
      `record.${record_type}.${before ? "updated" : "created"}`,
    ),
    payload: { record_type, record_id, before, after, source: evidence },
  };
}

it("describes every Record event family and uses names and appointments from the requested cutoff", () => {
  const personId = id(10);
  const organizationId = id(11);
  const person = { name: "Fictional Officer" };
  const org = { name: "Fictional Registry" };
  const profile = {
    jurisdiction: "US-DE",
    formation_date: "0001-01-01",
    registered_agent: { kind: "organization", id: organizationId },
    charter_document_version_id: source.document_version_id,
    bylaws_document_version_id: null,
  };
  const appointment = {
    person_id: personId,
    kind: "officer",
    title: "Secretary",
    starts_on: "2028-02-29",
    ends_on: null,
  };
  const events = [
    { ...recordEvent(1, "person", personId, null, person), created_by: null },
    recordEvent(2, "organization", organizationId, null, org),
    recordEvent(3, "company_profile", companyId, null, profile, source),
    recordEvent(4, "role_held", id(12), null, appointment),
    recordEvent(5, "person", personId, person, { name: "Renamed Officer" }),
    recordEvent(6, "organization", organizationId, org, {
      name: "Renamed Registry",
    }),
    recordEvent(7, "company_profile", companyId, profile, {
      ...profile,
      registered_agent: { kind: "person", id: personId },
    }),
    recordEvent(
      8,
      "role_held",
      id(12),
      appointment,
      { ...appointment, ends_on: "2028-03-01" },
      source,
    ),
    recordEvent(9, "role_held", id(13), null, {
      ...appointment,
      person_id: id(99),
      kind: "director",
      title: "Director",
    }),
    recordEvent(
      10,
      "role_held",
      id(12),
      { ...appointment, ends_on: "2028-03-01" },
      { ...appointment, ends_on: "2028-03-01" },
      source,
    ),
  ];
  const earlier = describeHistorySnapshot(
    history("record", events, time(4)),
  ).companyRecord;
  expect(field(earlier?.profile, "Registered agent")).toEqual({
    kind: "reference",
    target: "organization",
    id: organizationId,
    text: org.name,
  });
  expect(field(earlier?.profile, "Formation date")).toEqual({
    kind: "date",
    iso: "0001-01-01",
    text: "1 Jan 0001",
  });
  expect(field(earlier?.appointments[0], "Person")).toMatchObject({
    id: personId,
    text: person.name,
  });
  expect(field(earlier?.appointments[0], "End date")).toMatchObject({
    kind: "null",
  });
  expect(field(earlier?.profile, "Charter version")).toMatchObject({
    target: "document-version",
    id: source.document_version_id,
  });

  const later = history("record", events);
  const snapshot = describeHistorySnapshot(later).companyRecord;
  expect(field(snapshot?.profile, "Registered agent")).toMatchObject({
    target: "person",
    id: personId,
    text: "Renamed Officer",
  });
  expect(field(snapshot?.organizations[0], "Name")).toMatchObject({
    text: "Renamed Registry",
  });
  expect(field(snapshot?.people[0], "Name")).toMatchObject({
    text: "Renamed Officer",
  });
  expect(field(snapshot?.appointments[0], "End date")).toMatchObject({
    iso: "2028-03-01",
    text: "1 Mar 2028",
  });
  expect(field(snapshot?.appointments[1], "Person")).toMatchObject({
    id: id(99),
    text: id(99),
  });

  const displays = later.timeline.map(describeHistoryEvent);
  expect(displays.map(({ title }) => title)).toEqual([
    "Person added",
    "Organization added",
    "Company profile created",
    "Appointment recorded",
    "Person updated",
    "Organization updated",
    "Company profile updated",
    "Appointment updated",
    "Appointment recorded",
    "Appointment updated",
  ]);
  expect(displays[0]).toMatchObject({
    actorId: null,
    recordId: personId,
    eventId: id(101),
    source: null,
  });
  expect(change(displays[0], "Name")).toMatchObject({
    before: { kind: "absent" },
    after: { text: person.name },
  });
  expect(change(displays[2], "Bylaws version")).toMatchObject({
    before: { kind: "absent" },
    after: { kind: "null" },
  });
  expect(displays[4].changes).toEqual([
    {
      label: "Name",
      before: { kind: "text", text: person.name },
      after: { kind: "text", text: "Renamed Officer" },
    },
  ]);
  expect(change(displays[5], "Name")).toMatchObject({
    before: { text: org.name },
    after: { text: "Renamed Registry" },
  });
  expect(change(displays[6], "Registered agent")).toMatchObject({
    before: { id: organizationId },
    after: { id: personId },
  });
  expect(change(displays[7], "End date")).toMatchObject({
    before: { kind: "null" },
    after: { iso: "2028-03-01" },
  });
  expect(displays[9]).toMatchObject({
    changes: [],
    source: { documentId, versionId: source.document_version_id },
  });
});

it("keeps explicit null display values isolated between companies", () => {
  function replayProfile(tenantId: string, eventNumber: number) {
    const creation = recordEvent(
      eventNumber,
      "company_profile",
      tenantId,
      null,
      {
        jurisdiction: "US-DE",
        formation_date: "2028-02-29",
        registered_agent: null,
        charter_document_version_id: null,
        bylaws_document_version_id: null,
      },
    );
    return history(
      "record",
      [{ ...creation, company_id: tenantId }],
      time(90),
      false,
      tenantId,
    );
  }

  const first = describeHistoryEvent(replayProfile(companyId, 3).timeline[0]);
  const bylaws = change(first, "Bylaws version");
  if (!bylaws) throw new Error("Expected the bylaws change");
  bylaws.after.text = "First synthetic company only";

  const otherHistory = replayProfile(id(91), 4);
  const second = describeHistoryEvent(otherHistory.timeline[0]);
  const snapshot = describeHistorySnapshot(otherHistory);
  const expected = { kind: "null", text: "None" };
  expect(change(second, "Bylaws version")?.after).toEqual(expected);
  expect(field(snapshot.companyRecord?.profile, "Bylaws version")).toEqual(
    expected,
  );
});

function document(n: number, privileged = false, tenantId = companyId) {
  return {
    ...envelope(n, "legal", "vault.document.created"),
    company_id: tenantId,
    privileged,
    payload: {
      record_type: "document",
      record_id: documentId,
      before: null,
      source,
      after: {
        title: "Synthetic charter",
        folder: "ip",
        workspace_scope: "legal",
        privileged,
        latest_version: {
          company_id: tenantId,
          ...source,
          version_number: 1,
          media_type: "application/pdf",
          size_bytes: 0,
          created_at: time(n).replace("Z", "+00:00"),
          created_by: actorId,
        },
      },
    },
  };
}

function reviewEvent(n: number, proposal_index: number, action: string) {
  return {
    ...envelope(n, "legal", "vault.document.term_decided"),
    created_by: reviewerId,
    payload: {
      record_type: "document_term_decision",
      record_id: id(200 + n),
      source,
      before: { status: "pending" },
      after: { action, proposal_index },
    },
  };
}

it("keeps the catalog at cutoff and identifies same-title versions and human decisions exactly", () => {
  const creation = document(11);
  const before = { ...creation.payload.after, metadata_revision: 1, tags: [] };
  const after = { ...before, metadata_revision: 2, tags: ["synthetic"] };
  const metadata = {
    ...envelope(16, "legal", "vault.document.metadata_edited"),
    payload: { ...creation.payload, before, after },
  };
  const newSource = { ...source, document_version_id: id(6) };
  const append = {
    ...envelope(17, "legal", "vault.document.version_appended"),
    payload: {
      ...metadata.payload,
      before: after,
      source: newSource,
      after: {
        ...after,
        latest_version: {
          ...after.latest_version,
          ...newSource,
          version_number: 2,
          created_at: time(17),
        },
      },
    },
  };
  const extraction = {
    ...envelope(12, "legal", "vault.document.extraction_completed"),
    payload: {
      record_type: "document_extraction",
      record_id: source.document_version_id,
      source,
      before: { status: "running" },
      after: {
        status: "succeeded",
        text_status: "text",
        page_count: 2,
        proposal_count: 4,
        has_pdf: false,
      },
    },
  };
  const events = [
    creation,
    extraction,
    reviewEvent(13, 0, "confirm"),
    reviewEvent(14, 2, "correct"),
    reviewEvent(15, 3, "dismiss"),
    metadata,
    append,
  ];
  const early = describeHistorySnapshot(history("legal", events, time(12)))
    .documents[0];
  expect(field(early, "Tags")).toMatchObject({ kind: "empty" });
  expect(early.versions).toHaveLength(1);
  expect(early.versions[0]).toMatchObject({
    decisions: [],
    pendingProposalCount: 4,
    extraction: { decision: null, title: "Document extraction completed" },
  });

  const later = history("legal", events);
  const current = describeHistorySnapshot(later).documents[0];
  expect(field(current, "Title")).toMatchObject({ text: "Synthetic charter" });
  expect(field(current, "Folder")).toMatchObject({
    text: "Intellectual property",
  });
  expect(field(current, "Tags")).toMatchObject({ text: "synthetic" });
  expect(field(current, "Version ID")).toMatchObject({ id: id(6), documentId });
  expect(
    current.versions.map(({ id, pendingProposalCount }) => [
      id,
      pendingProposalCount,
    ]),
  ).toEqual([
    [id(5), 1],
    [id(6), null],
  ]);
  expect(current.versions[1]).toMatchObject({
    extraction: null,
    decisions: [],
  });
  expect(field(current.versions[0], "Uploaded at")).toMatchObject({
    iso: time(11),
    text: "29 Feb 2028, 23:59:59.000011 UTC",
  });
  expect(field(current.versions[0], "Size (bytes)")).toMatchObject({
    text: "0",
  });

  const [
    created,
    extracted,
    confirmed,
    corrected,
    dismissed,
    edited,
    appended,
  ] = later.timeline.map(describeHistoryEvent);
  expect(created.title).toBe("Document added");
  expect(change(created, "Tags")).toMatchObject({
    before: { kind: "absent" },
    after: { kind: "empty" },
  });
  expect(change(extracted, "Extraction status")).toMatchObject({
    before: { text: "Running" },
    after: { text: "Completed" },
  });
  expect(change(extracted, "Proposals published")).toMatchObject({
    before: { kind: "absent" },
    after: { text: "4" },
  });
  expect(change(confirmed, "Review status")).toMatchObject({
    before: { text: "Pending review" },
    after: { text: "Confirmed by reviewer" },
  });
  expect(change(dismissed, "Review status")).toMatchObject({
    after: { text: "Dismissed by reviewer" },
  });
  expect(corrected).toMatchObject({
    title: "Term review decision recorded",
    actorId: reviewerId,
    eventId: id(114),
    recordId: id(214),
    occurredAt: { iso: time(14) },
    source: { documentId, versionId: id(5) },
    decision: { action: "correct", proposalIndex: 2 },
  });
  expect(change(corrected, "Review status")).toMatchObject({
    after: { text: "Corrected by reviewer" },
  });
  expect(change(corrected, "Proposal number")).toMatchObject({
    after: { text: "3" },
  });
  expect(current.versions[0].decisions).toEqual([
    confirmed,
    corrected,
    dismissed,
  ]);
  expect(edited.title).toBe("Document details updated");
  expect(change(edited, "Tags")).toMatchObject({
    before: { kind: "empty" },
    after: { text: "synthetic" },
  });
  expect(appended.title).toBe("Document version added");
  expect(change(appended, "Version ID")).toMatchObject({
    before: { id: id(5) },
    after: { id: id(6) },
  });
  expect(change(appended, "Title")).toBeUndefined();
});

it("keeps absent and empty display values isolated between companies", () => {
  const firstHistory = history("legal", [document(11)]);
  const first = describeHistoryEvent(firstHistory.timeline[0]);
  const tags = change(first, "Tags");
  if (!tags) throw new Error("Expected the tags change");
  tags.before.text = "First synthetic company only";
  tags.after.text = "First synthetic company only";

  const tenantId = id(91);
  const otherHistory = history(
    "legal",
    [document(12, false, tenantId)],
    time(90),
    false,
    tenantId,
  );
  const second = describeHistoryEvent(otherHistory.timeline[0]);
  const snapshot = describeHistorySnapshot(otherHistory);
  const empty = { kind: "empty", text: "No tags" };
  expect(change(second, "Tags")).toMatchObject({
    before: { kind: "absent", text: "Not recorded" },
    after: empty,
  });
  expect(field(snapshot.documents[0], "Tags")).toEqual(empty);
});

it("preserves empty selections and only labels privileged records present in the authorized result", () => {
  const selection = [document(11, true)];
  const hidden = history("legal", selection);
  expect(hidden.timeline).toEqual([]);
  expect(describeHistorySnapshot(hidden)).toMatchObject({
    companyRecord: null,
    documents: [],
    obligations: null,
  });
  expect(describeHistorySnapshot(history("record", [])).companyRecord).toEqual({
    profile: null,
    people: [],
    organizations: [],
    appointments: [],
  });
  expect(
    describeHistorySnapshot(history("compliance", [])).obligations,
  ).toEqual([]);

  const visible = history("legal", selection, time(11), true);
  const [record] = describeHistorySnapshot(visible).documents;
  expect(record.privileged).toBe(true);
  expect(field(record, "Access")).toMatchObject({ text: "Privileged" });
  expect(record.versions[0]).toMatchObject({
    extraction: null,
    decisions: [],
    pendingProposalCount: null,
  });
  expect(describeHistoryEvent(visible.timeline[0])).toMatchObject({
    privileged: true,
    accessLabel: "Privileged",
  });
});

it("describes manual obligation updates and keeps closing evidence tied to its recorded version", () => {
  const citation = "Fictional handbook, https://example.invalid/filings";
  const open = {
    title: "Fictional filing",
    kind: "deadline",
    cadence: null,
    due_on: "2028-03-01",
    owner_id: actorId,
    rule_reference: "Example rule",
    source_citation: citation,
    last_reviewed_on: "2028-02-29",
    source_type: "manual",
    revision: 1,
    status: "open",
    evidence_document_id: null,
    evidence_document_version_id: null,
    completed_at: null,
    completed_by: null,
  };
  const updated = {
    ...open,
    kind: "recurring",
    cadence: "quarterly",
    owner_id: reviewerId,
    revision: 2,
  };
  const closed = {
    ...updated,
    status: "completed",
    revision: 3,
    evidence_document_id: documentId,
    evidence_document_version_id: source.document_version_id,
    completed_at: time(23),
    completed_by: actorId,
  };
  const events = [
    {
      ...envelope(21, "compliance", "compliance.obligation.created"),
      payload: {
        record_type: "obligation",
        record_id: id(30),
        before: null,
        after: open,
        source: null,
      },
    },
    {
      ...envelope(22, "compliance", "compliance.obligation.updated"),
      payload: {
        record_type: "obligation",
        record_id: id(30),
        before: open,
        after: updated,
        source: null,
      },
    },
    {
      ...envelope(23, "compliance", "compliance.obligation.completed"),
      payload: {
        record_type: "obligation",
        record_id: id(30),
        before: updated,
        after: closed,
        source,
      },
    },
  ];
  const early = describeHistorySnapshot(history("compliance", events, time(21)))
    .obligations?.[0];
  expect(field(early, "Status")).toMatchObject({ text: "Open" });
  expect(field(early, "Evidence version")).toMatchObject({ kind: "null" });
  const later = history("compliance", events);
  const obligation = describeHistorySnapshot(later).obligations?.[0];
  expect(field(obligation, "Source citation")).toEqual({
    kind: "text",
    text: citation,
  });
  expect(field(obligation, "Evidence version")).toMatchObject({
    id: id(5),
    documentId,
  });
  const [created, edited, completed] = later.timeline.map(describeHistoryEvent);
  expect([created.title, edited.title, completed.title]).toEqual([
    "Manual obligation added",
    "Manual obligation updated",
    "Manual obligation completed",
  ]);
  expect(change(created, "Source citation")?.after).toEqual({
    kind: "text",
    text: citation,
  });
  expect(change(edited, "Cadence")).toMatchObject({
    before: { kind: "null" },
    after: { text: "Quarterly" },
  });
  expect(change(completed, "Status")).toMatchObject({
    before: { text: "Open" },
    after: { text: "Completed" },
  });
  expect(change(completed, "Completed at")).toMatchObject({
    before: { kind: "null" },
    after: { iso: time(23) },
  });
  expect(change(completed, "Completed by")).toMatchObject({
    after: { id: actorId },
  });
  expect(completed.source).toEqual({ documentId, versionId: id(5) });
});

it("projects allowlisted metadata and preserves untrusted display text as plain data", () => {
  const creation = document(11);
  creation.payload.after.title = "<b>Synthetic charter</b>";
  const input = history("legal", [creation]);
  const [replayed] = input.vault.documents;
  const extras = {
    body: "fictional body",
    reviewed_value: "fictional value",
    diagnostics: "fictional error",
    href: "https://example.invalid",
  };
  const state = {
    ...replayed.state,
    ...extras,
    latest_version: { ...replayed.state.latest_version, ...extras },
  };
  const expanded = {
    ...input,
    vault: {
      ...input.vault,
      documents: [
        {
          ...replayed,
          state,
          versions: [
            {
              ...replayed.versions[0],
              receipt: { ...replayed.versions[0].receipt, ...extras },
            },
          ],
        },
      ],
    },
  };
  const [documentDisplay] = describeHistorySnapshot(expanded).documents;
  expect(field(documentDisplay, "Title")).toEqual({
    kind: "text",
    text: "<b>Synthetic charter</b>",
  });
  expect(describeHistorySnapshot(expanded)).toEqual(
    describeHistorySnapshot(input),
  );
  const [event] = input.vault.timeline;
  if (event.kind !== "vault.document.created")
    throw new Error("Expected a document creation fixture");
  const expandedEvent = {
    ...event,
    ...extras,
    payload: {
      ...event.payload,
      ...extras,
      after: state,
      source: { ...event.payload.source, ...extras },
    },
  };
  expect(describeHistoryEvent(expandedEvent)).toEqual(
    describeHistoryEvent(event),
  );
});
