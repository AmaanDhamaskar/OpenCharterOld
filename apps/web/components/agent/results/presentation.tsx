import type { ReactNode } from "react";
import type { AssistantCitationLocator, OpenCitation } from "./result-types";

const civilDateFormat = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: "UTC",
});

const visibleCharacter =
  /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Control}\u2800]/u;

export function hasVisibleText(value: string): boolean {
  return visibleCharacter.test(value);
}

export function CivilDate({ date }: { date: string }) {
  return <time dateTime={date}>{civilDateFormat.format(new Date(date))}</time>;
}

export function UtcTime({ timestamp }: { timestamp: string }) {
  const label = timestamp.replace("T", " ").replace(/(?:Z|\+00:00)$/u, " UTC");
  return <time dateTime={timestamp}>{label}</time>;
}

export function groupDigits(value: string): string {
  return value.split("/").map(groupDecimal).join("/");
}

function groupDecimal(value: string): string {
  const [integer, fraction] = value.split(".");
  const grouped = integer.replace(/\B(?=(?:\d{3})+(?!\d))/gu, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

export function CitationControl({
  locator,
  onOpenCitation,
  children,
}: {
  locator: AssistantCitationLocator;
  onOpenCitation?: OpenCitation;
  children: ReactNode;
}) {
  if (!onOpenCitation) return <span className="oc-badge">{children}</span>;

  // The caller authorizes the exact typed locator in the destination.
  return (
    <button
      type="button"
      className="oc-badge oc-citation cursor-pointer text-left"
      onClick={() => onOpenCitation(locator)}
    >
      {children}
    </button>
  );
}
