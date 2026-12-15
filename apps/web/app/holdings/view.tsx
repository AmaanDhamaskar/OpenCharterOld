"use server";

import Link from "next/link";
import { HolderMappingError } from "../../lib/equity/holder-mapping-transport";
import { readHolderView } from "../../lib/equity/holder-view";
import { allowsPrivateViewOpen } from "../../lib/equity/private-view-request";
import { HolderPositions } from "./positions";

export async function openHoldings() {
  if (!(await allowsPrivateViewOpen())) return null;

  let view: Awaited<ReturnType<typeof readHolderView>>;
  try {
    view = await readHolderView();
  } catch (error) {
    if (!(error instanceof HolderMappingError)) return null;
    if (error.code === "unauthenticated") {
      return (
        <p role="status">
          <Link href="/sign-in" prefetch={false} className="underline">
            Sign in
          </Link>{" "}
          to view your holdings.
        </p>
      );
    }
    if (error.code === "forbidden") {
      return (
        <p role="status">
          Holder access is unavailable for your account in the current company.
        </p>
      );
    }
    return null;
  }

  return (
    <>
      <HolderPositions positions={view.positions} />
      <section aria-labelledby="holder-documents" className="space-y-3">
        <h2 className="text-xl font-semibold" id="holder-documents">
          Documents
        </h2>
        {view.choices === null ? (
          <p>
            Documents are temporarily unavailable. Reload the page to try again.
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
  );
}
