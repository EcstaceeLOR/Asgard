import Link from "next/link";
import { ArrowLeft, CircleDashed } from "lucide-react";
import { AppShell } from "../navigation";

const labels: Record<string, string> = {
  payments: "Payments",
  reservations: "Reservations",
  approvals: "Approvals",
  activity: "Activity",
  reports: "Reports",
  settings: "Settings",
};

export default function FutureSurface({ params }: { params: { section: string } }) {
  const label = labels[params.section] || "Treasury surface";
  return <AppShell><div className="panel panel-pad" style={{ maxWidth: 720, margin: "12vh auto" }}><CircleDashed size={34} color="#b98cff" style={{ marginBottom: 18 }} /><div className="eyebrow">Asgard / {label}</div><h1 style={{ marginTop: 8 }}>{label} is connected next</h1><p className="subtitle" style={{ maxWidth: 560, lineHeight: 1.7 }}>This navigation surface is intentionally empty until its workflow issue is implemented. Asgard will not display illustrative transactions or pretend that an action is available before the API supports it.</p><Link href="/" className="button" style={{ marginTop: 24 }}><ArrowLeft size={16} />Back to overview</Link></div></AppShell>;
}
