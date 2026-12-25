"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Bot, Check, LockKeyhole, MessageSquareText, Pause, Play, ShieldX, Wallet, X } from "lucide-react";

const SCENE_MS = 4800;

const scenes = [
  {
    label: "Ask in plain words",
    icon: MessageSquareText,
    view: (
      <>
        <p className="sc-bubble"><span className="sc-type">Pay Dev Freelance 2,000 USDC</span><span className="sc-type sc-type-2">for the Alpha website</span></p>
        <p className="sc-result sc-in" style={{ animationDelay: "2.3s" }}><Check size={17} strokeWidth={3} aria-hidden="true" />Budget found: Project Alpha</p>
      </>
    ),
  },
  {
    label: "Hold the money",
    icon: LockKeyhole,
    view: (
      <>
        <p className="sc-caption">Free to spend in Project Alpha</p>
        <p className="sc-number"><span className="sc-old" aria-hidden="true">20,000</span><span className="sc-new">18,000</span> <small>USDC</small></p>
        <div className="sc-bar" aria-hidden="true"><i /></div>
        <p className="sc-result sc-amber sc-in" style={{ animationDelay: "2s" }}><LockKeyhole size={16} aria-hidden="true" />2,000 held, so nobody else can promise it</p>
      </>
    ),
  },
  {
    label: "Approve with your wallet",
    icon: Wallet,
    view: (
      <>
        <p className="sc-caption">Dev Freelance · Project Alpha</p>
        <p className="sc-number">2,000 <small>USDC</small></p>
        <p className="sc-button"><span className="sc-before" aria-hidden="true">Approve payment</span><span className="sc-after"><Check size={18} strokeWidth={3} aria-hidden="true" />Approved and sent</span></p>
      </>
    ),
  },
  {
    label: "Let the agent pay small ones",
    icon: Bot,
    view: (
      <>
        <p className="sc-caption">Limit signed by the financial manager</p>
        <p className="sc-number">500 <small>USDC a payment</small></p>
        <p className="sc-row sc-in" style={{ animationDelay: "0.8s" }}><Check size={16} strokeWidth={3} aria-hidden="true" />Cloud Stack, 85 USDC <strong>Paid</strong></p>
        <p className="sc-row sc-wait sc-in" style={{ animationDelay: "1.9s" }}><Wallet size={16} aria-hidden="true" />Pixel Hub, 900 USDC <strong>Needs approval</strong></p>
      </>
    ),
  },
  {
    label: "Stop the wrong payment",
    icon: ShieldX,
    view: (
      <>
        <p className="sc-caption">Supplier invoice, charged to Payroll Reserve</p>
        <p className="sc-number sc-shake">900 <small>USDC</small></p>
        <p className="sc-result sc-rose sc-in" style={{ animationDelay: "1.5s" }}><X size={17} strokeWidth={3} aria-hidden="true" />Refused. Payroll only pays salaries and benefits</p>
      </>
    ),
  },
];

/** A row of short examples that plays by itself while it is on screen. It can be paused, swiped or picked from. */
export function Showcase() {
  const track = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);

  const show = useCallback((index: number) => {
    const row = track.current;
    const card = row?.children[index] as HTMLElement | undefined;
    if (!row || !card) return;
    setActive(index);
    row.scrollTo({ left: card.offsetLeft - (row.clientWidth - card.clientWidth) / 2, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const row = track.current;
    if (!row) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setPlaying(false);
    const observer = new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)), { threshold: 0.5 });
    observer.observe(row);

    // After a swipe settles, the card nearest the middle becomes the active one.
    let timer = 0;
    const onScroll = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const middle = row.scrollLeft + row.clientWidth / 2;
        const distances = Array.from(row.children, (child) => {
          const card = child as HTMLElement;
          return Math.abs(card.offsetLeft + card.clientWidth / 2 - middle);
        });
        setActive(distances.indexOf(Math.min(...distances)));
      }, 120);
    };
    row.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      row.removeEventListener("scroll", onScroll);
    };
  }, []);

  useEffect(() => {
    if (!playing || !visible) return;
    const timer = window.setTimeout(() => show((active + 1) % scenes.length), SCENE_MS);
    return () => window.clearTimeout(timer);
  }, [active, playing, visible, show]);

  return (
    <section className="lp-section lp-showcase">
      <div className="lp-showcase-head">
        <h2>See what you can do with Asgard</h2>
        <button type="button" onClick={() => setPlaying((value) => !value)} aria-label={playing ? "Pause the examples" : "Play the examples"}>
          {playing ? <Pause size={18} fill="currentColor" aria-hidden="true" /> : <Play size={18} fill="currentColor" aria-hidden="true" />}
        </button>
      </div>
      <ul className="lp-track" ref={track} tabIndex={0} aria-label="Examples of what Asgard does" onPointerDown={() => setPlaying(false)}>
        {scenes.map(({ label, icon: Icon, view }, index) => (
          <li key={label} className={index === active && visible ? "active" : undefined}>
            <div className="lp-scene">{view}</div>
            <button type="button" className="lp-scene-label" onClick={() => show(index)}><span><Icon size={17} aria-hidden="true" /></span>{label}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
