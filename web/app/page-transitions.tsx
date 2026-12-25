"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect } from "react";

type TransitionDocument = Document & { startViewTransition?: (update: () => Promise<void>) => unknown };

/** The browser holds the old page on screen until the new one is ready, but never longer than this. */
const LONGEST_WAIT_MS = 800;
let pageIsReady: (() => void) | null = null;

/** Opens a page with a transition. Browsers without support, and people who prefer less motion, get a normal change. */
export function useNavigate(): (href: string) => void {
  const router = useRouter();
  return useCallback((href: string) => {
    const page = document as TransitionDocument;
    if (!page.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      router.push(href);
      return;
    }
    page.startViewTransition(() => new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, LONGEST_WAIT_MS);
      pageIsReady = () => {
        window.clearTimeout(timer);
        resolve();
      };
      router.push(href);
    }));
  }, [router]);
}

/** Gives every link between pages a transition, so no page has to ask for one. */
export function PageTransitions() {
  const pathname = usePathname();
  const navigate = useNavigate();

  useEffect(() => {
    pageIsReady?.();
    pageIsReady = null;
  }, [pathname]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || url.pathname === window.location.pathname) return;
      // Next's own link sees this and leaves the page change to us.
      event.preventDefault();
      navigate(`${url.pathname}${url.search}${url.hash}`);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [navigate]);

  return null;
}
