import { describe, expect, it } from "vitest";
import {
  appointmentCoversDate,
  companyRecordHistoryEventKinds,
  replayCompanyRecordHistory,
  type CompanyProfileInput,
  type RecordEventPayload,
  type RoleHeldInput,
} from "./index.ts";

const uuid = (value: number) =>
  `abcdef01-1234-4321-8abc-${value.toString(16).padStart(12, "0")}`;
const companyId = uuid(100);
const actorId = uuid(101);
const secondActor = uuid(102);
const directoryId = uuid(103);
const appointmentId = uuid(104);
const evidence = { document_id: uuid(105), document_version_id: uuid(106) };
const laterEvidence = { ...evidence, document_version_id: uuid(107) };
const first = "2024-02-29T10:30:00Z";
const second = "2024-02-29T10:30:00.000001+00:00";
const third = "2024-02-29T10:30:00.000002Z";
const fourth = "2024-02-29T10:30:00.000003Z";

const initialProfile: CompanyProfileInput = {
  jurisdiction: "US-DE",
  formation_date: "2024-02-29",
  registered_agent: { kind: "organization", id: directoryId },
  charter_document_version_id: evidence.document_version_id,
  bylaws_document_version_id: null,
};
const openTerm: RoleHeldInput = {
  person_id: directoryId,
  kind: "officer",
  title: "Treasurer",
  starts_on: "2024-02-29",
  ends_on: null,
};
const closedTerm = { ...openTerm, ends_on: "2024-03-01" };

function event(
  id: number,
  created_at: string,
  payload: RecordEventPayload,
  created_by: string | null = actorId,
) {
  const action = payload.before === null ? "created" : "updated";
  return {
    id: uuid(id),
    company_id: companyId,
    kind: `record.${payload.record_type}.${action}`,
    workspace_scope: "record",
    privileged: false,
    created_at,
    created_by,
    payload,
  };
}

const person = event(
  1,
  first,
  {
    record_type: "person",
    record_id: directoryId,
    source: null,
    before: null,
    after: { name: "Sample Person" },
  },
  null,
);
const organization = event(2, "2024-02-29T10:30:00.000000+00:00", {
  record_type: "organization",
  record_id: directoryId,
  source: null,
  before: null,
  after: { name: "Example Firm" },
});
const profile = event(3, second, {
  record_type: "company_profile",
  record_id: companyId,
  source: evidence,
  before: null,
  after: initialProfile,
});
const appointment = event(4, third, {
  record_type: "role_held",
  record_id: appointmentId,
  source: null,
  before: null,
  after: openTerm,
});
const personUpdate = event(5, third, {
  record_type: "person",
  record_id: directoryId,
  source: null,
  before: { name: "Sample Person" },
  after: { name: "Sample Person II" },
});
const updatedProfile = {
  ...initialProfile,
  bylaws_document_version_id: uuid(108),
};
const profileUpdate = event(6, third, {
  record_type: "company_profile",
  record_id: companyId,
  source: null,
  before: {
    ...initialProfile,
    registered_agent: { id: directoryId, kind: "organization" },
  },
  after: updatedProfile,
});
const organizationUpdate = event(7, third, {
  record_type: "organization",
  record_id: directoryId,
  source: null,
  before: { name: "Example Firm" },
  after: { name: "Example Firm II" },
});
const personSecondUpdate = event(8, fourth, {
  record_type: "person",
  record_id: directoryId,
  source: null,
  before: { name: "Sample Person II" },
  after: { name: "Sample Person III" },
});
const appointmentUpdate = event(
  9,
  fourth,
  {
    record_type: "role_held",
    record_id: appointmentId,
    source: evidence,
    before: openTerm,
    after: closedTerm,
  },
  secondActor,
);
const evidenceUpdate = event(10, "2024-02-29T10:30:00.000004Z", {
  record_type: "role_held",
  record_id: appointmentId,
  source: laterEvidence,
  before: closedTerm,
  after: closedTerm,
});
const ordered = [
  person,
  organization,
  profile,
  appointment,
  personUpdate,
  profileUpdate,
  organizationUpdate,
  personSecondUpdate,
  appointmentUpdate,
  evidenceUpdate,
];

const replay = (events: readonly unknown[], cutoff = fourth) =>
  replayCompanyRecordHistory({ companyId, cutoff, events });

