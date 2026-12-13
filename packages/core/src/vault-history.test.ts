import { describe, expect, it } from "vitest";
import { replayVaultHistory, vaultHistoryEventKinds } from "./index.ts";

const uuid = (value: number) =>
  `abcdef01-1234-4321-8abc-${value.toString(16).padStart(12, "0")}`;
const companyId = uuid(100);
const documentId = uuid(101);
const uploader = uuid(102);
const reviewer = uuid(103);
const secondUploader = uuid(104);
const tick = (microseconds: number) =>
  `2026-12-13T12:00:00.${String(microseconds).padStart(6, "0")}Z`;
const first = "2026-12-13T12:00:00+00:00";
const receipt = {
  company_id: companyId,
  document_id: documentId,
  document_version_id: uuid(201),
  version_number: 1,
  media_type: "application/pdf",
  size_bytes: 1024,
  created_at: first,
  created_by: uploader,
};
const legacy = {
  title: "Fictional formation documents",
  folder: "formation",
  workspace_scope: "record",
  privileged: false,
  latest_version: receipt,
};
const nextReceipt = {
  ...receipt,
  document_version_id: uuid(202),
  version_number: 2,
  media_type:
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  created_at: tick(5),
  created_by: secondUploader,
};
const revisionOne = { ...legacy, metadata_revision: 1, tags: [] };
const revisionTwo = {
  ...revisionOne,
  title: "Fictional signed formation documents",
  tags: ["approved", "fictional minutes"],
  metadata_revision: 2,
};
const revisionTwoNext = { ...revisionTwo, latest_version: nextReceipt };
const revisionThree = {
  ...revisionTwoNext,
  folder: "governance",
  tags: ["archived"],
  metadata_revision: 3,
};

function event<Payload>(
  id: number,
  kind: (typeof vaultHistoryEventKinds)[number],
  created_at: string,
  created_by: string,
  payload: Payload,
) {
  return {
    id: uuid(id),
    company_id: companyId,
    workspace_scope: "record",
    privileged: false,
    kind,
    created_at,
    created_by,
    payload,
  };
}

function catalogEvent(
  id: number,
  kind: "created" | "metadata_edited" | "version_appended",
  time: string,
  actor: string,
  before: typeof legacy | null,
  after: typeof legacy,
) {
  return event(id, `vault.document.${kind}`, time, actor, {
    record_type: "document",
    record_id: after.latest_version.document_id,
    source: {
      document_id: after.latest_version.document_id,
      document_version_id: after.latest_version.document_version_id,
    },
    before,
    after,
  });
}

function extraction(
  id: number,
  time: string,
  source = receipt,
  scanned = false,
) {
  return event(
    id,
    "vault.document.extraction_completed",
    time,
    source.created_by,
    {
      record_type: "document_extraction",
      record_id: source.document_version_id,
      source: {
        document_id: source.document_id,
        document_version_id: source.document_version_id,
      },
      before: { status: "running" },
      after: {
        status: "succeeded",
        text_status: scanned ? "scanned" : "text",
        page_count: 4,
        proposal_count: scanned ? 0 : 4,
        has_pdf: source.media_type !== "application/pdf",
      },
    },
  );
}

function decision(id: number, index: number, action: string, time = tick(3)) {
  return event(id, "vault.document.term_decided", time, reviewer, {
    record_type: "document_term_decision",
    record_id: uuid(300 + id),
    source: {
      document_id: documentId,
      document_version_id: receipt.document_version_id,
    },
    before: { status: "pending" },
    after: { action, proposal_index: index },
  });
}

const creation = catalogEvent(1, "created", first, uploader, null, legacy);
const publication = extraction(5, tick(3));
const confirmation = decision(2, 0, "confirm");
const correction = decision(3, 1, "correct");
const dismissal = decision(4, 2, "dismiss");
const edit = catalogEvent(
  6,
  "metadata_edited",
  tick(4),
  reviewer,
  revisionOne,
  revisionTwo,
);
const append = catalogEvent(
  7,
  "version_appended",
  tick(6),
  secondUploader,
  revisionTwo,
  revisionTwoNext,
);
const nextPublication = extraction(8, tick(7), nextReceipt, true);
const finalEdit = catalogEvent(
  9,
  "metadata_edited",
  tick(8),
  reviewer,
  revisionTwoNext,
  revisionThree,
);
const ordered = [
  creation,
  confirmation,
  correction,
  dismissal,
  publication,
  edit,
  append,
  nextPublication,
  finalEdit,
];
const replay = (events: readonly unknown[], cutoff = tick(8)) =>
  replayVaultHistory({ companyId, workspaceScope: "record", cutoff, events });

const privateDocument = {
  ...legacy,
  title: "Fictional privileged minutes",
  workspace_scope: "legal",
  privileged: true,
  latest_version: {
    ...receipt,
    document_id: uuid(501),
    document_version_id: uuid(502),
  },
};
const legal = (privileged: boolean, snapshot = privateDocument) => ({
  ...catalogEvent(privileged ? 400 : 401, "created", first, uploader, null, {
    ...snapshot,
    privileged,
  }),
  workspace_scope: "legal",
  privileged,
});

