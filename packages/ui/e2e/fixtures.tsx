import { useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ApprovalCard,
  Avatar,
  Breadcrumb,
  Button,
  CapTable,
  Checkbox,
  Combobox,
  CommandPalette,
  DatePicker,
  Dialog,
  DocumentViewer,
  Draft,
  EmptyState,
  FileDropzone,
  FindingCard,
  IconButton,
  Input,
  Menu,
  PageHeader,
  PercentageBar,
  Popover,
  Radio,
  SegmentedControl,
  Select,
  Sheet,
  SimulatorLayout,
  Skeleton,
  StatTile,
  Switch,
  Tabs,
  Textarea,
  Timeline,
  Toast,
  ToastProvider,
  Tooltip,
  TooltipProvider,
  WorkspaceLayout,
} from "../src";
import { Plus } from "lucide-react";
import { SinglePageDocumentFixture } from "./single-page-document-fixture";
import "./fixtures.css";

const items = [
  { value: "founder", label: "Founder" },
  { value: "counsel", label: "Counsel" },
];
const evidence = [
  {
    label: "Draft consent",
    location: "Page 2",
    href: "?fixture=consent&field=date#consent-source",
  },
];

function Controls() {
  const [role, setRole] = useState("");
  const [result, setResult] = useState("");
  return (
    <form
      className="oc-stack p-4"
      onSubmit={(event) => {
        event.preventDefault();
        setResult(
          JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))),
        );
      }}
    >
      <label className="oc-field-label">
        Title
        <Input name="title" required />
      </label>
      <label className="oc-field-label">
        Notes
        <Textarea name="notes" />
      </label>
      <label className="oc-field-label">
        Date
        <DatePicker name="date" min="2026-01-01" />
      </label>
      <Select label="Workspace role" name="select" items={items} />
      <Combobox
        label="Review role"
        name="combobox"
        value={role}
        onValueChange={setRole}
        options={items}
      />
      <label>
        <Checkbox name="evidence" value="included" /> Include evidence
      </label>
      <label>
        <Switch name="reminders" value="enabled" /> Reminders
      </label>
      <Radio
        label="Owner role"
        name="owner"
        items={items}
        defaultValue="founder"
        orientation="vertical"
      />
      <SegmentedControl
        label="Visible to"
        name="visible"
        items={items}
        defaultValue="founder"
      />
      <Tabs
        label="Record detail"
        defaultValue="overview"
        items={[
          { value: "overview", label: "Overview", content: "Overview details" },
          { value: "activity", label: "Activity", content: "Activity details" },
        ]}
      />
      <Button type="submit">Save</Button>
      <output aria-label="Submitted values">{result}</output>
    </form>
  );
}

function Overlays() {
  const [message, setMessage] = useState("");
  const [toast, setToast] = useState(false);
  const [role, setRole] = useState("founder");
  return (
    <TooltipProvider delayDuration={0}>
      <ToastProvider>
        <div className="flex flex-wrap gap-3 p-4">
          <Button>Return target</Button>
          <Dialog
            title="Record detail"
            description="Read the source."
            trigger={<Button>Open record</Button>}
          >
            <Combobox
              label="Review role"
              value={role}
              onValueChange={setRole}
              options={items}
            />
            <Button onClick={() => setMessage("Read")}>Read</Button>
          </Dialog>
          <Sheet
            title="Navigation"
            description="Choose a workspace."
            trigger={<Button>Open navigation</Button>}
          >
            <a href="#vault">Vault</a>
          </Sheet>
          <CommandPalette
            commands={[
              {
                id: "vault",
                label: "Open vault",
                keywords: "files",
                onSelect: () => setMessage("Vault opened"),
              },
              {
                id: "inbox",
                label: "Open inbox",
                onSelect: () => setMessage("Inbox opened"),
              },
            ]}
          />
          <Menu
            trigger={<Button>Actions</Button>}
            items={[
              {
                id: "draft",
                label: "Save draft",
                shortcut: "Ctrl S",
                onSelect: () => setMessage("Draft saved"),
              },
            ]}
          />
          <Popover label="Source information" trigger={<Button>Source</Button>}>
            <p>Draft consent</p>
          </Popover>
          <Tooltip
            label="Add record"
            shortcut="A"
            trigger={<IconButton label="Add" icon={<Plus />} />}
          />
          <Button onClick={() => setToast(true)}>Show notification</Button>
          <Toast
            title="Record saved"
            description="Draft consent"
            open={toast}
            onOpenChange={setToast}
          />
        </div>
        <output aria-label="Result">{message}</output>
      </ToastProvider>
    </TooltipProvider>
  );
}

function ConsentViewer() {
  return (
    <DocumentViewer
      id="consent-source"
      title="Consent"
      initialFieldId={
        new URLSearchParams(location.search).get("field") ?? undefined
      }
      pages={[
        { id: "first", text: "Consent of the board", thumbnail: "I" },
        { id: "second", text: "Effective December 31", thumbnail: "II" },
      ]}
      fields={[
        {
          id: "date",
          label: "Effective date",
          value: "December 31",
          pageId: "second",
          source: "December 31",
        },
        {
          id: "record-type",
          label: "Record type",
          value: "Consent of the board",
          pageId: "first",
          source: "Consent of the board",
          status: "confirmed",
        },
      ]}
    />
  );
}