describe("company record history", () => {
  it("replays all four record types and preserves event actors, IDs, exact time and evidence", () => {
    const events = [...ordered].reverse();
    const original = structuredClone(events);
    const result = replay(events, evidenceUpdate.created_at);

    expect(result).toEqual({
      companyId,
      cutoff: evidenceUpdate.created_at,
      timeline: ordered,
      profile: { id: companyId, state: updatedProfile },
      people: [{ id: directoryId, state: { name: "Sample Person III" } }],
      organizations: [{ id: directoryId, state: { name: "Example Firm II" } }],
      appointments: [{ id: appointmentId, state: closedTerm }],
    });
    expect(events).toEqual(original);
    expect(replay(ordered, evidenceUpdate.created_at)).toEqual(result);
    expect(new Set(companyRecordHistoryEventKinds)).toEqual(
      new Set(ordered.map(({ kind }) => kind)),
    );
  });

  it("sorts tied timestamps by event ID, including sequential edits of the same record", () => {
    const sameTime = { ...personSecondUpdate, created_at: third };
    const result = replay([sameTime, personUpdate, person], third);
    expect(result.timeline).toEqual([person, personUpdate, sameTime]);
    expect(result.people).toEqual([
      { id: directoryId, state: { name: "Sample Person III" } },
    ]);
  });

  it("includes equivalent UTC timestamps and distinguishes successive microseconds", () => {
    expect(replay(ordered, first).timeline).toEqual([person, organization]);
    const asOf = replay(ordered, "2024-02-29T10:30:00.000001Z");
    expect(asOf.timeline).toEqual([person, organization, profile]);
    expect(asOf.profile?.state).toEqual(initialProfile);
    expect(asOf.appointments).toEqual([]);
    expect(replay(ordered, third).appointments).toEqual([
      { id: appointmentId, state: openTerm },
    ]);
    expect(replay(ordered, fourth).appointments).toEqual([
      { id: appointmentId, state: closedTerm },
    ]);
  });

  it.each([{ events: [] }, { events: ordered }])(
    "returns explicit empty states before any event %#",
    ({ events }) => {
      const cutoff = "2024-02-29T10:29:59.999999Z";
      expect(replay(events, cutoff)).toEqual({
        companyId,
        cutoff,
        timeline: [],
        profile: null,
        people: [],
        organizations: [],
        appointments: [],
      });
    },
  );

  it("matches UUID identities independent of casing while retaining their projected values", () => {
    const upperCaseCompany = companyId.toUpperCase();
    const upperCaseProfile = {
      ...profile,
      payload: { ...profile.payload, record_id: upperCaseCompany },
    };
    expect(
      replayCompanyRecordHistory({
        companyId: upperCaseCompany,
        cutoff: third,
        events: [upperCaseProfile, profileUpdate],
      }).timeline,
    ).toEqual([upperCaseProfile, profileUpdate]);
  });

  it("requires exact UUID reference values in before snapshots", () => {
    const changedReference = event(6, third, {
      record_type: "company_profile",
      record_id: companyId,
      source: null,
      before: {
        ...initialProfile,
        registered_agent: {
          kind: "organization",
          id: directoryId.toUpperCase(),
        },
      },
      after: updatedProfile,
    });
    expect(() => replay([profile, changedReference])).toThrow(
      /^Invalid company record history$/u,
    );
  });

  it.each([
    ["person", person, personUpdate],
    ["organization", organization, organizationUpdate],
    [
      "profile with evidence",
      profile,
      {
        ...profileUpdate,
        payload: { ...profileUpdate.payload, source: evidence },
      },
    ],
    [
      "appointment without evidence",
      appointment,
      {
        ...appointmentUpdate,
        payload: { ...appointmentUpdate.payload, source: null },
      },
    ],
  ])("rejects an unchanged %s update", (_description, create, update) => {
    const unchanged = {
      ...update,
      payload: { ...update.payload, after: create.payload.after },
    };
    expect(() => replay([create, unchanged])).toThrow(
      /^Invalid company record history$/u,
    );
  });

  it("accepts a changed appointment without evidence", () => {
    const manualUpdate = {
      ...appointmentUpdate,
      payload: { ...appointmentUpdate.payload, source: null },
    };
    expect(replay([appointment, manualUpdate]).timeline).toEqual([
      appointment,
      manualUpdate,
    ]);
  });

  it.each([
    ["no time", "2024-02-29"],
    ["no seconds", "2024-02-29T10:30Z"],
    ["no zone", "2024-02-29T10:30:00"],
    ["non-UTC zone", "2024-02-29T05:30:00-05:00"],
    ["excess precision", "2024-02-29T10:30:00.0000001Z"],
    ["invalid leap day", "2023-02-29T10:30:00Z"],
    ["year zero", "0000-02-29T10:30:00Z"],
  ])("rejects cutoff with %s", (_description, cutoff) => {
    expect(() => replay([], cutoff)).toThrow(
      /^Invalid company record history$/u,
    );
  });

  it("validates the requested tenant even when there are no rows", () => {
    expect(() =>
      replayCompanyRecordHistory({
        companyId: "invalid",
        cutoff: first,
        events: [],
      }),
    ).toThrow(/^Invalid company record history$/u);
  });

  it.each([
    { company_id: uuid(999), created_at: "2024-03-02T00:00:00Z" },
    { workspace_scope: "legal" },
    { privileged: true },
    { kind: "vault.document.created" },
    { kind: "record.person.deleted" },
    { kind: "record.organization.created" },
    { kind: "record.person.updated" },
    { id: "invalid event" },
    { created_by: "invalid actor" },
    { created_at: "2024-02-29T10:30:00.000001-01:00" },
    { updated_at: first },
    { payload: { ...person.payload, record_id: "invalid record" } },
    { payload: { ...person.payload, after: { name: " Unnormalized" } } },
    {
      payload: {
        ...person.payload,
        after: { name: "Fictional", private_note: "Fictional note" },
      },
    },
    { payload: { ...person.payload, source: evidence } },
  ])(
    "rejects an invalid event projection %# with a fixed diagnostic",
    (fields) => {
      expect(() => replay([{ ...person, ...fields }])).toThrow(
        /^Invalid company record history$/u,
      );
    },
  );

  it.each([
    { record_id: directoryId },
    { source: { document_id: evidence.document_id } },
  ])(
    "rejects an invalid profile identity or evidence reference %#",
    (fields) => {
      expect(() =>
        replay([{ ...profile, payload: { ...profile.payload, ...fields } }]),
      ).toThrow(/^Invalid company record history$/u);
    },
  );

  it.each([
    [
      "duplicate event",
      [person, { ...organization, id: person.id.toUpperCase() }],
    ],
    [
      "second creation",
      [person, { ...person, id: uuid(11), created_at: second }],
    ],
    ["missing creation", [personUpdate]],
    [
      "wrong before value",
      [person, { ...personSecondUpdate, created_at: third }],
    ],
    ["future gap", [person, personUpdate, evidenceUpdate]],
    [
      "null after",
      [
        person,
        { ...personUpdate, payload: { ...personUpdate.payload, after: null } },
      ],
    ],
  ])("rejects %s", (_description, events) => {
    expect(() => replay(events, third)).toThrow(
      /^Invalid company record history$/u,
    );
  });
});

