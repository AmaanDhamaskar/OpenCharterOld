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

function decision(
  id: number,
  index: number,
  action: string,
  time = tick(3),
  source = receipt,
) {
  return event(id, "vault.document.term_decided", time, reviewer, {
    record_type: "document_term_decision",
    record_id: uuid(300 + id),
    source: {
      document_id: source.document_id,
      document_version_id: source.document_version_id,
    },
    before: { status: "pending" },
    after: { action, proposal_index: index },
  });
}

const creation = catalogEvent(1, "created", first, uploader, null, legacy);
const currentCreation = catalogEvent(
  1,
  "created",
  first,
  uploader,
  null,
  revisionOne,
);
const legacyNext = { ...legacy, latest_version: nextReceipt };
const revisionOneNext = { ...revisionOne, latest_version: nextReceipt };
const legacyAppend = catalogEvent(
  7,
  "version_appended",
  nextReceipt.created_at,
  secondUploader,
  legacy,
  legacyNext,
);
const currentAppend = catalogEvent(
  7,
  "version_appended",
  nextReceipt.created_at,
  secondUploader,
  revisionOne,
  revisionOneNext,
);
const publication = extraction(5, tick(3));
const confirmation = decision(2, 0, "confirm");
const correction = decision(3, 1, "correct");
const dismissal = decision(4, 2, "dismiss");
const edit = catalogEvent(
  6,
  "metadata_edited",
  tick(5),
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
    const latePublication = extraction(8, tick(7));
    const result = replay([latePublication, legacyAppend, creation]);
    expect(result.documents[0]).toEqual({
      id: documentId,
      state: revisionOneNext,
      versions: [
        { receipt, extraction: latePublication, decisions: [] },
        { receipt: nextReceipt, extraction: null, decisions: [] },
      ],
    });
    expect(
      replay([latePublication, legacyAppend, creation], tick(6)).documents[0]
        ?.versions[0]?.extraction,
    ).toBeNull();
  });

  it("uses the later receipt instant on the first T24 append of a legacy document", () => {
    const events = [currentAppend, creation];
    expect(replay(events, tick(4)).documents[0]?.state).toEqual(revisionOne);
    const result = replay(events, nextReceipt.created_at);
    expect(result.timeline[1]).toEqual(currentAppend);
    expect(result.documents[0]?.state).toEqual(revisionOneNext);
  });

  it("rejects a shifted first T24 append even after the inclusive cutoff", () => {
    const shiftedAppend = { ...currentAppend, created_at: tick(7) };
    expect(() => replay([creation, shiftedAppend], tick(6))).toThrow(invalid);
    expect(() => replay([creation, shiftedAppend])).toThrow(invalid);
  });

  it("uses the tick after a later edit and sorts equal times across documents by event UUID", () => {
    const laterEdit = { ...edit, created_at: tick(7) };
    const laterAppend = {
      ...append,
      created_at: "2026-12-13T12:00:00.000008+00:00",
    };
    const otherCreation = catalogEvent(2, "created", tick(8), uploader, null, {
      ...revisionOne,
      latest_version: {
        ...receipt,
        document_id: uuid(501),
        document_version_id: uuid(502),
        created_at: tick(8),
      },
    });
    const events = [laterAppend, otherCreation, laterEdit, creation];

    expect(replay(events, tick(7)).documents[0]?.state).toEqual(revisionTwo);
    const result = replay(events, tick(8));
    expect(result.timeline.slice(-2)).toEqual([otherCreation, laterAppend]);
    expect(result.documents[0]?.state).toEqual(revisionTwoNext);
    expect(() =>
      replay([creation, laterEdit, { ...laterAppend, created_at: tick(9) }]),
    ).toThrow(invalid);
  });

  it.each([
    ["second", "2026-12-13T12:00:00.999999+00:00", "2026-12-13T12:00:01Z"],
    ["day", "2026-12-31T23:59:59.999999Z", "2027-01-01T00:00:00+00:00"],
  ])(
    "advances the preceding edit by one microsecond into the next %s",
    (_unit, editTime, appendTime) => {
      const laterEdit = { ...edit, created_at: editTime };
      const laterAppend = { ...append, created_at: appendTime };
      const events = [creation, laterEdit, laterAppend];

      expect(replay(events, editTime).documents[0]?.state).toEqual(revisionTwo);
      const result = replay(events, appendTime);
      expect(result.timeline.at(-1)).toEqual(laterAppend);
      expect(result.documents[0]?.state).toEqual(revisionTwoNext);
    },
  );

  it("keeps a decision on its locked source version when a later append has an earlier recorded time", () => {
    const historicalDecision = decision(10, 0, "confirm", tick(7));
    const events = [creation, publication, edit, historicalDecision, append];

    expect(
      replay(events, tick(6)).documents[0]?.versions[0]?.decisions,
    ).toEqual([]);
    const history = replay(events, tick(7));
    expect(history.timeline.slice(-2)).toEqual([append, historicalDecision]);
    expect(history.documents[0]?.versions).toEqual([
      { receipt, extraction: publication, decisions: [historicalDecision] },
      { receipt: nextReceipt, extraction: null, decisions: [] },
    ]);
  });

  it("links evidence by exact source when clock corrections put it before its prerequisites", () => {
    const skewedPublication = extraction(8, tick(4), nextReceipt);
    const skewedDecision = decision(10, 0, "confirm", tick(2), nextReceipt);
    const events = [creation, edit, append, skewedPublication, skewedDecision];
    const result = replay(events, tick(6));

    expect(result.timeline.slice(1)).toEqual([
      skewedDecision,
      skewedPublication,
      edit,
      append,
    ]);
    expect(result.documents[0]?.versions[1]).toEqual({
      receipt: nextReceipt,
      extraction: skewedPublication,
      decisions: [skewedDecision],
    });
    expect(replay([...events, finalEdit], tick(6))).toEqual(result);
  });

  it("rejects a visible publication when the source catalog event falls after the cutoff", () => {
    const skewedPublication = extraction(8, tick(4), nextReceipt);
    const throughCutoff = [creation, edit, skewedPublication];

    expect(() => replay(throughCutoff, tick(5))).toThrow(invalid);
    expect(() => replay([...throughCutoff, append], tick(5))).toThrow(invalid);
  });

  it("rejects a visible decision when its publication falls after the cutoff", () => {
    const skewedDecision = decision(10, 0, "confirm", tick(2));
    const throughCutoff = [creation, skewedDecision];

    expect(() => replay(throughCutoff, tick(2))).toThrow(invalid);
    expect(() => replay([...throughCutoff, publication], tick(2))).toThrow(
      invalid,
    );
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
    const privilegedHistory = replayVaultHistory({
      ...input,
      includePrivileged: true,
    });
    expect(privilegedHistory.documents.map(({ id }) => id)).toEqual([
      uuid(501),
      uuid(503),
    ]);
    expect(privilegedHistory.timeline.map(({ id }) => id)).toEqual([
      confidential.id,
      shared.id,
    ]);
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
      "legacy append with a later catalog time than its receipt",
      [creation, { ...legacyAppend, created_at: tick(6) }],
    ],
    [
      "metadata edit at the same instant as creation",
      [currentCreation, { ...edit, created_at: tick(0) }],
    ],
    [
      "current append at the same instant as the preceding edit",
      [creation, edit, { ...append, created_at: tick(5) }],
    ],
    [
      "decision source document mismatch",
      [
        creation,
        publication,
        decision(10, 0, "confirm", tick(1), {
          ...receipt,
          document_id: uuid(500),
        }),
      ],
    ],
    [
      "decision without eligible proposals",
      [creation, extraction(8, tick(3), receipt, true), confirmation],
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
    ["legacy before and current after", legacy, revisionOneNext],
    ["current before and legacy after", revisionOne, legacyNext],
  ])("rejects an append with %s", (_case, before, after) => {
    const mixedAppend = catalogEvent(
      7,
      "version_appended",
      nextReceipt.created_at,
      secondUploader,
      before,
      after,
    );
    expect(() => replay([creation, mixedAppend])).toThrow(invalid);
  });

  it("rejects a fully legacy append after a T24 creation", () => {
    expect(() => replay([currentCreation, legacyAppend])).toThrow(invalid);
  });

  it("rejects a return to legacy after a valid T24 append of a legacy document", () => {
    const thirdReceipt = {
      ...nextReceipt,
      document_version_id: uuid(203),
      version_number: 3,
      created_at: tick(6),
    };
    const legacyAgain = catalogEvent(
      10,
      "version_appended",
      thirdReceipt.created_at,
      secondUploader,
      legacyNext,
      { ...legacyNext, latest_version: thirdReceipt },
    );
    expect(() => replay([creation, currentAppend, legacyAgain])).toThrow(
      invalid,
    );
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