function Consent() {
  return (
    <main className="p-4">
      <ConsentViewer />
    </main>
  );
}

function Records() {
  const [result, setResult] = useState("");
  const [pending, setPending] = useState(false);
  const [failedOnce, setFailedOnce] = useState(false);
  const [release, setRelease] = useState<() => void>();
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [asOf, setAsOf] = useState("2026-11-29");
  const [after, setAfter] = useState("25.00%");
  const rows = [
    { key: "ada", name: "Ada", shares: 100 },
    { key: "charlie", name: "Charlie", shares: 300 },
    { key: "bo", name: "Bo", shares: 200 },
  ];
  return (
    <main className="oc-stack p-4">
      <Draft label="Suggested">
        <p>Check the approval date.</p>
      </Draft>
      <ApprovalCard
        title="Send consent"
        effect="Send consent for signature."
        target="Draft consent"
        authority="Board secretary"
        evidence={evidence}
        onApprove={async () => {
          setPending(true);
          await new Promise<void>((resolve) => setRelease(() => resolve));
          setResult("Approved after server response");
          setPending(false);
        }}
        onEdit={() => setResult("Editing")}
        onReject={() => setResult("Rejected")}
      />
      {pending && <p role="status">Waiting for server</p>}
      {release && (
        <Button onClick={release} tabIndex={-1} id="server-response">
          Resolve request
        </Button>
      )}
      <FindingCard
        title="Missing signature"
        severity="High"
        tone="warning"
        deadline={{ date: "2026-12-31", label: "December 31, 2026" }}
        nextStep="Request a signature"
        owner="Counsel"
        evidence={evidence}
        onDismiss={(reason) => {
          if (!failedOnce) {
            setFailedOnce(true);
            throw new Error("Fixture failure");
          }
          setResult(reason);
        }}
      />
      <FileDropzone
        label="Choose a PDF"
        description="Upload a signed document."
        accept=".pdf,application/pdf"
        onFiles={(files) =>
          setResult(files.map((file) => file.name).join(", "))
        }
      />
      <StatTile label="Total shares" value="600" />
      <Timeline
        entries={[
          {
            id: "created",
            title: "Draft created",
            date: "2026-11-29",
            dateLabel: "November 29, 2026",
          },
        ]}
      />
      <Avatar name="Test Signer" />
      <Skeleton />
      <CapTable
        label="Ownership"
        rows={rows}
        getRowKey={(row) => row.key}
        groupBy={() => "Common"}
        asOf={asOf}
        onAsOfChange={setAsOf}
        selection={{
          keys: selected,
          onChange: setSelected,
          rowLabel: (row) => row.name,
        }}
        columns={[
          {
            id: "name",
            label: "Name",
            render: (row) => row.name,
            compare: (left, right) => left.name.localeCompare(right.name),
            width: 180,
          },
          {
            id: "shares",
            label: "Shares",
            render: (row) => row.shares,
            compare: (left, right) => left.shares - right.shares,
            numeric: true,
            total: "600",
          },
          {
            id: "ownership",
            label: "Ownership",
            numeric: true,
            render: () => <PercentageBar percent={25} label="25%" />,
          },
        ]}
      />
      <ConsentViewer />
      <SimulatorLayout
        inputs={
          <Button onClick={() => setAfter("26.00%")}>Apply scenario</Button>
        }
        ownership={[{ id: "ada", label: "Ada", before: "25.00%", after }]}
      />
      <output aria-label="Last result">{result}</output>
    </main>
  );
}

function Layout() {
  return (
    <WorkspaceLayout
      company="Lumen Labs, Inc."
      groups={[
        {
          label: "Workspaces",
          items: [{ label: "Counsel", href: "#counsel", current: true }],
        },
      ]}
      toolbar={
        <Breadcrumb
          items={[
            { label: "Workspace", href: "#workspace" },
            { label: "Counsel" },
          ]}
        />
      }
      inspector={<div>Record details</div>}
      agent={<div>Agent activity</div>}
    >
      <section id="counsel" tabIndex={-1} aria-label="Counsel workspace">
        <PageHeader
          title="Counsel"
          filters={<Input aria-label="Filter requests" />}
        />
        <EmptyState
          title="No requests"
          description="Requests for counsel will appear here."
          action={<Button>New request</Button>}
        />
        <ConsentViewer />
      </section>
    </WorkspaceLayout>
  );
}

const fixtures = {
  controls: Controls,
  consent: Consent,
  overlays: Overlays,
  records: Records,
  layout: Layout,
  "single-page-document": SinglePageDocumentFixture,
};
const fixture = new URLSearchParams(location.search).get(
  "fixture",
) as keyof typeof fixtures;
const Fixture = fixtures[fixture] ?? Controls;
createRoot(document.getElementById("root")!).render(<Fixture />);
