import { redirect } from "next/navigation";
import { HolderMappingError } from "../../lib/equity/holder-mapping-transport";
import { readHolderView } from "../../lib/equity/holder-view";
import { HolderPositions } from "./positions";

export const runtime = "nodejs";

export default async function HoldingsPage() {
  let view: Awaited<ReturnType<typeof readHolderView>> | undefined;
  let message = "";
  try {
    view = await readHolderView();
  } catch (error) {
    if (
      error instanceof HolderMappingError &&
      error.code === "unauthenticated"
    ) {
      redirect("/sign-in");
    }
    message =
      error instanceof HolderMappingError && error.code === "forbidden"
        ? "Holder access is unavailable for your account in the current company."
        : "Holdings are temporarily unavailable. Reload the page to try again.";
  }

  return (
    <main className="mx-auto max-w-5xl space-y-8 px-4 py-8 sm:px-8">
      <h1 className="text-2xl font-semibold">My holdings</h1>
      {view ? (
        <>
          <HolderPositions positions={view.positions} />
          <section aria-labelledby="holder-documents" className="space-y-3">
            <h2 className="text-xl font-semibold" id="holder-documents">
              Documents
            </h2>
            {view.choices === null ? (
              <p>
                Documents are temporarily unavailable. Reload the page to try
                again.
              </p>
            ) : view.choices.length === 0 ? (
              <p>No holder documents are available.</p>
            ) : (
              <ul className="space-y-2">
                {view.choices.map((choice, index) => (
                  <li key={choice}>
                    <form action="/api/holder/instrument" method="post">
                      <button
                        className="rounded-md border border-outline px-3 py-2 font-semibold hover:bg-surface-sunken focus-visible:outline-2"
                        name="choice"
                        type="submit"
                        value={choice}
                      >
                        Download document {index + 1}
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : (
        <p>{message}</p>
      )}
    </main>
  );
}
