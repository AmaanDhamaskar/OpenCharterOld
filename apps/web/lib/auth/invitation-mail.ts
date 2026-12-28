import "server-only";
import { createTransport, type SMTPTransportOptions } from "nodemailer";
import { z } from "zod";
import { appOrigin } from "./config";

const smtpConfig = z.object({
  host: z.string().trim().min(1),
  port: z.coerce.number().int().min(1).max(65535),
  from: z.email(),
  user: z.string().optional(),
  password: z.string().optional(),
});

export function invitationMailer() {
  const origin = appOrigin();
  const config = smtpConfig.safeParse({
    host: process.env.SMTP_HOST,
    port: process.env.SMTP_PORT || 587,
    from: process.env.SMTP_FROM,
    user: process.env.SMTP_USER,
    password: process.env.SMTP_PASSWORD,
  });
  if (!origin || !config.success) return null;
  const { host, port, from, user, password } = config.data;
  if (Boolean(user) !== Boolean(password)) return null;

  const options: SMTPTransportOptions = {
    host,
    port,
    secure: port === 465,
    requireTLS:
      port !== 465 && !["127.0.0.1", "::1", "localhost"].includes(host),
    auth: user && password ? { user, pass: password } : undefined,
    disableFileAccess: true,
    disableUrlAccess: true,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 10_000,
  };
  const transport = createTransport(options);

  return (recipient: string, companyName: string, token: string) => {
    const link = new URL("/auth/invitation/open", origin);
    link.hash = token;
    return transport.sendMail({
      from,
      to: recipient,
      subject: "OpenCharter company invitation",
      text: `You have been invited to join ${companyName} on OpenCharter. This invitation expires in 7 days.\n\n${link.href}\n\nOpen the link and sign in with the invited email address to accept.`,
    });
  };
}
