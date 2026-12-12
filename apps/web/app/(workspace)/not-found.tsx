import { PageHeader } from "@opencharter/ui";
import Link from "next/link";

export default function WorkspaceNotFound() {
  return (
    <>
      <PageHeader title="Page unavailable" />
      <p className="mb-4 text-text-secondary">
        Open a page from your workspace navigation.
      </p>
      <Link href="/inbox" className="oc-button" data-variant="primary">
        Open inbox
      </Link>
    </>
  );
}
