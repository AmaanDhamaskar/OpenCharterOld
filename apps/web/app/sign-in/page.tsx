import { redirect } from "next/navigation";
import { getPendingInvitation } from "../../lib/auth/invitation-token";
import { getSessionUser } from "../../lib/auth/session";
import styles from "../../lib/auth/auth.module.css";
import { sendMagicLink, signInWithPassword } from "./actions";

const notices = {
  password: "Could not sign in. Check your email address and password.",
  email:
    "Could not request a sign-in link. Check your email address and try again.",
  sent: "If this address can sign in, a link will arrive shortly. Open it in this browser.",
  link: "This sign-in link is unavailable. Request a new link and open it in this browser.",
};

export default async function SignInPage({
  searchParams,
}: PageProps<"/sign-in">) {
  const invitation = await getPendingInvitation();
  if (await getSessionUser()) redirect(invitation ? "/auth/invitation" : "/");
  const { notice } = await searchParams;
  const message =
    typeof notice === "string" && Object.hasOwn(notices, notice)
      ? notices[notice as keyof typeof notices]
      : null;

  return (
    <main className={styles.viewport}>
      <section className={styles.panel} aria-labelledby="sign-in-heading">
        <p className={styles.note}>OpenCharter</p>
        <h1 id="sign-in-heading">Sign in</h1>
        {invitation && (
          <p>Use the email address that received the company invitation.</p>
        )}
        {message && <p role="status">{message}</p>}
        <form action={signInWithPassword} aria-label="Password sign-in">
          <label className={styles.field}>
            Email address
            <input
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
            />
          </label>
          <label className={styles.field}>
            Password
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              maxLength={1024}
              required
            />
          </label>
          <button className={styles.primary} type="submit">
            Sign in with password
          </button>
        </form>
        <form action={sendMagicLink} aria-label="Email link sign-in">
          <label className={styles.field}>
            Email address for a sign-in link
            <input
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              required
            />
          </label>
          <button type="submit">Email me a sign-in link</button>
        </form>
      </section>
    </main>
  );
}
