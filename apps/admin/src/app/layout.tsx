import type { Metadata } from "next";
import { connection } from "next/server";
import { StyleNonce } from "@/components/security/style-nonce";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "SkillSphere Admin", template: "%s · SkillSphere Admin" },
  description: "SkillSphere administration",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function RootLayout({ children }: LayoutProps<"/">) {
  // Render every page per request, so each one gets the fresh CSP nonce set
  // in src/proxy.ts (a page built ahead of time can't carry a nonce).
  await connection();
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        {/* Lets the dialogs' scroll-lock style use this page's nonce. */}
        <StyleNonce />
        {children}
      </body>
    </html>
  );
}
