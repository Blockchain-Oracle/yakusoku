// A card as the object it is (DESIGN.md: 1.586:1, 14 px corners): whose it is, what is left of its
// limit this period as a filled bar, and its state. Revoked and expired cards go flat and grey.

import { Chip } from "@/components/yk/bits";
import { DotBar } from "@/components/yk/dots";
import { money } from "@/lib/format";
import type { CardView } from "@/lib/server/cards";
import { cn } from "@/lib/utils";

export const CARD_STATE: Record<CardView["state"], { text: string; tone: "kept" | "waiting" | "refused" | "accent" | "ink" }> = {
  planned: { text: "issuing", tone: "waiting" },
  abandoned: { text: "not issued", tone: "ink" },
  granting: { text: "waiting its notice", tone: "waiting" },
  unfunded: { text: "needs funding", tone: "waiting" },
  active: { text: "active", tone: "kept" },
  limit: { text: "limit reached", tone: "refused" },
  frozen: { text: "frozen", tone: "refused" },
  expired: { text: "expired", tone: "ink" },
  revoked: { text: "revoked", tone: "ink" },
};

export function CardFace({ c, account, className }: { c: CardView; account: string; className?: string }) {
  const dead = c.state === "revoked" || c.state === "expired" || c.state === "abandoned";
  const cap = BigInt(c.cap);
  const left = BigInt(c.left);
  const dots = 24;
  const filled = cap > 0n ? Number((left * BigInt(dots)) / cap) : 0;
  const st = CARD_STATE[c.state];
  return (
    <div
      className={cn(
        "relative flex aspect-[1.586/1] w-full flex-col justify-between overflow-hidden rounded-[14px] p-5",
        dead ? "bg-sunken text-ink-3" : "bg-ink text-on-primary shadow-[var(--shadow-float)]",
        className,
      )}
    >
      {!dead && <div aria-hidden className="pointer-events-none absolute -right-16 -top-20 size-56 rounded-full bg-blue/25 blur-3xl" />}
      <div className="relative flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className={cn("truncate font-mono text-[10.5px] uppercase tracking-[0.08em]", dead ? "text-ink-3" : "opacity-70")}>
            {account} · card {c.number}
          </div>
          <div className="mt-1 truncate text-[17px] tracking-[-0.015em]">{c.label}</div>
        </div>
        <Chip tone={st.tone} className={dead ? "" : "bg-white/12 text-current"}>
          {st.text}
        </Chip>
      </div>
      <div className="relative">
        {dead ? (
          // A card that can't spend has nothing "left": it says what its limit was.
          <>
            <div className="font-mono text-[10.5px] uppercase tracking-[0.08em]">Its limit was</div>
            <div className="mt-0.5 font-mono text-[24px] leading-8 tracking-[-0.02em]">
              {money("lovelace", c.cap).text} <span className="text-[13px]">{c.periodLabel}</span>
            </div>
          </>
        ) : (
          <>
            <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] opacity-70">
              Left {c.periodLabel === "a month" ? "this month" : c.periodLabel === "a week" ? "this week" : c.periodLabel === "a day" ? "today" : "this period"}
            </div>
            <div className="mt-0.5 font-mono text-[24px] leading-8 tracking-[-0.02em]">
              {money("lovelace", c.left).text} <span className="text-[13px] opacity-60">of {money("lovelace", c.cap).text}</span>
            </div>
          </>
        )}
        <DotBar total={dots} filled={dead ? 0 : filled} dot={6} gap={3} className={cn("mt-2.5", dead ? "" : "[&>span.bg-dot]:bg-white [&>span.bg-dot-empty]:bg-white/20")} label={dead ? `${CARD_STATE[c.state].text}: spends nothing` : `${money("lovelace", c.left).text} left of ${money("lovelace", c.cap).text}`} />
      </div>
    </div>
  );
}
