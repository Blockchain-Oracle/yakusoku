import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db";
import { payments } from "../db/schema";
import { decodeAddress, shortAddress } from "../address";
import { clean, moneyShort, quantity, shortHash, type Token } from "../format";
import { NETWORK, type Network } from "../networks";
import { adaPrice, pricedBalances } from "./prices";
import { directory } from "./discovery";
import { governOf } from "./govern";
import { offchain } from "./offchain";
import type { ProjectRow } from "./accounts";

export type PublicTransfer = { unit: string; amount: string; address: string };
export type Movement = { from: string; to: string; amount: string; usd: string | null };
export function transferLines(data: unknown): PublicTransfer[] {
  // Discard every private field, including roster labels and memo text.
  if (!Array.isArray(data)) return [];
  return data.flatMap((x) =>
    x &&
    typeof x.address === "string" &&
    typeof x.unit === "string" &&
    typeof x.amount === "string" &&
    /^\d+$/.test(x.amount) &&
    BigInt(x.amount) > 0n
      ? [{ address: x.address, unit: x.unit, amount: x.amount }]
      : [],
  );
}
export async function movementSummary(network: Network, rows: ProjectRow[], units: string[]) {
  const tokens: Token[] = rows.flatMap((row) => {
    const t = governOf(row).token;
    return t?.unit && units.includes(t.unit)
      ? [{ name: clean(t.terms.name), ticker: clean(t.terms.ticker), unit: t.unit, decimals: t.terms.decimals }]
      : [];
  });
  const unique = [...new Set(units)];
  const ada = await adaPrice(network);
  const priced = await pricedBalances(
    network,
    unique.map((unit) => ({ unit, quantity: "1" })),
    ada,
    tokens,
  );
  const rates = new Map(priced.map((b) => [b.unit, b.amount]));
  return (project: string, lines: PublicTransfer[]): Movement | undefined => {
    if (!lines.length) return undefined;
    const totals = new Map<string, bigint>();
    for (const l of lines) totals.set(l.unit, (totals.get(l.unit) ?? 0n) + BigInt(l.amount));
    const destinations = [...new Set(lines.map((x) => x.address))];
    const parts = [...totals].map(([u, q]) => {
      const token = tokens.find((t) => t.unit === u);
      return u === "lovelace" || token ? moneyShort(u, q, token).text : quantity(q, 0) + " base units · " + shortHash(u);
    });
    const complete = [...totals.keys()].every((u) => rates.get(u) != null);
    const value = [...totals].reduce((s, [u, q]) => s + Number(q) * (rates.get(u) ?? 0), 0);
    const usd =
      complete && Number.isFinite(value)
        ? value > 0 && value < 0.01
          ? "< $0.01"
          : "≈ $" + value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : null;
    return {
      from: rows.find((r) => r.slug === project)?.name ?? project,
      to: destinations.length === 1 ? shortAddress(destinations[0]!) : destinations.length + " destinations",
      amount: parts.join(" + "),
      usd,
    };
  };
}

export async function publicSearch(n: Network, input: string) {
  const query = input.trim().toLowerCase();
  const hits: { label: string; detail: string; href: string }[] = [];
  if (query.length < 2 || query.length > 256) return hits;
  const { rows } = await directory(n);
  const match = (...values: (string | undefined)[]) => values.some((x) => x?.toLowerCase().includes(query));
  const address = decodeAddress(query);
  if (address?.networkId === NETWORK[n].networkId && address.keyPayment)
    hits.push({
      label: "Wallet activity",
      detail: shortAddress(query),
      href: "/" + n + "/explore/wallet?address=" + encodeURIComponent(query),
    });
  const { db } = await getDb();
  const confirmed = await db
    .select({ slug: payments.project, hash: payments.txHash, kind: payments.kind, payouts: payments.payouts })
    .from(payments)
    .where(and(eq(payments.network, n), eq(payments.state, "confirmed")));
  for (const row of rows) {
    const path = "/" + n + "/" + row.slug;
    const g = governOf(row),
      t = g.token;
    if (match(row.name, row.slug))
      hits.push({ label: row.name, detail: "Project account · rules and balances", href: path + "/proof" });
    if (address && address.networkId === NETWORK[n].networkId && !address.keyPayment) {
      const { deriveAccount } = await offchain();
      const ref = row.ref as import("yakusoku-off-chain").AccountRef;
      const scripts = deriveAccount(ref.seeds, ref.settings);
      const found = Object.entries(scripts.addresses).find(([, a]) => a === query);
      if (found) hits.push({ label: row.name, detail: found[0] + " script", href: path + "/proof" });
    }
    if (t?.unit && confirmed.some((p) => p.slug === row.slug && p.kind === "launch") && match(t.unit, t.terms.name, t.terms.ticker))
      hits.push({
        label: t.terms.name + " · " + t.terms.ticker,
        detail: row.name + " · Token · " + shortHash(t.unit),
        href: path + "/launch",
      });
    if (g.dao)
      for (const [id, p] of Object.entries(g.proposals ?? {}))
        if (match(id, p.title)) hits.push({ label: p.title, detail: row.name + " · Proposal", href: path + "/govern/" + id });
  }
  for (const p of confirmed) {
    if (
      (address && transferLines(p.payouts).some((x) => x.address === query)) ||
      (query.length >= 8 && /^[a-f0-9]+$/.test(query) && match(p.hash))
    )
      hits.push({
        label: shortHash(p.hash),
        detail: p.slug + " · Confirmed transaction",
        href: "/" + n + "/explore/proof?receipt=" + p.hash,
      });
  }
  return hits;
}
