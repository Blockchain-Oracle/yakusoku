import { parseCliffShare } from "./cliff";
export const categories = {
  team: "Team vesting",
  investor: "Investor vesting",
  pool: "Liquidity",
  airdrop: "Airdrop",
  campaign: "Campaigns",
} as const;
export type Category = keyof typeof categories;
export type Budget = { category: Category; amount: string; cliff?: string; share?: string; end?: string };
export const categoryKeys = Object.keys(categories) as Category[];
export function validateBudgets(rows: Budget[], holders: bigint, total: bigint, now: number) {
  if (!Array.isArray(rows) || rows.length > categoryKeys.length || new Set(rows.map((b) => b.category)).size !== rows.length)
    return "Choose each allocation once.";
  let used = holders;
  for (const row of rows) {
    if (
      !categoryKeys.includes(row.category) ||
      typeof row.amount !== "string" ||
      !/^\d{1,19}$/.test(row.amount) ||
      BigInt(row.amount) <= 0n
    )
      return "Give each planned allocation a positive amount.";
    used += BigInt(row.amount);
    if (row.category === "team" || row.category === "investor") {
      const date = (s?: string) =>
        s && /^\d{4}-\d{2}-\d{2}$/.test(s) && new Date(s + "T00:00:00Z").toJSON()?.slice(0, 10) === s
          ? Date.parse(s + "T00:00:00Z")
          : 0;
      const bps = parseCliffShare(row.share ?? "");
      if (!bps || date(row.cliff) <= now || date(row.end) <= date(row.cliff))
        return "Set a future cliff, an initial percentage below 100%, and a later end date.";
      if (BigInt(row.amount) * BigInt(bps) < 10000n) return "Increase the cliff share to release at least one base unit.";
    }
  }
  return used > total ? "Allocations exceed the fixed supply." : "";
}
