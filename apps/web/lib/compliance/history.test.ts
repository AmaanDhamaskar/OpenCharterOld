import { expect, it, vi } from "vitest";
import { replayObligationHistory } from "./history";

vi.mock("server-only", () => ({}));

const id = (suffix: string) =>
  `10000000-0000-4000-8000-${suffix.padStart(12, "0")}`;
const companyId = id("a");
const obligationId = id("b");
const nextOccurrenceId = id("c");
const creatorId = id("d");
const ownerId = id("e");
const closingActorId = id("f");
const createdAt = "2028-02-29T23:59:59.999999+00:00";
const editedAt = "2028-03-01T00:00:00+00:00";
const closedAt = "2028-03-01T00:00:00.000001+00:00";

// Payload states use the fields written by obligation_state, without receipt metadata.
const open = {
  title: "Review fictional records",
  kind: "recurring",
  cadence: "quarterly",
  due_on: "2028-02-29",
  owner_id: creatorId,
  status: "open",
  source_type: "manual",
  rule_reference: "Example rule 3",
  source_citation: "Fictional handbook, page 6",
  last_reviewed_on: "0001-01-01",
  evidence_document_id: null,
  evidence_document_version_id: null,
  completed_at: null,
  completed_by: null,
  revision: 1,
};
const edited = {
  ...open,
  due_on: "2028-03-01",
  owner_id: ownerId,
  last_reviewed_on: "2028-02-29",
  revision: 2,
};
const source = { document_id: id("10"), document_version_id: id("11") };
const closed = {
  ...edited,
  status: "completed",
  evidence_document_id: source.document_id,
  evidence_document_version_id: source.document_version_id,
  completed_at: closedAt,
  completed_by: closingActorId,
  revision: 3,
};

const creation = {
  id: id("1"),
  company_id: companyId,
  kind: "compliance.obligation.created",
  workspace_scope: "compliance",
  privileged: false,
  created_at: createdAt,
  created_by: creatorId,
  payload: {
    record_type: "obligation",
    record_id: obligationId,
    before: null,
    after: open,
    source: null,
  },
};
const update = {
  ...creation,
  id: id("3"),
  kind: "compliance.obligation.updated",
  created_at: editedAt,
  payload: { ...creation.payload, before: open, after: edited },
};
const completion = {
  ...update,
  id: id("4"),
  kind: "compliance.obligation.completed",
  created_at: closedAt,
  created_by: closingActorId,
  payload: { ...update.payload, before: edited, after: closed, source },
};
const nextOccurrence = {
  ...creation,
  id: id("2"),
  created_at: editedAt,
  created_by: ownerId,
  payload: {
    ...creation.payload,
    record_id: nextOccurrenceId,
    after: { ...edited, due_on: "2028-06-01", revision: 1 },
  },
};
const lifecycle = [creation, update, completion];
const afterClose = "2028-03-01T00:00:00.000002Z";

function withPayload(
  event: typeof creation | typeof update | typeof completion,
  fields: Record<string, unknown>,
) {
  return { ...event, payload: { ...event.payload, ...fields } };
}

