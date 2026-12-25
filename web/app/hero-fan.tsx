"use client";

import { useEffect, useRef } from "react";
import { Check, Layers3, LockKeyhole, MessageSquareText, Wallet } from "lucide-react";

const stages = [
  { label: "Asked for", icon: MessageSquareText },
  { label: "Budget found", icon: Layers3 },
  { label: "Money held", icon: LockKeyhole },
  { label: "Approved", icon: Wallet },
];
const paid = ["120", "85", "2,000", "40"];

/** How far the page scrolls, in pixels, while the side cards tuck in behind the main one. */
const TUCK_DISTANCE = 300;

/** Two cards fan out from behind the main card, and tuck back in as the page scrolls. */
export function HeroFan({ children }: { children: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = element.getBoundingClientRect().top;
      const start = Math.min(top + window.scrollY, window.innerHeight * 0.4);
      const open = Math.min(1, Math.max(0, (top - start + TUCK_DISTANCE) / TUCK_DISTANCE));
      element.style.setProperty("--fan", open.toFixed(3));
    };
    const onScroll = () => { frame ||= window.requestAnimationFrame(update); };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      element.style.setProperty("--fan", "1");
      return;
    }
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <div className="lp-fan" ref={root}>
      <div className="lp-fan-card lp-fan-left" aria-hidden="true">
        {stages.map(({ label, icon: Icon }) => <p key={label}><span><Icon size={18} /></span>{label}</p>)}
      </div>
      <div className="lp-fan-card lp-fan-right" aria-hidden="true">
        {paid.map((amount) => <p key={amount}>{amount} USDC<span><Check size={18} strokeWidth={3} /></span></p>)}
      </div>
      {children}
    </div>
  );
}
