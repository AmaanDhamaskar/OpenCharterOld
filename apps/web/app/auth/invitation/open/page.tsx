import Link from "next/link";
import styles from "../../../../lib/auth/auth.module.css";
import { OpenInvitationForm } from "../open-invitation-form";

export default function OpenInvitationPage() {
  return (
    <main className={styles.viewport}>
      <section
        className={styles.panel}
        aria-labelledby="open-invitation-heading"
      >
        <h1 id="open-invitation-heading">Company invitation</h1>
        <p>
          Continue and sign in with the email address that received the
          invitation.
        </p>
        <OpenInvitationForm />
        <Link href="/sign-in">Go to sign in</Link>
      </section>
    </main>
  );
}
