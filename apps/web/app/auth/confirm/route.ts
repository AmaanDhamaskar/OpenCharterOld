import { z } from "zod";
import { getPendingInvitation } from "../../../lib/auth/invitation-token";
import { createSessionClient } from "../../../lib/auth/supabase";

const codeSchema = z
  .string()
  .min(1)
  .max(1024)
  .regex(/^[a-zA-Z0-9_-]+$/u);

function redirect(location: string) {
  return new Response(null, {
    status: 303,
    headers: {
      Location: location,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}

export async function GET(request: Request) {
  const code = codeSchema.safeParse(
    new URL(request.url).searchParams.get("code"),
  );
  const client = await createSessionClient();
  if (!code.success || !client) return redirect("/sign-in?notice=link");
  const { error } = await client.auth.exchangeCodeForSession(code.data);
  if (error) return redirect("/sign-in?notice=link");
  return redirect((await getPendingInvitation()) ? "/auth/invitation" : "/");
}
