import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";
import { AppShell } from "./navigation";

export default function NotFound() {
  return (
    <AppShell>
      <div className="panel panel-pad not-found-card">
        <Compass size={32} aria-hidden="true" />
        <div className="eyebrow">404 · Page not found</div>
        <h1>We could not find that page</h1>
        <p className="subtitle">The link you followed may be old or wrong. Go back to your overview.</p>
        <Link href="/dashboard" className="btn btn-primary"><ArrowLeft size={16} aria-hidden="true" />Back to overview</Link>
      </div>
    </AppShell>
  );
}
