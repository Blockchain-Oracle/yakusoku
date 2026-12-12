// A card as the object it is (DESIGN.md: 1.586:1, 14 px corners), in its account's own colour, the
// same in both themes as a pass in a wallet is: whose it is, what it can really spend this period as a
// filled bar, one dot per payment this period, when it resets and ends. Until it can spend, it says so
// instead of showing money it doesn't have. Revoked and expired cards go flat and grey.

import { Chip, Identicon } from "@/components/yk/bits";
import { day, money, moneyShort } from "@/lib/format";
import type { CardView } from "@/lib/server/cards";
import { cn } from "@/lib/utils";

/** Each stage's chip, and the word it shortens to on a 320 px face (DESIGN: shorten the label, don't shrink it). */
export const CARD_STAGE: Record<CardView["stage"], { text: string; short: string; tone: "kept" | "waiting" | "refused" | "accent" | "ink" | undefined }> = {
  issuing: { text: "issuing", short: "issuing", tone: undefined },
  "to-propose": { text: "payee change next", short: "change next", tone: undefined },
  signatures: { text: "change to sign", short: "to sign", tone: "waiting" },
  notice: { text: "waiting its notice", short: "notice", tone: "waiting" },
  apply: { text: "ready to apply", short: "to apply", tone: undefined },
  swap: { text: "rules to swap", short: "to swap", tone: undefined },
  unfunded: { text: "needs funding", short: "unfunded", tone: undefined },
  active: { text: "active", short: "active", tone: "kept" },
  limit: { text: "limit used", short: "limit used", tone: "waiting" },
  frozen: { text: "frozen", short: "frozen", tone: "refused" },
  expired: { text: "expired", short: "expired", tone: "ink" },
  revoked: { text: "revoked", short: "revoked", tone: "ink" },
  abandoned: { text: "not issued", short: "not issued", tone: "ink" },
};

const periodWord = (label: string) => (label === "a month" ? "this month" : label === "a week" ? "this week" : label === "a day" ? "today" : "this period");

