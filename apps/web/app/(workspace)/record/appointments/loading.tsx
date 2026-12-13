import { PageHeader, Skeleton } from "@opencharter/ui";

export default function LoadingAppointments() {
  return (
    <div className="grid gap-5">
      <PageHeader title="Leadership history" />
      <div role="status" className="grid gap-3">
        <span className="sr-only">Loading appointments</span>
        <Skeleton className="h-24" />
        <Skeleton className="h-24" />
      </div>
    </div>
  );
}
