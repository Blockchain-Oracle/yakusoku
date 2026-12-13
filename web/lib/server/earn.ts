import "server-only";
import type { Network } from "../networks";
import type { ProjectRow } from "./accounts";
import { moneyShort, memberInterval, type Token } from "../format";
import { campaignView } from "./campaigns";
import { membershipView } from "./memberships";
import { governOf } from "./govern";
import { pricedBalances, adaPrice } from "./prices";

type Listing = {
  slug: string;
  title: string;
  kind: "Campaign" | "Membership";
  href: string;
  unit: string;
  quantity: string;
  status: string;
  until?: number;
  people: string;
  rule: string;
};
// The directory needs only a season's stage, members and benefits, and reading a season takes
// seconds. Serve a read up to 30 s old as is, and up to 5 min old while a fresh one runs behind it.
// A member's own pages call membershipView directly and stay fresh.
type Held = { at: number; value: Promise<Awaited<ReturnType<typeof membershipView>>>; refreshing?: boolean };
const g = globalThis as unknown as { __ykListedSeasons?: Map<string, Held> };
function listedSeason(network: Network, slug: string, id: string, address: string) {
  const seasons = (g.__ykListedSeasons ??= new Map());
  const key = [network, slug, id, address].join("|");
  const hit = seasons.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  const read = () => {
    const entry: Held = { at: Date.now(), value: membershipView(network, slug, id, address) };
    entry.value.catch(() => seasons.get(key) === entry && seasons.delete(key));
    return entry;
  };
  if (hit && age < 30_000) return hit.value;
  if (hit && age < 300_000) {
    if (!hit.refreshing) {
      hit.refreshing = true;
      const next = read();
      next.value.then(() => seasons.set(key, next), () => (hit.refreshing = false));
    }
    return hit.value;
  }
  if (seasons.size > 200) seasons.clear();
  const entry = read();
  seasons.set(key, entry);
  return entry.value;
}

export async function earn(
  network: Network,
  accounts: ProjectRow[],
  funding: Map<string, number>,
  seasons: { slug: string; id: string; name: string }[],
  watch: string,
  memberAddress = "",
) {
  const open = accounts.filter((r) => r.state === "open");
  const listings: Listing[] = [];
  const failed = new Set<string>();
  const tasks = open.flatMap((r) => {
    const slug = r.slug,
      base = "/" + network + "/" + slug;
    const tasks: (() => Promise<void>)[] = [];
    if (funding.get(slug))
      tasks.push(async () => {
        const { campaigns } = await campaignView(network, slug, watch);
        for (const c of campaigns) {
          if (c.state === "Ended") continue;
          if (!["Under review", "Open"].includes(c.state)) {
            failed.add(r.name);
            continue;
          }
          listings.push({
            slug,
            title: c.title,
            kind: "Campaign",
            href: base + "/campaigns" + (watch ? "?address=" + encodeURIComponent(watch) : "") + "#campaign-" + c.id,
            unit: c.unit,
            quantity: c.budget,
            status: c.state,
            until: c.state === "Open" ? c.ends : c.opens,
            people: c.count + " listed " + (c.count === 1 ? "wallet" : "wallets"),
            rule: "Only wallets on the published list can collect.",
          });
        }
      });
    for (const season of seasons.filter((s) => s.slug === slug))
      tasks.push(async () => {
        const pass = await listedSeason(network, slug, season.id, memberAddress);
        if (pass.stage !== "live") return;
        const { terms, metrics } = pass;
        listings.push({
          slug,
          title: terms.name,
          kind: "Membership",
          href: base + "/membership?season=" + season.id,
          unit: "lovelace",
          quantity: metrics.benefits,
          status: "Open",
          people: metrics.members + (metrics.members === 1 ? " member" : " members"),
          rule:
            "Deposit " +
            moneyShort("lovelace", terms.principal).text +
            " for " +
            memberInterval((terms.interval * terms.amounts.length) / 60000) +
            ". Redemptions depend on available funds.",
        });
      });
    return tasks.map(
      (task) => () =>
        task().catch(() => {
          failed.add(r.name);
        }),
    );
  });
  for (let i = 0; i < tasks.length; i += 3) await Promise.all(tasks.slice(i, i + 3).map((run) => run()));
  const tokens: Token[] = open.flatMap((r) => {
    const t = governOf(r).token;
    return t?.unit ? [{ unit: t.unit, ticker: t.terms.ticker, name: t.terms.name, decimals: t.terms.decimals }] : [];
  });
  listings.sort((a, b) => (a.until ?? Infinity) - (b.until ?? Infinity) || a.title.localeCompare(b.title));
  const quotes = await pricedBalances(network, listings, await adaPrice(network), tokens);
  return {
    failed: [...failed],
    listings: listings.map((l, i) => {
      const q = quotes[i]!;
      return {
        ...l,
        amount: moneyShort(l.unit, l.quantity, q.token).text,
        usd:
          q.amount !== null && Number.isFinite(q.amount)
            ? q.amount < 0.01
              ? "< $0.01"
              : "≈ $" + q.amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
            : null,
        source: q.source,
      };
    }),
  };
}
