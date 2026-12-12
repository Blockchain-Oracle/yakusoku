import "server-only";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db";
import { payments } from "../db/schema";
import { NETWORK } from "../networks";
import type { AccountView } from "./accounts";
import type { AssetLabels } from "./wallet-receipts";

/** Both payment documents use the same precision for a given network,
 * project and asset ID. An absent label means integer base units. */
export async function paymentAssetLabels(view: Pick<AccountView, "network" | "slug" | "tokens">, units: string[]): Promise<AssetLabels> {
  const labels: AssetLabels = new Map();
  const wanted = new Set(units);
  wanted.delete("lovelace");
  const stable = NETWORK[view.network].stable;
  if (stable && wanted.delete(stable.unit)) labels.set(stable.unit, stable);
  if (!wanted.size) return labels;

  const { db } = await getDb();
  const launches = await db
    .select({ detail: payments.detail })
    .from(payments)
    .where(
      and(
        eq(payments.network, view.network),
        eq(payments.project, view.slug),
        eq(payments.state, "confirmed"),
        eq(payments.kind, "launch"),
      ),
    );
  function remember(unit: string, ticker: string | undefined, decimals: number) {
    if (
      wanted.has(unit) &&
      typeof ticker === "string" &&
      /^[A-Za-z0-9._-]{1,24}$/.test(ticker) &&
      !/^(?:t?ada|lovelace)$/i.test(ticker) &&
      Number.isInteger(decimals) &&
      decimals >= 0 &&
      decimals <= 18
    )
      labels.set(unit, { ticker, decimals });
  }
  for (const launch of launches) {
    const { ticker, issuance } = (launch.detail ?? {}) as { ticker?: string; issuance?: { unit: string; decimals: number } };
    if (issuance) remember(issuance.unit, ticker, issuance.decimals);
    else {
      // Early confirmed launches kept the token terms in the account setup.
      for (const token of view.tokens) {
        if (!labels.has(token.unit)) remember(token.unit, token.ticker, token.decimals);
      }
    }
  }
  return labels;
}