const invalid = "Invalid vault history";

describe("vault history", () => {
  it("replays the version and revision chain and retains immutable source and actor references", () => {
    const events = [...ordered].reverse();
    const untouched = structuredClone(events);
    const result = replay(events);
    expect(result).toEqual({
      companyId,
      workspaceScope: "record",
      cutoff: tick(8),
      timeline: [
        { ...creation, payload: { ...creation.payload, after: revisionOne } },
        ...ordered.slice(1),
      ],
      documents: [
        {
          id: documentId,
          state: revisionThree,
          versions: [
            {
              receipt,
              extraction: publication,
              decisions: [confirmation, correction, dismissal],
            },
            {
              receipt: nextReceipt,
              extraction: nextPublication,
              decisions: [],
            },
          ],
        },
      ],
    });
    expect(events).toEqual(untouched);
    expect(replay(ordered)).toEqual(result);
    expect(new Set(vaultHistoryEventKinds)).toEqual(
      new Set(ordered.map(({ kind }) => kind)),
    );
  });

  it("uses an inclusive UTC cutoff and returns the tags and head of each revision", () => {
    expect(replay(ordered, "2026-12-13T11:59:59.999999Z").documents).toEqual(
      [],
    );
    expect(replay(ordered, tick(0)).documents[0]).toMatchObject({
      state: revisionOne,
      versions: [{ receipt, extraction: null, decisions: [] }],
    });
    expect(replay(ordered, tick(2)).timeline.map(({ id }) => id)).toEqual([
      creation.id,
    ]);
    const tied = replay(ordered, "2026-12-13T12:00:00.000003+00:00");
    expect(tied.timeline.map(({ id }) => id)).toEqual(
      ordered.slice(0, 5).map(({ id }) => id),
    );
    expect(replay(ordered, tick(5)).documents[0]).toMatchObject({
      state: revisionTwo,
      versions: [{ receipt }],
    });
    expect(replay(ordered, tick(6)).documents[0]).toMatchObject({
      state: revisionTwoNext,
      versions: [
        { receipt },
        { receipt: nextReceipt, extraction: null, decisions: [] },
      ],
    });
  });

  it("keeps legacy append defaults and allows publication after its version is superseded", () => {
    const oldAppend = catalogEvent(
      7,
      "version_appended",
      nextReceipt.created_at,
      secondUploader,
      legacy,
      { ...legacy, latest_version: nextReceipt },
    );
    const latePublication = extraction(8, tick(7));
    const result = replay([latePublication, oldAppend, creation]);
    expect(result.documents[0]).toEqual({
      id: documentId,
      state: { ...revisionOne, latest_version: nextReceipt },
      versions: [
        { receipt, extraction: latePublication, decisions: [] },
        { receipt: nextReceipt, extraction: null, decisions: [] },
      ],
    });
    expect(
      replay([latePublication, oldAppend, creation], tick(6)).documents[0]
        ?.versions[0]?.extraction,
    ).toBeNull();
  });

  it("preserves stored identities when comparing equivalent UUIDs and instants", () => {
    const sameReceipt = {
      ...receipt,
      company_id: receipt.company_id.toUpperCase(),
      document_id: receipt.document_id.toUpperCase(),
      document_version_id: receipt.document_version_id.toUpperCase(),
      created_at: tick(0),
    };
    const before = { ...revisionOne, latest_version: sameReceipt };
    const change = catalogEvent(
      6,
      "metadata_edited",
      tick(4),
      reviewer,
      before,
      revisionTwo,
    );
    const result = replay([change, creation]);
    expect(result.timeline[1]?.payload.before).toEqual(before);
    expect(result.documents[0]?.versions[0]?.receipt).toEqual(receipt);
  });

  it("excludes privileged Legal documents by default and returns them on explicit Legal opt-in", () => {
    const confidential = legal(true);
    const shared = legal(false, {
      ...privateDocument,
      title: "Fictional shared minutes",
      latest_version: {
        ...receipt,
        document_id: uuid(503),
        document_version_id: uuid(504),
      },
    });
    const input = {
      companyId,
      workspaceScope: "legal" as const,
      cutoff: tick(0),
      events: [shared, confidential],
    };
    expect(replayVaultHistory(input).timeline.map(({ id }) => id)).toEqual([
      shared.id,
    ]);
    expect(replayVaultHistory(input).documents.map(({ id }) => id)).toEqual([
      uuid(503),
    ]);
    expect(
      replayVaultHistory({ ...input, includePrivileged: true }).documents.map(
        ({ id }) => id,
      ),
    ).toEqual([uuid(501), uuid(503)]);
    expect(() =>
      replayVaultHistory({
        ...input,
        workspaceScope: "record",
        includePrivileged: true,
      }),
    ).toThrow(invalid);
    expect(() => replay([{ ...creation, privileged: true }])).toThrow(invalid);
  });

  it("disallows privileged extraction even on an opted-in Legal history", () => {
    const confidential = legal(true);
    const evidence = {
      ...extraction(8, tick(1), privateDocument.latest_version),
      workspace_scope: "legal",
    };
    expect(() =>
      replayVaultHistory({
        companyId,
        workspaceScope: "legal",
        cutoff: tick(8),
        includePrivileged: true,
        events: [confidential, evidence],
      }),
    ).toThrow(invalid);
  });

  it.each([
    ["missing creation", [edit]],
    ["missing metadata edit", [creation, append]],
    ["missing evidence version", [creation, nextPublication]],
    ["missing publication", [creation, confirmation]],
    [
      "deciding a superseded version",
      [
        creation,
        edit,
        append,
        publication,
        decision(10, 0, "confirm", tick(7)),
      ],
    ],
    [
      "deciding before publication",
      [creation, publication, decision(10, 0, "confirm", tick(1))],
    ],
    [
      "duplicate event id",
      [creation, { ...publication, id: creation.id.toUpperCase() }],
    ],
    [
      "duplicate extraction",
      [creation, publication, { ...publication, id: uuid(10) }],
    ],
    [
      "duplicate proposal decision",
      [creation, publication, confirmation, decision(11, 0, "correct")],
    ],
    [
      "duplicate decision UUID",
      [
        creation,
        publication,
        confirmation,
        {
          ...correction,
          payload: {
            ...correction.payload,
            record_id: confirmation.payload.record_id,
          },
        },
      ],
    ],
    [
      "nonexistent proposal index",
      [creation, publication, decision(10, 4, "confirm")],
    ],
    [
      "source document mismatch",
      [
        creation,
        {
          ...publication,
          payload: {
            ...publication.payload,
            source: { ...publication.payload.source, document_id: uuid(500) },
          },
        },
      ],
    ],
    [
      "extraction uploader mismatch",
      [creation, { ...publication, created_by: reviewer }],
    ],
    [
      "extraction identity mismatch",
      [
        creation,
        {
          ...publication,
          payload: { ...publication.payload, record_id: uuid(504) },
        },
      ],
    ],
    [
      "invalid derivative",
      [
        creation,
        {
          ...publication,
          payload: {
            ...publication.payload,
            after: { ...publication.payload.after, has_pdf: true },
          },
        },
      ],
    ],
    [
      "scanned suggestions",
      [
        creation,
        {
          ...publication,
          payload: {
            ...publication.payload,
            after: { ...publication.payload.after, text_status: "scanned" },
          },
        },
      ],
    ],
    ["wrong tenant", [{ ...creation, company_id: uuid(501) }]],
    ["wrong workspace", [{ ...creation, workspace_scope: "compliance" }]],
    ["wrong event type", [{ ...creation, kind: "record.person.created" }]],
    [
      "wrong record type",
      [
        {
          ...creation,
          payload: { ...creation.payload, record_type: "document_extraction" },
        },
      ],
    ],
    ["version actor mismatch", [{ ...creation, created_by: reviewer }]],
    [
      "forbidden receipt field",
      [
        {
          ...creation,
          payload: {
            ...creation.payload,
            after: {
              ...legacy,
              latest_version: {
                ...receipt,
                content_sha256: "synthetic digest",
              },
            },
          },
        },
      ],
    ],
    [
      "forbidden decision field",
      [
        creation,
        publication,
        {
          ...confirmation,
          payload: {
            ...confirmation.payload,
            after: {
              ...confirmation.payload.after,
              reviewed_value: "fictional value",
            },
          },
        },
      ],
    ],
  ])("rejects %s before and after the cutoff", (_case, events) => {
    expect(() => replay(events)).toThrow(invalid);
    expect(() => replay(events, "2026-12-13T11:59:59Z")).toThrow(invalid);
  });

  it.each([
    ["catalog revision gap", { ...revisionTwo, metadata_revision: 3 }],
    ["unsorted tags", { ...revisionTwo, tags: ["fictional", "approved"] }],
    ["repeated tags", { ...revisionTwo, tags: ["approved", "approved"] }],
    [
      "changed head in an edit",
      { ...revisionTwo, latest_version: nextReceipt },
    ],
    ["empty edit", { ...revisionOne, metadata_revision: 2 }],
  ])("rejects %s", (_case, after) => {
    const changed = catalogEvent(
      6,
      "metadata_edited",
      tick(6),
      reviewer,
      revisionOne,
      after,
    );
    expect(() => replay([creation, changed])).toThrow(invalid);
  });

  it("rejects an append that skips a version number", () => {
    const after = {
      ...revisionTwoNext,
      latest_version: { ...nextReceipt, version_number: 3 },
    };
    const skipped = catalogEvent(
      7,
      "version_appended",
      tick(6),
      secondUploader,
      revisionTwo,
      after,
    );
    expect(() => replay([creation, edit, skipped])).toThrow(invalid);
  });

  it.each([
    "2026-12-13",
    "2026-12-13T12:00Z",
    "2026-12-13T12:00:00-01:00",
    "2026-12-13T12:00:00.0000001Z",
  ])("rejects invalid cutoff %s", (cutoff) => {
    expect(() => replay([], cutoff)).toThrow(invalid);
  });
});
