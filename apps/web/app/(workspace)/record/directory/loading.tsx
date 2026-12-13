import { PageHeader, Skeleton } from "@opencharter/ui";

export default function LoadingDirectory() {
  return (
    <div className="grid gap-6">
      <PageHeader title="Directory" />
      <div role="status" className="grid gap-3">
        <span className="sr-only">Loading directory</span>
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-32 max-w-xl" />
        <Skeleton className="h-48" />
      </div>
    </div>
  );
}
