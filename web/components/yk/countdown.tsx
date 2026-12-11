"use client";

import { useEffect, useState } from "react";
import { Matrix, digits } from "@/components/ui/matrix";

/* LED dot-matrix countdown (unlumen/matrix digits), inked to the page. Stops at zero. */
export function Countdown({ to, label, size = 4 }: { to: string; label: string; size?: number }) {
  const target = new Date(to).getTime();
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  // Before hydration show a fixed value so server and client agree.
  const left = Math.max(0, now === null ? 2 * 86400_000 + 4 * 3600_000 + 12 * 60_000 + 9_000 : target - now);
  const d = Math.floor(left / 86400_000);
  const h = Math.floor((left % 86400_000) / 3600_000);
  const m = Math.floor((left % 3600_000) / 60_000);
  const s = Math.floor((left % 60_000) / 1000);
  const groups: [string, string][] = [
    [String(d).padStart(2, "0"), "days"],
    [String(h).padStart(2, "0"), "hours"],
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
