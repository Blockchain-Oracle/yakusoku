import { clean, csv, quantity, tokenOf } from "./format";
import { explorerTx, type Network } from "./networks";
import { receiptOrigin } from "./receipt-links";
import { schedulePattern } from "./schedule-path";
import type { ScheduleTerms, ScheduleView } from "./server/vesting";

export const schedulePath = (network: Network, project: string, id: string) =>
  `/${network}/${encodeURIComponent(project)}/vesting/${encodeURIComponent(id)}`;

// A funding output stays the same agreement after a partial payment or a move.
// Older stop records named the datum. Never assign one to two identical promises.
export function matchScheduleIds(funded: { id: string; legacyId: string | null }[], live: { id: string; legacyIds: string[] }[]) {
  const aliases = new Map<string, string | null>();
  function remember(id: string, alias: string | null) {
    if (!alias) return;
    aliases.set(alias, aliases.has(alias) && aliases.get(alias) !== id ? null : id);
  }
  for (const { id, legacyId } of funded) remember(id, legacyId);
  for (const { id, legacyIds } of live) for (const alias of legacyIds) remember(id, alias);
  return (key: string) => (schedulePattern.test(key) ? key : (aliases.get(key) ?? null));
}

export type ScheduleLine = {
  id: string;
  terms: ScheduleTerms;
  live?: ScheduleView;
  status: string;
  fundingTx?: string | null;
  finalTx?: string | null;
  finalAt?: number | null;
  finalOutput?: number;
  events?: import("./server/schedule-ledger").ScheduleEvent[];
};

const utc = (time?: number | null) => (time == null ? "" : new Date(time).toISOString());

// The list includes current positions and previously funded agreements. Keep
// original terms separate from the current beneficiary. A missing value stays blank.
export function scheduleCsv(network: Network, project: string, asOf: number, lines: ScheduleLine[], origin = "") {
  const base = network === "devnet" ? receiptOrigin(origin, network) : "";
  function explorer(hash?: string | null, index?: number) {
    const link = hash && explorerTx(network, hash, index);
    return link ? base + link : "";
  }
  const header = [
    "snapshot UTC",
    "network",
    "project",
    "agreement id",
    "kind",
    "status",
    "asset id",
    "ticker",
    "decimals",
    "funded",
    "funded base units",
    "unlocked base units",
    "claimed base units",
    "claimable base units",
    "starts UTC",
    "cliff UTC",
    "cliff base units",
    "fully unlocked UTC",
    "recoverable UTC",
    "reserve lovelace",
    "original payment credential",
    "active payment credential",
    "active outputs",
    "funding transaction",
    "final transaction",
    "final output index",
    "final UTC",
    "schedule path",
    "closed gross release base units including ADA reserve if paid in ADA",
    "closed account return base units including ADA reserve if returned in ADA",
    "closed account return lovelace",
    "closed network fees lovelace excluding funding",
    "funding explorer",
    "final explorer",
  ];
  const counted = new Set<string>();
  return csv([
    header,
    ...lines.map(({ id, terms: t, live, status, fundingTx, finalTx, finalAt, finalOutput, events }) => {
      const sum = (key: "toRecipient" | "home", unit: string) =>
        events?.reduce((total, e) => total + BigInt(e[key].find((a) => a.unit === unit)?.quantity ?? 0), 0n).toString();
      const asset = tokenOf(t.unit);
      const lock = !t.stoppable && (t.end - t.start <= 1000 || t.cliff === t.end);
      return [
        utc(asOf),
        network,
        clean(project),
        id,
        lock ? "timed lock" : t.stoppable ? "continuous pay" : "vesting",
        status,
        t.unit,
        t.unit === "lovelace" ? "ADA" : clean(asset.ticker),
        asset.decimals,
        quantity(t.total, asset.decimals).replaceAll(",", ""),
        t.total,
        live?.vested,
        live?.claimed,
        live?.claimable,
        utc(t.start),
        utc(lock ? t.end : t.cliff),
        lock ? t.total : t.atCliff,
        utc(t.end),
        utc(t.recovery),
        t.reserve,
        fundingTx ? t.recipientKey : "",
        live?.recipient.key,
        live?.refs.join(" "),
        fundingTx,
        finalTx,
        finalOutput,
        utc(finalAt),
        schedulePath(network, project, id),
        sum("toRecipient", t.unit),
        sum("home", t.unit),
        sum("home", "lovelace"),
        events?.every((e) => e.fee != null)
          ? events
              .reduce((n, e) => {
                // A stop shared by several schedules has one network fee.
                if (e.how === "stopped") {
                  if (counted.has(e.tx)) return n;
                  counted.add(e.tx);
                }
                return n + BigInt(e.fee!);
              }, 0n)
              .toString()
          : undefined,
        explorer(fundingTx),
        explorer(finalTx, finalOutput),
      ];
    }),
  ]);
}
