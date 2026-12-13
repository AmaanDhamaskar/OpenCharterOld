import { PageHeader, Skeleton } from "@opencharter/ui";

export default function LoadingVault() {
  return (
    <div role="status">
      <PageHeader title="Loading documents" />
      <div className="grid gap-3">
        <Skeleton className="h-10 max-w-md" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
    </div>
  );
}
