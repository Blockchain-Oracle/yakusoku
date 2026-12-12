"use client";

// Time that moves on its own: a countdown in words that ticks each second, and a page refresh when
// it reaches zero, so a notice ending or a window closing shows its next step without a reload.

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

function useNow(every = 1000) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

/** "4 min 12 s", "2 h 5 min", "3 days 4 h". */
export function span(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, "0")} s`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h ${m % 60} min`;
  return `${Math.floor(h / 24)} days ${h % 24} h`;
}

/** Time left until `to`, ticking; once past it says `done` and refreshes the page once. */
export function Left({ to, done = "now", refresh = true, repeat = false, prefix = "", className }: { to: number; done?: string; refresh?: boolean; repeat?: boolean; prefix?: string; className?: string }) {
  const now = useNow();
  const router = useRouter();
  const fired = useRef(false);
  const past = now !== null && now >= to;
  useEffect(() => {
    if (past && refresh && repeat) {
      const timer = setInterval(() => {
        if (document.visibilityState==="visible") router.refresh();
      }, 12_000);
      return () => clearInterval(timer);
    }
    if (past && refresh && !fired.current) {
      fired.current = true;
      // A block or two later the chain has caught up with the clock.
      const id = setTimeout(() => router.refresh(), 4_000);
      return () => clearTimeout(id);
    }
  }, [past, refresh, repeat, router]);
  return (
    <span suppressHydrationWarning className={className} role="timer">
      {now === null ? "…" : past ? done : `${prefix}${span(to - now)}`}
    </span>
  );
}
