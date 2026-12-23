import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Asgard | Treasury Intelligence",
  description: "Commitment-aware treasury control for Stellar",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
