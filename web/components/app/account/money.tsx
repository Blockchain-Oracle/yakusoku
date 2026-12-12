import Link from "next/link";
import { Amount, Label } from "@/components/yk/bits";
import { DotMeter } from "@/components/yk/dots";
import { day, duration, money, moneyShort, usd } from "@/lib/format";
import type { BalanceSeries } from "@/lib/balance";
import type { AccountView } from "@/lib/server/accounts";
import type { HistoryItem } from "@/lib/server/history";
import { BalanceChart } from "./balance-chart";
import { TokenLogo } from "./token-logo";

const PERIOD = (ms: number) => (ms === 86_400_000 ? "Today" : ms === 7 * 86_400_000 ? "This week" : "These 30 days");
import { SET_ASIDE } from "@/lib/item-words";

/** The money (ACC-07, ACC-08): what the account holds, this period against its caps, what is set aside. */
export function Money({
  view,
  adaUsd,
  base,
  chart,
  history,
}: {
  view: AccountView;
  adaUsd: number | null;
  base: string;
  /** The account's history, where the page has it: one dot per payment this period under each limit. */
  history?: HistoryItem[];
  /** The balance over time, where the page shows it (the Overview). */
  chart?: { series: BalanceSeries; opened: number };
}) {
  const now = Date.now();
  const aside = view.setAside.filter((s) => s.count > 0);
  return (
    <section className="rounded-lg bg-raised p-5 sm:p-6" aria-labelledby="money">
      <div className="flex items-center justify-between">
        <Label>
          <span id="money">The money</span>
        </Label>
        <Link href={`${base}/proof#addresses`} className="font-mono text-[11px] uppercase tracking-[0.06em] text-blue hover:underline">
          Where it is
        </Link>
      </div>
      <ul className="mt-4 space-y-2.5">
        {view.balances.length === 0 && <li className="font-mono text-[15px] text-ink-3">—</li>}
        {view.balances.map((b) => {
          // Rounded to two places here; the exact amount on hover, in the proof and in exports.
          const m = moneyShort(b.unit, b.quantity);
          return (
            <li key={b.unit} className="flex items-center justify-between gap-3" title={money(b.unit, b.quantity).text}>
              <span className="flex min-w-0 items-center gap-2.5">
                <TokenLogo unit={b.unit} size={18} />
                <Amount unit={m.unit} value={m.value} size="md" />
              </span>
              <span className="t-amount shrink-0 text-[12px] text-ink-3">{usd(b.unit, b.quantity, adaUsd) ?? ""}</span>
            </li>
          );
        })}
      </ul>
      {chart && <BalanceChart series={chart.series} opened={chart.opened} adaUsd={adaUsd} className="mt-6 border-t border-hairline pt-5" />}
      {view.limits
        .filter((l) => l.cap !== null)
        .map((l) => {
          const cap = BigInt(l.cap!);
          const spent = BigInt(l.spent);
          const left = cap > spent ? cap - spent : 0n;
          return (
            <div key={l.unit} className="mt-6 border-t border-hairline pt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="whitespace-nowrap text-[13.5px] text-ink">{PERIOD(l.interval)}</span>
                <span className="ml-auto font-mono text-[11.5px] text-ink-3">
                  resets {l.resetsAt > now ? `in ${duration(l.resetsAt - now)} (${day(l.resetsAt).replace(/ /g, "\u00a0")})` : "now"}
                </span>
              </div>
              <DotMeter
                value={Number(spent) / 1e6}
                total={Math.max(Number(cap) / 1e6, 1e-6)}
                segments={40}
                className="mt-3"
                label={`${moneyShort(l.unit, spent).text} of ${moneyShort(l.unit, cap).text} used`}
              />
              {history && <PaymentDots history={history} unit={l.unit} from={l.resetsAt - l.interval} view={view} />}
              <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-0.5 font-mono text-[11.5px] text-ink-3">
                <span className="whitespace-nowrap">
                  <span className="text-ink">{moneyShort(l.unit, spent).text}</span> used
                </span>
                <span className="ml-auto text-right">
                  <span className="whitespace-nowrap">{moneyShort(l.unit, left).text}</span> of the <span className="whitespace-nowrap">{moneyShort(l.unit, cap).text}</span> limit left
                </span>
              </div>
            </div>
          );
        })}
      <div className="mt-6 border-t border-hairline pt-5">
        <span className="text-[13.5px] text-ink">Set aside, can&apos;t be spent</span>
        {view.setAside.some(s=>s.unavailable)&&<p role="status" className="mt-2 text-ink-2">Some balances are unavailable. Refresh to check the full amount.</p>}
        {aside.length === 0 && view.setAside.some(s=>s.unavailable) ? null : aside.length === 0 ? (
          <p className="mt-1 text-[12.5px] leading-[18px] text-ink-3" title="Schedules, airdrops and campaigns hold their money apart here, so payments can't touch it.">
            Nothing set aside yet.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {aside.map((s) => (
              <li key={s.kind} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-[13px] text-ink-2">{SET_ASIDE[s.kind]}</span>
                  <span className="block font-mono text-[11px] text-ink-3">
                    {s.count} {s.count === 1 ? "hold" : "holds"}
                  </span>
                </span>
                <span className="t-amount shrink-0 text-right text-[13px] text-ink">
                  {s.quantity.map((q) => (
                    <span key={q.unit} className="block">
                      {money(q.unit, q.quantity).text}
                    </span>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** One dot per payment this period that took this unit out, oldest first, each naming its payment on hover. */
function PaymentDots({ history, unit, from, view }: { history: HistoryItem[]; unit: string; from: number; view: AccountView }) {
  const these = history.filter((h) => h.kind === "payment" && h.time >= from && h.paid.some((p) => p.unit === unit)).sort((a, b) => a.time - b.time);
  const name = (a: string) => view.payees.find((p) => p.address === a)?.label ?? "someone";
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
      {these.length > 0 && (
        <span className="flex flex-wrap gap-[3px]">
          {these.map((h) => (
            <span
              key={h.hash}
              className="block size-[8px] rounded-[1.5px] bg-ink"
              title={`${h.payment ? `Payment ${h.payment.number}: ` : ""}${h.paid
                .filter((p) => p.unit === unit)
                .map((p) => `${name(p.address)} ${money(p.unit, p.quantity).text}`)
                .join(", ")} · ${day(h.time)}`}
            />
          ))}
        </span>
      )}
      <span className="font-mono text-[11.5px] text-ink-3">
        {these.length === 0 ? "No payments yet this period" : `${these.length} ${these.length === 1 ? "payment" : "payments"} this period`}
      </span>
    </div>
  );
}
