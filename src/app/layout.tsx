import type { Metadata } from "next";
import "./globals.css";
import "./splash.css";
import DraftLedgerSplash from "@/components/draftledger-splash";

export const metadata: Metadata = {
  title: "DraftLedger — Football Auction",
  description: "A private football auction room with squad and purse controls.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        {children}
        <DraftLedgerSplash />
      </body>
    </html>
  );
}
