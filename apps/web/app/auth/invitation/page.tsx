import { redirect } from "next/navigation";
import Link from "next/link";
import { getPendingInvitation } from "../../../lib/auth/invitation-token";
import { getSessionUser } from "../../../lib/auth/session";
import styles from "../../../lib/auth/auth.module.css";
import { acceptInvitation, switchInvitationAccount } from "./actions";

export default async function InvitationPage({
  searchParams,
}: PageProps<"/auth/invitation">) {
  const { notice } = await searchParams;
  const invitation = await getPendingInvitation();
  const user = invitation ? await getSessionUser() : null;
  if (invitation && !user) redirect("/sign-in");

  return (
    <main className={styles.viewport}>
      <section className={styles.panel} aria-labelledby="invitation-heading">
        <h1 id="invitation-heading">Company invitation</h1>
        {notice === "invalid" && (
          <p role="status">
            This invitation is unavailable for this email address. Check the
            invitation and sign-in address, or ask a company admin for a new
            link.
          </p>
        )}
        {user ? (
          <>
            <p>Accept the invitation to join the company using {user.email}.</p>
            <form action={acceptInvitation}>
              <button className={styles.primary} type="submit">
                Accept invitation
              </button>
            </form>
            <form action={switchInvitationAccount}>
              <button type="submit">Sign in with a different email</button>
            </form>
          </>
        ) : (
          <>
            {notice !== "invalid" && (
              <p>Open the invitation from your email to continue.</p>
            )}
            <Link href="/sign-in">Go to sign in</Link>
          </>
        )}
      </section>
    </main>
  );
}
