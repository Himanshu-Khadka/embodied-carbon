import type { Metadata } from "next";
// Barlow and IBM Plex Mono (SIL Open Font License: free for commercial use), bundled so the CSP can stay font-src 'self'
import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-400-italic.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow-semi-condensed/latin-500.css";
import "@fontsource/barlow-semi-condensed/latin-600.css";
import "@fontsource/barlow-semi-condensed/latin-700.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import "@fontsource/ibm-plex-mono/latin-500.css";
import "./globals.css";

// Pages sit behind the login gate, so the host's cache must not keep a copy.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Carbon Ledger",
  description: "Upload a residential drawing set. Get material quantities and A1–A3 embodied carbon by part and material.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