describe("appointment civil dates", () => {
  it("applies inclusive start and end independently of the historical cutoff", () => {
    const open = replay(ordered, third).appointments[0].state;
    const closed = replay(ordered, fourth).appointments[0].state;
    expect(appointmentCoversDate(closed, "2024-02-28")).toBe(false);
    expect(appointmentCoversDate(closed, "2024-02-29")).toBe(true);
    expect(appointmentCoversDate(closed, "2024-03-01")).toBe(true);
    expect(appointmentCoversDate(closed, "2024-03-02")).toBe(false);
    expect(appointmentCoversDate(open, "2024-03-02")).toBe(true);
    const oneDay = { ...open, ends_on: open.starts_on };
    expect(appointmentCoversDate(oneDay, "2024-02-29")).toBe(true);
    expect(appointmentCoversDate(oneDay, "2024-03-01")).toBe(false);
  });

  it("rejects invalid calendar dates and malformed appointment states", () => {
    expect(() => appointmentCoversDate(openTerm, "2023-02-29")).toThrow(
      /^Invalid appointment date query$/u,
    );
    expect(() =>
      appointmentCoversDate(
        { ...openTerm, ends_on: "2024-02-28" },
        "2024-02-29",
      ),
    ).toThrow(/^Invalid appointment date query$/u);
  });
});
