export type Holding = { address: string; quantity: string };

// Each address may appear at most once. An incomplete page must never imply
// that the addresses it contains are the whole distribution.
export function distribution(rows: Holding[], supply: string) {
  const total = BigInt(supply);
  if (total <= 0n) throw Error("Missing issued supply");
  let sum = 0n;
  const seen = new Set<string>();
  const sorted = rows
    .filter((row) => {
      if (!row?.address || typeof row.quantity !== "string" || !/^\d+$/.test(row.quantity) || seen.has(row.address))
        throw Error("Invalid holder page");
      seen.add(row.address);
      const q = BigInt(row.quantity);
      sum += q;
      return q > 0n;
    })
    .sort((a, b) => (BigInt(a.quantity) > BigInt(b.quantity) ? -1 : BigInt(a.quantity) < BigInt(b.quantity) ? 1 : 0));
  if (sum !== total) throw Error("Holder balances do not match supply");
  return sorted;
}

export function shareOf(amount: bigint, total: bigint) {
  if (total <= 0n || amount < 0n || amount > total) throw Error("Invalid supply");
  const pct = (amount * 10000n + total / 2n) / total;
  if (pct === 0n && amount > 0n) return "<0.01%";
  if (pct === 10000n && amount !== total) return ">99.99%";
  return String(pct / 100n) + "." + String(pct % 100n).padStart(2, "0") + "%";
}

export function unvested(rows: { unit: string; total: string; vested: string; claimed: string }[], unit: string) {
  return rows
    .filter((r) => r.unit === unit)
    .reduce((sum, r) => {
      const total = BigInt(r.total),
        vested = BigInt(r.vested),
        claimed = BigInt(r.claimed);
      if (vested > total || claimed > vested || claimed < 0n) throw Error("Inconsistent vesting balance");
      return sum + total - vested;
    }, 0n);
}
