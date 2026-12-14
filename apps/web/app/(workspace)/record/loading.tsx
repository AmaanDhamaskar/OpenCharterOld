import { PageHeader, Skeleton } from "@opencharter/ui";

export default function LoadingCompanyRecord() {
  return (
    <div className="grid gap-5">
      <PageHeader title="Company record" />
      <div role="status" className="grid gap-3">
        <span className="sr-only">Loading company record</span>
        <Skeleton className="h-10 max-w-sm" />
        <Skeleton className="h-36" />
      </div>
    </div>
  );
}
