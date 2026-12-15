import { redirect } from "next/navigation";
import { PrivateEquityView } from "../../components/equity/private-equity-view";
import { getSessionUser } from "../../lib/auth/session";
import { openHoldings } from "./view";

export const runtime = "nodejs";

export default async function HoldingsPage() {
  if ((await getSessionUser())?.is_anonymous !== false) redirect("/sign-in");

  return (
    <main className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold">My holdings</h1>
      <PrivateEquityView
        pathname="/holdings"
        openAction={openHoldings}
        pending="Opening holdings…"
        unavailable="Holdings are temporarily unavailable. Reload the page to try again."
      />
    </main>
  );
}
