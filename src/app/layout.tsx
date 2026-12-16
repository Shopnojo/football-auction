import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DraftLedger — Football Auction",
  description: "A private football auction room with squad and purse controls.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
