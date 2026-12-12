"use client";

import { ChevronRight, FileUp } from "lucide-react";
import { Avatar as AvatarPrimitive } from "radix-ui";
import { useId, useRef, useState } from "react";
import type { ComponentProps, MouseEvent, ReactNode } from "react";
import { Button } from "./controls";
import { ConfirmationDialog, Sheet } from "./overlays";

export function Badge({ children }: { children: ReactNode }) {
  return <span className="oc-badge">{children}</span>;
}

type Tone = "success" | "warning" | "danger" | "info";
export function StatusPill({
  tone,
  children,
}: {
  tone: Tone;
  children: ReactNode;
}) {
  return (
    <span className="oc-badge oc-status" data-tone={tone}>
      {children}
    </span>
  );
}

export function Avatar({ name, src }: { name: string; src?: string }) {
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join("")
    .toLocaleUpperCase();
  return (
    <AvatarPrimitive.Root className="oc-avatar" role="img" aria-label={name}>
      {src && <AvatarPrimitive.Image className="oc-avatar" src={src} alt="" />}
      <AvatarPrimitive.Fallback aria-hidden="true">
        {initials}
      </AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <section className="oc-empty">
      <h2>{title}</h2>
      <p>{description}</p>
      {action}
    </section>
  );
}

export function Skeleton({
  className,
  ...props
}: Omit<ComponentProps<"div">, "aria-hidden">) {
  return (
    <div
      className={["oc-skeleton", className].filter(Boolean).join(" ")}
      {...props}
      aria-hidden="true"
    />
  );
}

