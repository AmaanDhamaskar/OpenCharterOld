import "server-only";

import { isDeepStrictEqual } from "node:util";
import type {
  VaultDocumentHistoryState,
  VaultVersionHistory,
} from "@opencharter/core";
import type { readWorkspaceHistory } from "./index";

type History = Awaited<ReturnType<typeof readWorkspaceHistory>>;
type HistoryEvent = History["timeline"][number];
type Payload = HistoryEvent["payload"];
type State<Type extends Payload["record_type"]> = NonNullable<
  Extract<Payload, { record_type: Type }>["after"]
>;
type Directory = Record<"person" | "organization", ReadonlyMap<string, string>>;
type ReferenceType =
  "person" | "organization" | "user" | "document" | "document-version";

export type HistoryValue =
  | { kind: "text" | "absent" | "null" | "empty"; text: string }
  | { kind: "date" | "instant"; text: string; iso: string }
  | {
      kind: "reference";
      text: string;
      target: ReferenceType;
      id: string;
      documentId?: string;
    };

type Fields = Record<string, HistoryValue>;

const months = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

const titles = {
  "record.company_profile.created": "Company profile created",
  "record.company_profile.updated": "Company profile updated",
  "record.person.created": "Person added",
  "record.person.updated": "Person updated",
  "record.organization.created": "Organization added",
  "record.organization.updated": "Organization updated",
  "record.role_held.created": "Appointment recorded",
  "record.role_held.updated": "Appointment updated",
  "vault.document.created": "Document added",
  "vault.document.version_appended": "Document version added",
  "vault.document.metadata_edited": "Document details updated",
  "vault.document.extraction_completed": "Document extraction completed",
  "vault.document.term_decided": "Term review decision recorded",
  "compliance.obligation.created": "Manual obligation added",
  "compliance.obligation.updated": "Manual obligation updated",
  "compliance.obligation.completed": "Manual obligation completed",
} satisfies Record<HistoryEvent["kind"], string>;

const folderLabels = {
  formation: "Formation",
  equity: "Equity",
  financings: "Financings",
  governance: "Governance",
  contracts: "Contracts",
  ip: "Intellectual property",
  compliance: "Compliance",
  tax: "Tax",
  audit: "Audit",
  fundraising: "Fundraising",
} satisfies Record<VaultDocumentHistoryState["folder"], string>;

const decisionLabels = {
  confirm: "Confirmed by reviewer",
  correct: "Corrected by reviewer",
  dismiss: "Dismissed by reviewer",
} satisfies Record<State<"document_term_decision">["action"], string>;

function words(value: string | number): HistoryValue {
  return { kind: "text", text: String(value) };
}

function absent(): HistoryValue {
  return { kind: "absent", text: "Not recorded" };
}

function unset(): HistoryValue {
  return { kind: "null", text: "None" };
}

function date(iso: string): HistoryValue {
  const [year, month, day] = iso.split("-");
  return {
    kind: "date",
    iso,
    text: `${Number(day)} ${months[Number(month) - 1]} ${year}`,
  };
}

function instant(utc: string) {
  const [second, fraction = ""] = utc.replace(/(?:Z|\+00:00)$/u, "").split(".");
  const iso = `${second}.${fraction.padEnd(6, "0")}Z`;
  return {
    kind: "instant",
    iso,
    text: `${date(iso.slice(0, 10)).text}, ${iso.slice(11, -1)} UTC`,
  } as const;
}

function reference(
  target: ReferenceType,
  id: string | null,
  text?: string,
  documentId?: string,
): HistoryValue {
  if (id === null) return unset();
  return {
    kind: "reference",
    target,
    id,
    text: text ?? id,
    ...(documentId === undefined ? {} : { documentId }),
  };
}

function visibility(privileged: boolean) {
  return privileged ? "Privileged" : "Workspace access";
}

function profileFields(
  state: State<"company_profile">,
  directory?: Directory,
): Fields {
  const agent = state.registered_agent;
  return {
    Jurisdiction: words(state.jurisdiction),
    "Formation date": date(state.formation_date),
    "Registered agent": agent
      ? reference(
          agent.kind,
          agent.id,
          directory?.[agent.kind].get(agent.id.toLowerCase()),
        )
      : unset(),
    "Charter version": reference(
      "document-version",
      state.charter_document_version_id,
    ),
    "Bylaws version": reference(
      "document-version",
      state.bylaws_document_version_id,
    ),
  };
}

function directoryFields(
  state: State<"person"> | State<"organization">,
): Fields {
  return { Name: words(state.name) };
}

function appointmentFields(
  state: State<"role_held">,
  directory?: Directory,
): Fields {
  return {
    Person: reference(
      "person",
      state.person_id,
      directory?.person.get(state.person_id.toLowerCase()),
    ),
    Role: words(state.kind === "director" ? "Director" : "Officer"),
    Title: words(state.title),
    "Start date": date(state.starts_on),
    "End date": state.ends_on === null ? unset() : date(state.ends_on),
  };
}

function versionFields(receipt: VaultVersionHistory["receipt"]): Fields {
  return {
    Version: words(receipt.version_number),
    "Version ID": reference(
      "document-version",
      receipt.document_version_id,
      undefined,
      receipt.document_id,
    ),
    "Media type": words(receipt.media_type),
    "Size (bytes)": words(receipt.size_bytes),
    "Uploaded at": instant(receipt.created_at),
    "Uploaded by": reference("user", receipt.created_by),
  };
}

function documentFields(state: VaultDocumentHistoryState): Fields {
  return {
    Title: words(state.title),
    Folder: words(folderLabels[state.folder]),
    Tags: state.tags.length
      ? words(state.tags.join(", "))
      : { kind: "empty", text: "No tags" },
    Access: words(visibility(state.privileged)),
    "Metadata revision": words(state.metadata_revision),
    ...versionFields(state.latest_version),
  };
}

