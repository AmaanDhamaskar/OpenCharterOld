import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "OpenCharter",
  description: "Company records and governance",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  // The document policy persists through client navigation, including sign-out to sign-in.
  await connection();

  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