type LinkItem = { label: string; href: string; current?: boolean };
export function Breadcrumb({
  items,
}: {
  items: readonly (LinkItem | { label: string; href?: never })[];
}) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="oc-breadcrumb">
        {items.map((item, index) => (
          <li key={index}>
            {index > 0 && <ChevronRight aria-hidden="true" />}
            {index === items.length - 1 || !item.href ? (
              <span
                aria-current={index === items.length - 1 ? "page" : undefined}
              >
                {item.label}
              </span>
            ) : (
              <a href={item.href}>{item.label}</a>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

export type SidebarGroup = { label: string; items: readonly LinkItem[] };
export function Sidebar({
  label = "Workspace navigation",
  groups,
  onNavigate,
}: {
  label?: string;
  groups: readonly SidebarGroup[];
  onNavigate?: (link: HTMLAnchorElement) => void;
}) {
  function navigate(event: MouseEvent<HTMLAnchorElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    )
      return;
    onNavigate?.(event.currentTarget);
  }

  return (
    <nav aria-label={label} className="oc-sidebar">
      {groups.map((group) => (
        <div key={group.label}>
          <p>{group.label}</p>
          <ul aria-label={group.label}>
            {group.items.map((item) => (
              <li key={item.href}>
                <a
                  href={item.href}
                  aria-current={item.current ? "page" : undefined}
                  onClick={onNavigate ? navigate : undefined}
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function WorkspaceLayout({
  company,
  groups,
  toolbar,
  children,
  inspector,
  agent,
}: {
  company: string;
  groups: readonly SidebarGroup[];
  toolbar: ReactNode;
  children: ReactNode;
  inspector?: ReactNode;
  agent?: ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [compactOpen, setCompactOpen] = useState(false);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const destination = useRef<URL | null>(null);

  return (
    <div className="oc-workspace" data-sidebar-open={sidebarOpen}>
      <a href="#workspace-content" className="oc-skip">
        Skip to content
      </a>
      <header className="oc-toolbar">
        <div className="oc-compact-nav">
          <Sheet
            open={compactOpen}
            onOpenChange={setCompactOpen}
            title={company}
            description="Open a workspace or company record."
            trigger={<Button>Navigation</Button>}
            onCloseAutoFocus={(event) => {
              const target = destination.current;
              destination.current = null;
              // Let the browser resolve the fragment, including escaped IDs.
              if (target?.hash && target.href === window.location.href) {
                const element = document.querySelector<HTMLElement>(":target");
                if (element) {
                  // Tab may have moved focus past the fragment before close autofocus runs.
                  if (document.activeElement === document.body) element.focus();
                  if (document.activeElement !== document.body) {
                    event.preventDefault();
                    return;
                  }
                }
              }

              // At desktop widths CSS shows this toggle in place of the drawer trigger.
              const toggle = sidebarToggle.current;
              if (toggle?.getClientRects().length) {
                toggle.focus();
                event.preventDefault();
              }
            }}
          >
            <Sidebar
              groups={groups}
              onNavigate={(link) => {
                destination.current = new URL(link.href);
                setCompactOpen(false);
              }}
            />
          </Sheet>
        </div>
        <Button
          ref={sidebarToggle}
          className="oc-sidebar-toggle"
          aria-label={`${company} workspace sidebar`}
          aria-expanded={sidebarOpen}
          onClick={() => setSidebarOpen(!sidebarOpen)}
        >
          {company}
        </Button>
        {toolbar}
      </header>
      <aside className="oc-workspace-nav" hidden={!sidebarOpen}>
        <Sidebar groups={groups} />
      </aside>
      <main id="workspace-content" tabIndex={-1}>
        {children}
      </main>
      {(inspector || agent) && (
        <aside className="oc-workspace-panels" aria-label="Workspace panels">
          {inspector}
          {agent}
        </aside>
      )}
    </div>
  );
}

export function PageHeader({
  title,
  action,
  filters,
}: {
  title: string;
  action?: ReactNode;
  filters?: ReactNode;
}) {
  return (
    <header className="oc-page-header">
      <div>
        <h1>{title}</h1>
        {action}
      </div>
      {filters}
    </header>
  );
}

function matchesAccept(file: File, accept?: string) {
  if (!accept) return true;
  const name = file.name.toLowerCase();
  const mime = file.type.toLowerCase();
  return accept
    .toLowerCase()
    .split(",")
    .some((entry) => {
      const type = entry.trim();
      if (type.startsWith(".")) return name.endsWith(type);
      if (type.endsWith("/*")) return mime.startsWith(type.slice(0, -1));
      return mime === type;
    });
}

export function FileDropzone({
  label,
  description,
  onFiles,
  accept,
  multiple = false,
  disabled,
}: {
  label: string;
  description?: string;
  onFiles: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  disabled?: boolean;
}) {
  const id = useId();
  const [error, setError] = useState("");

  function choose(files: File[]) {
    if (disabled || files.length === 0) return;
    if (!multiple && files.length > 1) {
      setError("Choose one file.");
    } else if (files.some((file) => !matchesAccept(file, accept))) {
      setError("Choose a supported file type.");
    } else {
      setError("");
      onFiles(files);
    }
  }

  return (
    <div
      className="oc-dropzone"
      aria-disabled={disabled || undefined}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        choose(Array.from(event.dataTransfer.files));
      }}
    >
      <FileUp aria-hidden="true" />
      <input
        id={id}
        className="sr-only"
        type="file"
        aria-describedby={description ? `${id}-description` : undefined}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => {
          choose(Array.from(event.currentTarget.files ?? []));
          event.currentTarget.value = "";
        }}
      />
      <label
        htmlFor={id}
        className="oc-button"
        data-disabled={disabled || undefined}
      >
        {label}
      </label>
      {description && <p id={`${id}-description`}>{description}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

export function Timeline({
  entries,
  label = "Timeline",
}: {
  entries: readonly {
    id: string;
    title: string;
    date: string;
    dateLabel: string;
    description?: ReactNode;
  }[];
  label?: string;
}) {
  return (
    <ol className="oc-timeline" aria-label={label}>
      {entries.map((entry) => (
        <li key={entry.id}>
          <time dateTime={entry.date}>{entry.dateLabel}</time>
          <h3>{entry.title}</h3>
          {entry.description}
        </li>
      ))}
    </ol>
  );
}

export function StatTile({
  label,
  value,
  source,
}: {
  label: string;
  value: ReactNode;
  source?: ReactNode;
}) {
  return (
    <div className="oc-card">
      <dl className="oc-stat">
        <dt>{label}</dt>
        <dd>{value}</dd>
      </dl>
      {source}
    </div>
  );
}

export type Citation = { label: string; location: string; href: string };
export function CitationChip({ label, location, href }: Citation) {
  return (
    <a href={href} className="oc-badge oc-citation">
      {label} · {location}
    </a>
  );
}

function Evidence({ citations }: { citations: readonly Citation[] }) {
  return (
    <ul className="oc-evidence" aria-label="Evidence">
      {citations.map((citation) => (
        <li key={`${citation.href}:${citation.location}`}>
          <CitationChip {...citation} />
        </li>
      ))}
    </ul>
  );
}

export function Draft({
  children,
  label = "Draft",
}: {
  children: ReactNode;
  label?: "Draft" | "Suggested";
}) {
  return (
    <div className="oc-card oc-draft">
      <Badge>{label}</Badge>
      {children}
    </div>
  );
}

export function ApprovalCard({
  title,
  effect,
  target,
  authority,
  evidence,
  onApprove,
  onEdit,
  onReject,
}: {
  title: string;
  effect: string;
  target: string;
  authority: string;
  evidence: readonly Citation[];
  onApprove: () => Promise<void> | void;
  onEdit: () => void;
  onReject: () => Promise<void> | void;
}) {
  const id = useId();
  return (
    <article className="oc-card oc-draft" aria-labelledby={id}>
      <Badge>Draft</Badge>
      <h3 id={id}>{title}</h3>
      <dl className="oc-facts">
        <dt>Effect</dt>
        <dd>{effect}</dd>
        <dt>Record</dt>
        <dd>{target}</dd>
        <dt>Authority</dt>
        <dd>{authority}</dd>
      </dl>
      <Evidence citations={evidence} />
      <div className="oc-actions">
        <ConfirmationDialog
          trigger={<Button variant="primary">Approve</Button>}
          title="Confirm approval"
          effect={`${effect} Record: ${target}. Authority: ${authority}.`}
          action="Approve action"
          onConfirm={onApprove}
        />
        <Button onClick={onEdit}>Edit</Button>
        <ConfirmationDialog
          trigger={<Button variant="quiet">Reject</Button>}
          title="Confirm rejection"
          effect={`Reject the proposed action for ${target}.`}
          action="Reject action"
          onConfirm={onReject}
        />
      </div>
    </article>
  );
}

export function FindingCard({
  title,
  severity,
  tone,
  evidence,
  deadline,
  nextStep,
  owner,
  onDismiss,
}: {
  title: string;
  severity: string;
  tone: Tone;
  evidence: readonly Citation[];
  deadline: { date: string; label: string };
  nextStep: string;
  owner: string;
  onDismiss: (reason: string) => Promise<void> | void;
}) {
  const id = useId();
  return (
    <article className="oc-card" aria-labelledby={id}>
      <StatusPill tone={tone}>{severity}</StatusPill>
      <h3 id={id}>{title}</h3>
      <Evidence citations={evidence} />
      <dl className="oc-facts">
        <dt>Deadline</dt>
        <dd>
          <time dateTime={deadline.date}>{deadline.label}</time>
        </dd>
        <dt>Proposed next step</dt>
        <dd>{nextStep}</dd>
        <dt>Owner</dt>
        <dd>{owner}</dd>
      </dl>
      <ConfirmationDialog
        trigger={<Button variant="quiet">Dismiss</Button>}
        title="Dismiss finding"
        effect={`Dismiss “${title}” and record the reason.`}
        action="Dismiss finding"
        reasonLabel="Reason for dismissal"
        onConfirm={onDismiss}
      />
    </article>
  );
}