export function CardFace({ c, account, className }: { c: CardView; account: string; className?: string }) {
  const dead = c.state === "revoked" || c.state === "expired" || c.state === "abandoned";
  const live = c.state === "active" || c.state === "limit" || c.state === "frozen";
  const cap = BigInt(c.cap);
  const spendable = BigInt(c.spendable);
  const st = CARD_STAGE[c.stage];
  const pays = dead ? c.history.filter((h) => h.kind === "pay").length : c.periodPays.length;
  const ends = c.until ? day(c.until, { year: true }) : null;
  // An ended card counts its payments in the footer, unless the dots' "no payments" has said it already.
  const foot = dead
    ? [c.state === "revoked" && c.revokedAt ? `revoked ${day(c.revokedAt)}` : c.state === "expired" && ends ? `ended ${ends}` : null, pays > 0 ? `${pays} payment${pays === 1 ? "" : "s"} in all` : null]
    : [live ? `resets ${day(c.resetsAt)}` : null, ends ? `ends ${ends}` : "no end date"];
  return (
    <div
      className={cn(
        // A card's shape where it fits; on the narrowest phones it grows with what it says instead of cutting it.
        "relative flex aspect-[1.586/1] w-full flex-col justify-between gap-4 overflow-hidden rounded-[14px] p-4 max-[359px]:aspect-auto max-[359px]:min-h-[176px] sm:p-5",
        dead ? "border border-hairline bg-sunken text-ink-2" : "text-white shadow-[var(--shadow-float)]",
        className,
      )}
      style={dead ? undefined : { background: "linear-gradient(135deg, var(--project-l, var(--project)), color-mix(in oklab, var(--project-l, var(--project)) 55%, black))" }}
    >
      {!dead && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-25"
          style={{ backgroundImage: "radial-gradient(rgba(255,255,255,.55) 1px, transparent 1.2px)", backgroundSize: "7px 7px", maskImage: "linear-gradient(120deg, black, transparent 60%)" }}
        />
      )}
      {/* The account and the card's state on one line, the holder's name the whole width under it. */}
      <div className="relative min-w-0">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <div className={cn("flex min-w-0 items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.08em]", dead ? "text-ink-3" : "")}>
            <span aria-hidden className={cn("grid size-4 shrink-0 place-items-center rounded-[4px] font-sans text-[10px] normal-case tracking-normal", dead ? "bg-ink/10 text-ink-2" : "bg-white/25 text-white")}>
              {account.trim().charAt(0).toUpperCase()}
            </span>
            <span className={cn("truncate", dead ? "" : "opacity-75")}>
              {/* The page around it names the account; the narrowest face keeps only the card. */}
              <span className="max-[359px]:hidden">{account} · </span>card {c.number}
            </span>
          </div>
          <Chip tone={dead ? st.tone : undefined} className={cn("shrink-0", dead ? "" : "bg-white/15 text-white")}>
            <span className="max-[359px]:hidden">{st.text}</span>
            <span className="min-[360px]:hidden">{st.short}</span>
          </Chip>
        </div>
        <div className="mt-1.5 flex min-w-0 items-center gap-2 text-[16px] tracking-[-0.015em] sm:text-[17px]">
          <Identicon seed={c.holder.address} size={18} />
          <span className="truncate">
            {c.label}
            {c.purpose && <span className={dead ? "text-ink-3" : "opacity-70"}> · {c.purpose}</span>}
          </span>
        </div>
      </div>
      <div className="relative">
        {dead ? (
          <>
            <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-ink-3">Its limit was</div>
            <div className="mt-0.5 font-mono text-[22px] leading-8 tracking-[-0.02em] text-ink sm:text-[24px]">
              {moneyShort("lovelace", c.cap).text} <span className="text-[13px] text-ink-2">{c.periodLabel}</span>
            </div>
          </>
        ) : live ? (
          <>
            <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] opacity-75">Can spend {periodWord(c.periodLabel)}</div>
            <div className="mt-0.5 font-mono text-[22px] leading-8 tracking-[-0.02em] sm:text-[24px]" title={money("lovelace", spendable).text}>
              {moneyShort("lovelace", spendable).text} <span className="text-[13px] opacity-70">of {moneyShort("lovelace", cap).text}</span>
            </div>
            {/* Limit left as a filled bar (DESIGN, Place objects: Cards). */}
            <div
              className="mt-2 h-1.5 w-full overflow-hidden rounded-[2px] bg-white/20"
              role="meter"
              aria-valuemin={0}
              aria-valuemax={Number(cap / 1000n)}
              aria-valuenow={Number(spendable / 1000n)}
              aria-label={`${moneyShort("lovelace", spendable).text} of ${moneyShort("lovelace", cap).text} left`}
            >
              <div className="h-full bg-white" style={{ width: `${cap > 0n ? Number((spendable * 1000n) / cap) / 10 : 0}%` }} />
            </div>
          </>
        ) : c.state === "unfunded" ? (
          <>
            <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] opacity-75">Holds</div>
            <div className="mt-0.5 font-mono text-[22px] leading-8 tracking-[-0.02em] sm:text-[24px]" title={money("lovelace", c.held).text}>
              {moneyShort("lovelace", c.held).text} <span className="text-[13px] opacity-70">needs funding</span>
            </div>
            <div className="mt-1 font-mono text-[11px] opacity-75">
              limit {moneyShort("lovelace", cap).text} {c.periodLabel}
            </div>
          </>
        ) : (
          <>
            <div className="font-mono text-[10.5px] uppercase tracking-[0.08em] opacity-75">Limit</div>
            <div className="mt-0.5 font-mono text-[22px] leading-8 tracking-[-0.02em] sm:text-[24px]">
              {moneyShort("lovelace", cap).text} <span className="text-[13px] opacity-70">{c.periodLabel}</span>
            </div>
            <div className="mt-1 font-mono text-[11px] opacity-75">not yet spendable</div>
          </>
        )}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          {/* One dot per payment (this period while it spends; in all once it can't). */}
          <span className="flex items-center gap-[3px]" role="img" aria-label={`${pays} payment${pays === 1 ? "" : "s"}${dead ? "" : ` ${periodWord(c.periodLabel)}`}`}>
            {pays === 0 ? (
              <span className={cn("font-mono text-[10.5px]", dead ? "text-ink-3" : "opacity-70")}>no payments {dead ? "" : periodWord(c.periodLabel)}</span>
            ) : (
              Array.from({ length: Math.min(pays, 16) }, (_, i) => <span key={i} className={cn("size-[6px] rounded-[1px]", dead ? "bg-ink-3" : "bg-white")} />)
            )}
          </span>
          <span className={cn("font-mono text-[10.5px]", dead ? "text-ink-3" : "opacity-75")}>{foot.filter(Boolean).join(" · ")}</span>
        </div>
      </div>
    </div>
  );
}