function obligationFields(state: State<"obligation">): Fields {
  return {
    Title: words(state.title),
    Schedule: words(state.kind === "deadline" ? "Deadline" : "Recurring"),
    Cadence:
      state.cadence === null
        ? unset()
        : words(state.cadence[0].toUpperCase() + state.cadence.slice(1)),
    "Due date": date(state.due_on),
    Owner: reference("user", state.owner_id),
    "Rule reference": words(state.rule_reference),
    "Source citation": words(state.source_citation),
    "Last reviewed": date(state.last_reviewed_on),
    Source: words("Manual"),
    Status: words(state.status === "open" ? "Open" : "Completed"),
    "Evidence document": reference("document", state.evidence_document_id),
    "Evidence version": reference(
      "document-version",
      state.evidence_document_version_id,
      undefined,
      state.evidence_document_id ?? undefined,
    ),
    "Completed at":
      state.completed_at === null ? unset() : instant(state.completed_at),
    "Completed by": reference("user", state.completed_by),
    Revision: words(state.revision),
  };
}

function fields(state: Fields) {
  return Object.entries(state).map(([label, value]) => ({ label, value }));
}

function describeChanges(before: Fields, after: Fields) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].flatMap(
    (label) => {
      const previous = before[label] ?? absent();
      const next = after[label] ?? absent();
      return isDeepStrictEqual(previous, next)
        ? []
        : [{ label, before: previous, after: next }];
    },
  );
}

function projectChange<State>(
  before: State | null,
  after: State | null,
  project: (state: State) => Fields,
) {
  return describeChanges(
    before === null ? {} : project(before),
    after === null ? {} : project(after),
  );
}

function eventChanges(payload: Payload) {
  switch (payload.record_type) {
    case "company_profile":
      return projectChange(payload.before, payload.after, profileFields);
    case "person":
    case "organization":
      return projectChange(payload.before, payload.after, directoryFields);
    case "role_held":
      return projectChange(payload.before, payload.after, appointmentFields);
    case "document":
      return projectChange(payload.before, payload.after, documentFields);
    case "obligation":
      return projectChange(payload.before, payload.after, obligationFields);
    case "document_extraction": {
      const state = payload.after;
      return describeChanges(
        { "Extraction status": words("Running") },
        {
          "Extraction status": words("Completed"),
          "Page text": words(
            state.text_status === "text" ? "Text available" : "Scanned",
          ),
          Pages: words(state.page_count),
          "Proposals published": words(state.proposal_count),
          "PDF derivative": words(state.has_pdf ? "Stored" : "None"),
        },
      );
    }
    case "document_term_decision":
      return describeChanges(
        { "Review status": words("Pending review") },
        {
          "Review status": words(decisionLabels[payload.after.action]),
          "Proposal number": words(payload.after.proposal_index + 1),
        },
      );
  }
}

/** Describe one typed event from the server-held, authorized history result. */
export function describeHistoryEvent(event: HistoryEvent) {
  const { source } = event.payload;
  return {
    eventId: event.id,
    recordId: event.payload.record_id,
    kind: event.kind,
    title: titles[event.kind],
    occurredAt: instant(event.created_at),
    actorId: event.created_by,
    privileged: event.privileged,
    accessLabel: visibility(event.privileged),
    source:
      source === null
        ? null
        : {
            documentId: source.document_id,
            versionId: source.document_version_id,
          },
    decision:
      event.kind === "vault.document.term_decided"
        ? {
            action: event.payload.after.action,
            proposalIndex: event.payload.after.proposal_index,
          }
        : null,
    changes: eventChanges(event.payload),
  };
}

/** Describe reconstructed state without resolving references or fetching current records. */
export function describeHistorySnapshot(history: History) {
  const { companyRecord, vault, compliance } = history;
  const directory: Directory = {
    person: new Map(
      companyRecord?.people.map(({ id, state }) => [
        id.toLowerCase(),
        state.name,
      ]),
    ),
    organization: new Map(
      companyRecord?.organizations.map(({ id, state }) => [
        id.toLowerCase(),
        state.name,
      ]),
    ),
  };
  return {
    workspaceScope: history.workspaceScope,
    cutoff: instant(history.cutoff),
    companyRecord: companyRecord && {
      profile: companyRecord.profile && {
        id: companyRecord.profile.id,
        fields: fields(profileFields(companyRecord.profile.state, directory)),
      },
      people: companyRecord.people.map(({ id, state }) => ({
        id,
        fields: fields(directoryFields(state)),
      })),
      organizations: companyRecord.organizations.map(({ id, state }) => ({
        id,
        fields: fields(directoryFields(state)),
      })),
      appointments: companyRecord.appointments.map(({ id, state }) => ({
        id,
        fields: fields(appointmentFields(state, directory)),
      })),
    },
    documents: vault.documents.map(({ id, state, versions }) => ({
      id,
      privileged: state.privileged,
      fields: fields(documentFields(state)),
      versions: versions.map(({ receipt, extraction, decisions }) => ({
        id: receipt.document_version_id,
        fields: fields(versionFields(receipt)),
        extraction: extraction && describeHistoryEvent(extraction),
        decisions: decisions.map(describeHistoryEvent),
        pendingProposalCount:
          extraction === null
            ? null
            : extraction.payload.after.proposal_count - decisions.length,
      })),
    })),
    obligations:
      compliance === null
        ? null
        : compliance.obligations.map(({ id, state }) => ({
            id,
            fields: fields(obligationFields(state)),
          })),
  };
}