it("replays interleaved recurring occurrences with an inclusive microsecond cutoff", () => {
  const events = Object.freeze([completion, update, nextOccurrence, creation]);
  const original = structuredClone(events);
  expect(
    replayObligationHistory({
      companyId,
      cutoff: "2028-02-29T23:59:59.999998Z",
      events,
    }),
  ).toEqual({
    companyId,
    cutoff: "2028-02-29T23:59:59.999998Z",
    timeline: [],
    obligations: [],
  });

  const leapDay = replayObligationHistory({
    companyId,
    cutoff: createdAt,
    events,
  });
  expect(leapDay.obligations).toEqual([{ id: obligationId, state: open }]);
  expect(leapDay.timeline).toEqual([
    { ...creation, created_at: "2028-02-29T23:59:59.999999Z" },
  ]);

  const midnight = replayObligationHistory({
    companyId,
    cutoff: editedAt,
    events,
  });
  expect(midnight.timeline.map((event) => event.id)).toEqual([
    creation.id,
    nextOccurrence.id,
    update.id,
  ]);
  expect(midnight.timeline[2]).toEqual({
    ...update,
    created_at: "2028-03-01T00:00:00.000000Z",
  });
  expect(midnight.obligations).toEqual([
    { id: obligationId, state: edited },
    { id: nextOccurrenceId, state: nextOccurrence.payload.after },
  ]);

  const atCompletion = replayObligationHistory({
    companyId,
    cutoff: closedAt,
    events,
  });
  const closedState = {
    ...closed,
    completed_at: "2028-03-01T00:00:00.000001Z",
  };
  expect(atCompletion.timeline.at(-1)).toEqual({
    ...completion,
    created_at: closedState.completed_at,
    payload: { ...completion.payload, after: closedState },
  });
  expect(atCompletion.obligations).toEqual([
    { id: obligationId, state: closedState },
    { id: nextOccurrenceId, state: nextOccurrence.payload.after },
  ]);
  expect(events).toEqual(original);
});

it("preserves recorded identities and the exact evidence IDs at a later cutoff", () => {
  const cutoff = "9999-12-31T23:59:59Z";
  const { timeline, obligations } = replayObligationHistory({
    companyId: companyId.toUpperCase(),
    cutoff,
    events: lifecycle,
  });
  expect(timeline.map((event) => event.created_by)).toEqual([
    creatorId,
    creatorId,
    closingActorId,
  ]);
  expect(timeline.at(-1)?.payload.source).toEqual(source);
  expect(obligations[0].state).toMatchObject({
    revision: 3,
    owner_id: ownerId,
    completed_by: closingActorId,
    evidence_document_id: source.document_id,
    evidence_document_version_id: source.document_version_id,
  });
});

it("supports empty histories and manually entered deadlines", () => {
  expect(
    replayObligationHistory({ companyId, cutoff: editedAt, events: [] }),
  ).toEqual({
    companyId,
    cutoff: "2028-03-01T00:00:00.000000Z",
    timeline: [],
    obligations: [],
  });
  const deadline = {
    ...open,
    kind: "deadline",
    cadence: null,
    due_on: "9999-12-31",
  };
  const history = replayObligationHistory({
    companyId,
    cutoff: editedAt,
    events: [withPayload(creation, { after: deadline })],
  });
  expect(history.obligations).toEqual([{ id: obligationId, state: deadline }]);
});

it.each([
  ["another tenant", { company_id: id("ff") }],
  ["another workspace", { workspace_scope: "record" }],
  ["privileged history", { privileged: true }],
  ["an unrecognized kind", { kind: "compliance.obligation.removed" }],
  ["a missing actor", { created_by: null }],
  ["an invalid event ID", { id: "invalid ID" }],
  ["unexpected projected columns", { updated_at: createdAt }],
  ["a non-UTC time", { created_at: "2028-03-01T01:00:00+01:00" }],
  ["excess precision", { created_at: "2028-03-01T00:00:00.0000001Z" }],
  ["missing seconds", { created_at: "2028-03-01T00:00Z" }],
])("rejects %s even after the cutoff", (_label, fields) => {
  expect(() =>
    replayObligationHistory({
      companyId,
      cutoff: "2028-02-28T00:00:00Z",
      events: [{ ...creation, ...fields }],
    }),
  ).toThrow(/^Invalid obligation history$/u);
});

it.each([
  ["an unknown source type", { source_type: "rule_pack" }],
  ["an invalid cadence", { cadence: null }],
  ["an invalid leap date", { due_on: "2100-02-29" }],
  ["a year zero civil date", { last_reviewed_on: "0000-01-01" }],
  ["an invalid owner", { owner_id: "fixture-owner" }],
  ["a non-integer revision", { revision: 1.5 }],
  ["a revision outside the SQL range", { revision: 2_147_483_648 }],
  ["an invalid manual citation", { source_citation: "example\npage 6" }],
  ["an unexpected document body", { body: "Fictional document body" }],
  ["completion fields on an open state", { completed_by: closingActorId }],
])("rejects an obligation state with %s", (_label, fields) => {
  expect(() =>
    replayObligationHistory({
      companyId,
      cutoff: closedAt,
      events: [withPayload(creation, { after: { ...open, ...fields } })],
    }),
  ).toThrow(/^Invalid obligation history$/u);
});

