import type { Metadata, Viewport } from "next";
import { Inter, Plus_Jakarta_Sans } from "next/font/google";
import { WorkspaceProvider } from "../lib/workspace";
import { PageTransitions } from "./page-transitions";
import "./globals.css";

const body = Inter({ subsets: ["latin"], display: "swap", variable: "--font-inter" });
const display = Plus_Jakarta_Sans({ subsets: ["latin"], display: "swap", variable: "--font-jakarta" });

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
    <html lang="en" className={`${body.variable} ${display.variable}`}>
      <body>
        <PageTransitions />
        <WorkspaceProvider>{children}</WorkspaceProvider>
      </body>
    </html>
  );
}
