"use client";

import { openInvitation } from "./actions";
import styles from "../../../lib/auth/auth.module.css";

export function OpenInvitationForm() {
  async function submit(form: FormData) {
    form.set("token", window.location.hash.slice(1));
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname,
    );
    await openInvitation(form);
  }

  return (
    <form action={submit}>
      <button className={styles.primary} type="submit">
        Continue with invitation
      </button>
    </form>
  );
}