it.each([
  ["missing creation", [update]],
  ["a duplicate event ID", [creation, { ...nextOccurrence, id: creation.id }]],
  ["duplicate creation", [creation, { ...creation, id: id("5") }]],
  ["a creation with a prior state", [withPayload(creation, { before: open })]],
  [
    "a creation with a noninitial revision",
    [withPayload(creation, { after: edited })],
  ],
  [
    "a completed creation",
    [withPayload(creation, { after: { ...closed, revision: 1 } })],
  ],
  ["creation with a source", [withPayload(creation, { source })]],
  ["another record type", [withPayload(creation, { record_type: "person" })]],
  ["an invalid record ID", [withPayload(creation, { record_id: "example" })]],
  ["a missing after state", [withPayload(creation, { after: null })]],
  [
    "an out-of-date before state",
    [creation, withPayload(update, { before: { ...open, owner_id: ownerId } })],
  ],
  [
    "a noncontiguous revision",
    [creation, withPayload(update, { after: { ...edited, revision: 3 } })],
  ],
  [
    "a no-op update",
    [creation, withPayload(update, { after: { ...open, revision: 2 } })],
  ],
  ["an update with a source", [creation, withPayload(update, { source })]],
  [
    "two changes at the same instant for one occurrence",
    [creation, { ...update, created_at: "2028-02-29T23:59:59.999999Z" }],
  ],
  [
    "a completion written as an update",
    [
      creation,
      update,
      withPayload({ ...completion, kind: update.kind }, { source: null }),
    ],
  ],
  [
    "an open after state on completion",
    [creation, { ...update, kind: completion.kind }],
  ],
  [
    "a different closing actor",
    [creation, update, { ...completion, created_by: ownerId }],
  ],
  [
    "a different closing time",
    [creation, update, { ...completion, created_at: afterClose }],
  ],
  [
    "a changed owner during completion",
    [
      creation,
      update,
      withPayload(completion, {
        after: { ...closed, owner_id: closingActorId },
      }),
    ],
  ],
  [
    "missing completion source",
    [creation, update, withPayload(completion, { source: null })],
  ],
  [
    "a different evidence document",
    [
      creation,
      update,
      withPayload(completion, { source: { ...source, document_id: id("12") } }),
    ],
  ],
  [
    "a different evidence version",
    [
      creation,
      update,
      withPayload(completion, {
        source: { ...source, document_version_id: id("13") },
      }),
    ],
  ],
  [
    "unexpected source metadata",
    [
      creation,
      update,
      withPayload(completion, {
        source: { ...source, body: "Fictional document body" },
      }),
    ],
  ],
  [
    "an update after completion",
    [
      ...lifecycle,
      withPayload(
        { ...update, id: id("5"), created_at: afterClose },
        {
          before: closed,
          after: { ...edited, revision: 4 },
        },
      ),
    ],
  ],
])("rejects %s across the full chain", (_label, events) => {
  expect(() =>
    replayObligationHistory({ companyId, cutoff: createdAt, events }),
  ).toThrow(/^Invalid obligation history$/u);
});

it.each([
  { companyId: "invalid company", cutoff: editedAt, events: [] },
  { companyId, cutoff: "2028-03-01", events: [] },
  { companyId, cutoff: "0000-12-31T23:59:59Z", events: [] },
  { companyId, cutoff: "2028-03-01T00:00:00-00:00", events: [] },
])("rejects an invalid history target", (input) => {
  expect(() => replayObligationHistory(input)).toThrow(
    /^Invalid obligation history$/u,
  );
});
