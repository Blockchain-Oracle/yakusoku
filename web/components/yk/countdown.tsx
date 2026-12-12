"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Matrix, digits } from "@/components/ui/matrix";

/* LED dot-matrix countdown (unlumen/matrix digits), inked to the page. Stops at zero. */
export function Countdown({ to, label, size = 4, from, refresh }: { to: string; label: string; size?: number; from?: number; refresh?: boolean }) {
  const router = useRouter();
  const fired = useRef(false);
  const target = new Date(to).getTime();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  // Before hydration show the server's moment (or a fixed value) so server and client agree.
  const left = Math.max(0, now === null ? (from !== undefined ? target - from : 2 * 86400_000 + 4 * 3600_000 + 12 * 60_000 + 9_000) : target - now);
  // At zero the window has closed: refresh once, a block later, so the page shows its next step.
  useEffect(() => {
    if (!refresh || now === null || left > 0 || fired.current) return;
    fired.current = true;
    const id = setTimeout(() => router.refresh(), 4_000);
    return () => clearTimeout(id);
  }, [refresh, now, left, router]);
  const d = Math.floor(left / 86400_000);
  const h = Math.floor((left % 86400_000) / 3600_000);
  const m = Math.floor((left % 3600_000) / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  // Days and hours show only while they count something: a 10-minute window reads MIN SEC, and fits 320 px.
  const groups: [string, string][] = [
    ...(d > 0 ? [[String(d).padStart(2, "0"), "days"] as [string, string]] : []),
    ...(d > 0 || h > 0 ? [[String(h).padStart(2, "0"), "hours"] as [string, string]] : []),
    [String(m).padStart(2, "0"), "min"],
    [String(s).padStart(2, "0"), "sec"],
  ];
  return (
    <div role="timer" aria-label={`${label}: ${d} days ${h} hours ${m} minutes`}>
      <div className="flex items-end gap-3 sm:gap-4">
        {groups.map(([v, unit]) => (
          <div key={unit} className="flex flex-col gap-1.5">
            <div className="flex gap-[3px]">
              {v.split("").map((ch, i) => (
                <Matrix
                  key={i}
                  rows={7}
                  cols={5}
                  pattern={digits[Number(ch)]}
                  size={size}
                  gap={1.25}
                  palette={{ on: "var(--ink)", off: "var(--dot-empty)" }}
                  ariaLabel={ch}
                  aria-hidden
                />
              ))}
            </div>
            <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-3">{unit}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
