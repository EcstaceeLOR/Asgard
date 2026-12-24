import type { Metadata, Viewport } from "next";
import { WorkspaceProvider } from "../lib/workspace";
import "./globals.css";

export const metadata: Metadata = {
  title: "Asgard · The right budget for every payment",
  description: "Asgard picks the right budget for each stablecoin payment, holds the money on Stellar, and pays once your financial manager approves.",
  applicationName: "Asgard",
  icons: {
    icon: "/icon.png",
  },
};

export const viewport: Viewport = {
  themeColor: "#090817",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <WorkspaceProvider>{children}</WorkspaceProvider>
      </body>
    </html>
  );
}
