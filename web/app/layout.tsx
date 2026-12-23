import type { Metadata } from "next";
import "./globals.css";
import "@fontsource-variable/dm-sans";
import "@fontsource-variable/plus-jakarta-sans";
import { WalletProvider } from "../lib/wallet";

export const metadata: Metadata = {
  title: "Asgard | Treasury Intelligence",
  description: "Commitment-aware treasury control for Stellar",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body><WalletProvider>{children}</WalletProvider></body>
    </html>
  );
}
