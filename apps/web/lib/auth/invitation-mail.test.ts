// SPDX-License-Identifier: AGPL-3.0-or-later

import type { SendMailOptions, SMTPTransportOptions } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invitationMailer } from "./invitation-mail";

const { createTransport, sendMail } = vi.hoisted(() => {
  const sendMail = vi.fn<(message: SendMailOptions) => Promise<void>>();
  return {
    createTransport: vi.fn<
      (options: SMTPTransportOptions) => { sendMail: typeof sendMail }
    >(() => ({ sendMail })),
    sendMail,
  };
});

vi.mock("server-only", () => ({}));
vi.mock("nodemailer", () => ({ createTransport }));

describe("company invitation SMTP profile", () => {
  beforeEach(() => {
    vi.stubEnv("APP_URL", "https://charter.example");
    vi.stubEnv("SMTP_HOST", " relay.example ");
    vi.stubEnv("SMTP_PORT", undefined);
    vi.stubEnv("SMTP_FROM", "sender@example.test");
    vi.stubEnv("SMTP_USER", undefined);
    vi.stubEnv("SMTP_PASSWORD", undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
    sendMail.mockReset();
  });

  it("uses STARTTLS and sends the original link to one mailbox", async () => {
    const recipient = "invitee@example.test";
    const token = "synthetic-invitation-token";
    const company = "Fictional Company";
    await invitationMailer()?.(recipient, company, token);

    expect(createTransport).toHaveBeenCalledTimes(1);
    expect(createTransport).toHaveBeenCalledWith({
      host: "relay.example",
      port: 587,
      secure: false,
      requireTLS: true,
      auth: undefined,
      disableFileAccess: true,
      disableUrlAccess: true,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
    });

    const message = sendMail.mock.calls[0]?.[0];
    const link = new URL("/auth/invitation/open", "https://charter.example");
    link.hash = token;
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(message?.from === "sender@example.test").toBe(true);
    expect(message?.to === recipient).toBe(true);
    expect(message?.cc === undefined && message?.bcc === undefined).toBe(true);
    expect(message?.subject === "OpenCharter company invitation").toBe(true);
    expect(
      message?.text ===
        `You have been invited to join ${company} on OpenCharter. This invitation expires in 7 days.\n\n${link.href}\n\nOpen the link and sign in with the invited email address to accept.`,
    ).toBe(true);
  });

  it("uses implicit TLS on port 465 with paired SMTP credentials", () => {
    vi.stubEnv("SMTP_PORT", "465");
    vi.stubEnv("SMTP_USER", "fixture-user");
    vi.stubEnv("SMTP_PASSWORD", "fixture-password");
    expect(invitationMailer() !== null).toBe(true);

    const options = createTransport.mock.calls[0]?.[0];
    expect(options?.port).toBe(465);
    expect(options?.secure).toBe(true);
    expect(options?.requireTLS).toBe(false);
    expect(options?.auth?.user === "fixture-user").toBe(true);
    expect(options?.auth?.pass === "fixture-password").toBe(true);
  });

  it.each(["127.0.0.1", "::1", "localhost"])(
    "allows the loopback SMTP fixture at %s",
    (host) => {
      vi.stubEnv("SMTP_HOST", host);
      vi.stubEnv("SMTP_PORT", "2525");
      expect(invitationMailer() !== null).toBe(true);
      const options = createTransport.mock.calls[0]?.[0];
      expect(options?.secure).toBe(false);
      expect(options?.requireTLS).toBe(false);
    },
  );

  it.each([
    ["APP_URL", "http://charter.example"],
    ["SMTP_HOST", " "],
    ["SMTP_PORT", "65536"],
    ["SMTP_FROM", "Fixture <sender@example.test>"],
    ["SMTP_USER", "fixture-user"],
    ["SMTP_PASSWORD", "fixture-password"],
  ])("refuses invalid or incomplete %s settings", (key, value) => {
    vi.stubEnv(key, value);
    expect(invitationMailer()).toBeNull();
    expect(createTransport).not.toHaveBeenCalled();
  });

  it("propagates failure to the action without resending", async () => {
    const error = new Error("Synthetic SMTP failure.");
    sendMail.mockRejectedValueOnce(error);
    const sending = invitationMailer()?.(
      "invitee@example.test",
      "Fictional Company",
      "synthetic-invitation-token",
    );
    expect(await sending?.catch((failure: unknown) => failure === error)).toBe(
      true,
    );
    expect(sendMail).toHaveBeenCalledTimes(1);
  });
});
