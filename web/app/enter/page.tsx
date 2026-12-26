import type { Metadata } from "next";
import { EnterWorkspace } from "./enter";

export const metadata: Metadata = { title: "Choose a workspace · Asgard" };

export default function EnterPage() {
  return <EnterWorkspace />;
}
