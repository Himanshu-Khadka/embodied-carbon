import type { Metadata } from "next";
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-500.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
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
