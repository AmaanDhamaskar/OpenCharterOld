import { Badge } from "@opencharter/ui";
import type { VaultFolder } from "../../../lib/vault/paths";

export const folderLabels = {
  formation: "Formation",
  equity: "Equity",
  financings: "Financings",
  governance: "Governance",
  contracts: "Contracts",
  ip: "IP",
  compliance: "Compliance",
  tax: "Tax",
  audit: "Audit",
  fundraising: "Fundraising",
} satisfies Record<VaultFolder, string>;

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export function VaultDate({ value }: { value: string }) {
  return (
    <time dateTime={value} className="tabular-nums">
      {dateFormat.format(new Date(value))}
    </time>
  );
}

export function VaultLabels({
  privileged,
  tags,
}: {
  privileged: boolean;
  tags: string[];
}) {
  if (!privileged && !tags.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {privileged && <Badge>Privileged</Badge>}
      {tags.length > 0 && (
        <ul
          role="list"
          aria-label="Tags"
          className="flex min-w-0 flex-wrap gap-2"
        >
          {tags.map((tag) => (
            <li key={tag}>
              <Badge>
                <bdi className="wrap-anywhere">{tag}</bdi>
              </Badge>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
