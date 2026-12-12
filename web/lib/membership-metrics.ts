// A join creates one principal obligation and the full reward schedule.
// Collecting changes its form. Only a confirmed redemption reduces the total.
type Activity = { address: string; amount: string; action: { kind: string } };
export function membershipMetrics(principal: number, amounts: number[], available: bigint, activity: Activity[]) {
  const members = new Set<string>();
  const earned = new Map<string, bigint>();
  const benefits = amounts.reduce((n, v) => n + BigInt(v), 0n);
  let issued = 0n,
    paid = 0n;
  for (const { action, address, amount } of activity) {
    if (action.kind === "join") {
      members.add(address);
      issued += BigInt(principal) + benefits;
    }
    if (action.kind === "redeem") paid += BigInt(amount);
    if (action.kind === "advance") earned.set(address, (earned.get(address) ?? 0n) + BigInt(amount));
  }
  const outstanding = issued - paid;
  const leaders = [...earned]
    .sort((a, b) => (a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] > b[1] ? -1 : 1))
    .slice(0, 5)
    .map(([address, value]) => ({ address, value: String(value) }));
  return {
    members: members.size,
    benefits: String(benefits),
    available: String(available),
    outstanding: outstanding < 0n ? null : String(outstanding),
    percent: outstanding > 0n ? Number((available * 100n) / outstanding) : null,
    leaders,
  };
}
