import Link from "next/link";
import { counted, exactMoment, money } from "@/lib/format";
import { shortAddress } from "@/lib/address";
import { stopLines } from "@/lib/stream-stop";
import type { AccountView } from "@/lib/server/accounts";

export function StopBreakdown({ detail, view, hash }: { detail: unknown; view: AccountView; hash?: string | null }) {
  const items = stopLines(detail);
  const amount = (unit: string, q: string) =>
    money(
      unit,
      q,
      view.tokens.find((t) => t.unit === unit),
    ).text;
  if (items.length < 2) return null;
  return (
    <section className="min-w-0 space-y-2 py-2 [overflow-wrap:anywhere]">
      <strong>{counted(items.length, "stream")} · One transaction</strong>
      <div className="text-sm text-ink-2">Earnings through {exactMoment(items[0].until)}. Each return includes the reserve.</div>
      {items.map((line) => (
        <div key={line.schedule} className="space-y-1 border-t border-hairline pt-3 pb-1 text-sm">
          <Link
            className="font-semibold text-blue hover:underline"
            href={"/" + view.network + "/" + view.slug + "/vesting/" + line.schedule}
          >
            {line.recipient} · {line.schedule.slice(0, 8)}…{line.schedule.slice(-4)} ↗
          </Link>
          <details className="text-xs text-ink-2">
            <summary className="cursor-pointer">{shortAddress(line.recipientAddress)}</summary>
            <code>{line.recipientAddress}</code>
          </details>
          <div className="flex flex-wrap justify-between gap-1">
            <span>Earned</span>
            <b>{amount(line.unit, line.earned)}</b>
          </div>
          {BigInt(line.topUp) > 0n && (
            <div className="flex flex-wrap justify-between gap-1">
              <span>Minimum added by drafter</span>
              <b>{amount("lovelace", line.topUp)}</b>
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-1">
            <span>Back to treasury</span>
            <b>
              {amount(line.unit, line.home)}
              {line.unit !== "lovelace" && " + " + amount("lovelace", line.homeAda)}
            </b>
          </div>
          {hash && line.output !== undefined && (
            <Link className="text-blue hover:underline" href={"/" + view.network + "/explore/proof?receipt=" + hash + "%23" + line.output}>
              Verify output #{line.output} ↗
            </Link>
          )}
        </div>
      ))}
    </section>
  );
}
