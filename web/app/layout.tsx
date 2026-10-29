import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Embodied Carbon Takeoff",
  description: "Read a residential drawing set, get material quantities and A1-A3 embodied carbon.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
