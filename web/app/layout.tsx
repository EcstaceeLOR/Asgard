import type { Metadata, Viewport } from "next";
import { WorkspaceProvider } from "../lib/workspace";
import "./globals.css";

export const metadata: Metadata = {
  title: "Asgard · Treasury made simple",
  description: "Simple money control for Stellar. Set budgets, check payments, approve with care, and see where money goes.",
  applicationName: "Asgard",
  icons: {
    icon: "/icon.svg",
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
