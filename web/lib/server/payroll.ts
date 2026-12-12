import "server-only";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import { getDb } from "../db";
import { payments } from "../db/schema";
import { day } from "../format";
import type { Network } from "../networks";
import type { PayrollLine, ConfirmedRun } from "../payroll";

// Only used on a signer's payment editor. Project confirmed payout rows only,
// keeping previous transaction bodies, links, signatures and drafts off the page.
export async function recentRuns(network: Network, project: string, requested?: string): Promise<ConfirmedRun[]> {
  const { db } = await getDb();
  const rows = await db
    .select({
      id: payments.id,
      number: payments.number,
      confirmed: payments.confirmedAt,
      payouts: payments.payouts,
      reason: payments.reason,
    })
    .from(payments)
    .where(
      and(
        eq(payments.network, network),
        eq(payments.project, project),
        eq(payments.kind, "payment"),
        eq(payments.state, "confirmed"),
        isNotNull(payments.confirmedAt),
      ),
    )
    .orderBy(
      // A link from history can repeat any previous payment, even beyond the recent 30.
      ...(requested ? [desc(eq(payments.id, requested))] : []),
      desc(payments.confirmedAt),
      desc(payments.number),
    )
    .limit(30);
  return rows.map((p) => ({
    id: p.id,
    name: day(p.confirmed!, { year: true }) + " · Payment " + p.number + " · " + p.reason,
    lines: (p.payouts as PayrollLine[]).map(({ address, unit, amount }) => ({ address, unit, amount })),
  }));
}
