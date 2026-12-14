import type { ReactNode } from "react";
import type { describeHistorySnapshot } from "../../../../lib/history/presentation";
import { Fields, RecordIdentity, Value, type Field } from "./details";

type Snapshot = ReturnType<typeof describeHistorySnapshot>;
type Record = { id: string; fields: Field[] };

function RecordDetails({
  record,
  label,
  showRecordId = true,
  children,
}: {
  record: Record;
  label: string;
  showRecordId?: boolean;
  children?: ReactNode;
}) {
  return (
    <details className="grid min-w-0 border-b border-outline-subtle py-2">
      <summary className="cursor-pointer wrap-anywhere font-semibold">
        <bdi>{label}</bdi>
        {showRecordId && (
          <span className="block">
            <RecordIdentity recordId={record.id} />
          </span>
        )}
      </summary>
      <div className="grid gap-3 py-2">
        <Fields fields={record.fields} />
        {children}
      </div>
    </details>
  );
}

function recordLabel(record: Record, field: string) {
  return (
    record.fields.find(({ label }) => label === field)?.value.text ?? record.id
  );
}

function RecordGroup({
  label,
  records,
  nameField,
}: {
  label: string;
  records: Record[];
  nameField: string;
}) {
  return (
    <section className="grid gap-1">
      <h3 className="font-semibold">{label}</h3>
      {records.length ? (
        records.map((record) => (
          <RecordDetails
            key={record.id}
            record={record}
            label={recordLabel(record, nameField)}
          />
        ))
      ) : (
        <p className="text-text-secondary">No entries at this cutoff.</p>
      )}
    </section>
  );
}

export function HistorySnapshot({ snapshot }: { snapshot: Snapshot }) {
  const { companyRecord, documents, obligations } = snapshot;
  return (
    <section className="grid min-w-0 gap-4" aria-labelledby="snapshot-title">
      <div>
        <h2 id="snapshot-title" className="text-xl font-semibold">
          Record at cutoff
        </h2>
        <p className="wrap-anywhere text-text-secondary">
          <Value value={snapshot.cutoff} />
        </p>
      </div>
      {companyRecord && (
        <>
          <section className="grid gap-2">
            <h3 className="font-semibold">Company profile</h3>
            {companyRecord.profile ? (
              <>
                <RecordIdentity recordId={companyRecord.profile.id} />
                <Fields fields={companyRecord.profile.fields} />
              </>
            ) : (
              <p className="text-text-secondary">No profile at this cutoff.</p>
            )}
          </section>
          <RecordGroup
            label="People"
            records={companyRecord.people}
            nameField="Name"
          />
          <RecordGroup
            label="Organizations"
            records={companyRecord.organizations}
            nameField="Name"
          />
          <RecordGroup
            label="Appointments"
            records={companyRecord.appointments}
            nameField="Title"
          />
        </>
      )}
      {obligations && (
        <RecordGroup
          label="Manual obligations"
          records={obligations}
          nameField="Title"
        />
      )}
      <section className="grid gap-1">
        <h3 className="font-semibold">Vault documents</h3>
        {documents.length ? (
          documents.map((document) => (
            <RecordDetails
              key={document.id}
              record={document}
              label={recordLabel(document, "Title")}
            >
              <h4 className="font-semibold">Recorded versions</h4>
              {document.versions.map((version) => (
                <RecordDetails
                  key={version.id}
                  record={version}
                  label={`Version ${recordLabel(version, "Version")}`}
                  showRecordId={false}
                >
                  {version.extraction ? (
                    <>
                      <p>
                        Extraction completed{" "}
                        <Value value={version.extraction.occurredAt} />.
                      </p>
                      <Fields
                        fields={version.extraction.changes.map(
                          ({ label, after }) => ({ label, value: after }),
                        )}
                      />
                      <p>Pending proposals: {version.pendingProposalCount}</p>
                    </>
                  ) : (
                    <p className="text-text-secondary">
                      No completed extraction at this cutoff.
                    </p>
                  )}
                  {version.decisions.length > 0 && (
                    <ul className="grid gap-2" aria-label="Recorded decisions">
                      {version.decisions.map((decision) => (
                        <li key={decision.eventId}>
                          <RecordIdentity recordId={decision.recordId} />
                          <Fields
                            fields={decision.changes.map(
                              ({ label, after }) => ({ label, value: after }),
                            )}
                          />
                          <p className="wrap-anywhere text-text-secondary">
                            By {decision.actorId ?? "System"} ·{" "}
                            <Value value={decision.occurredAt} />
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </RecordDetails>
              ))}
            </RecordDetails>
          ))
        ) : (
          <p className="text-text-secondary">No documents at this cutoff.</p>
        )}
      </section>
    </section>
  );
}
