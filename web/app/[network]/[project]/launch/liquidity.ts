"use server";
import { marketTerms } from "@/lib/server/minswap";
import type { Network } from "@/lib/networks";
import { actor } from "@/lib/server/work-requests";
import type { PayerInput } from "@/lib/server/opening";
import { draftChange } from "@/lib/server/changes";
import { governOf } from "@/lib/server/govern";
import { listPayments } from "@/lib/server/payments";

export async function allowPool(n: Network, p: string, unit: string, signers: string[], payer: PayerInput) {
  try {
    const { view, row, role, user } = await actor(n, p, payer);
    if (
      role !== "signer" ||
      view.mode === "community" ||
      view.paused ||
      view.closed ||
      governOf(row).token?.unit !== unit ||
      !(await listPayments(n, p)).some((x) => x.kind === "launch" && x.state === "confirmed")
    )
      throw Error("Open the issued token with a current signer wallet.");
    const terms = await marketTerms(view, unit);
    if (!terms || terms.ready) throw Error("Review the current pool permissions.");
    const result = await draftChange(
      n,
      p,
      user,
      {
        purpose: { kind: "minswap" },
        what: "Allow payments to the Minswap V2 factory and pool and accept this pair’s LP tokens",
        settings: terms.settings,
        priorPayees: view.ref.settings.payees ?? undefined,
        people: {
          [terms.poolAddress]: { label: "Minswap V2 pool", role: "contract" },
          [terms.factoryAddress]: { label: "Minswap V2 factory", role: "contract" },
        },
      },
      signers,
      payer,
    );
    return { href: "/" + n + "/sign/" + result.id };
  } catch (e) {
    const s = e instanceof Error ? e.message : "";
    return {
      error:
        s.length > 0 && s.length < 190 && !/query|secret|https?:|database/i.test(s)
          ? s
          : "Could not prepare a change. Check People for a pending change.",
    };
  }
}

import { offchain } from "@/lib/server/offchain";
import { getChain } from "@/lib/server/chain";
import { draftPaymentItem } from "@/lib/server/payments";
import { parseAmount } from "@/lib/format";
export async function fundPool(
  n: Network,
  p: string,
  unit: string,
  signers: string[],
  payer: PayerInput,
  input: { ada: string; tokens: string; date: string },
) {
  try {
    const { row, role, user } = await actor(n, p, payer);
    const t = governOf(row).token;
    if (
      !t ||
      t.unit !== unit ||
      role !== "signer" ||
      !(await listPayments(n, p)).some((x) => x.kind === "launch" && x.state === "confirmed")
    )
      throw Error("Choose the issued token and sign in as a project signer.");
    const ada = parseAmount(input.ada, 6),
      tokens = parseAmount(input.tokens, t.terms.decimals);
    if (!ada || !tokens || ada <= 0n || tokens <= 0n || tokens > BigInt(t.terms.supply))
      throw Error("Enter positive reserve amounts within supply.");
    const unlock = Date.parse(input.date + "T00:00:00Z");
    const result = await draftPaymentItem(n, p, user, { signers }, payer, async (loaded, view, from) => {
      if (view.mode === "community" || view.paused || view.closed || view.pending.terms)
        throw Error("Review current account rules before funding this pool.");
      if (!Number.isFinite(unlock) || new Date(unlock).toISOString().slice(0, 10) !== input.date || unlock <= from + 3600000)
        throw Error("Choose an unlock date more than an hour from now.");
      const pair = await marketTerms(view, unit);
      if (!pair?.ready) throw Error("Approve the pool and factory addresses first.");
      const chain = await getChain(n);
      const { utxosAt, poolPlan } = await offchain();
      const factories = await utxosAt(chain.provider, pair.factoryAddress);
      const { parts, payouts, lp, factoryRef } = poolPlan(
        loaded,
        { ...pair, unit },
        factories,
        ada,
        tokens,
        unlock,
        (await chain.builder.chain()).params,
      );
      const check = payouts.flatMap((out, i) =>
        Object.entries(out.assets)
          .filter(([, q]) => q > 0n)
          .map(([unit, q]) => ({
            address: out.address,
            amount: String(q),
            label: ["Pool", "Factory", "Factory", "LP lock"][i]!,
            unit,
          })),
      );
      const pool = {
        carried: String(payouts[1]!.keeps!.lovelace),
        unit,
        lpUnit: pair.lpUnit,
        unlock,
        ada: String(ada),
        tokens: String(tokens),
        lp: String(lp),
        ticker: t.terms.ticker,
        decimals: t.terms.decimals,
        address: pair.poolAddress,
        factory: pair.factoryAddress,
        lock: payouts[3]!.address,
        home: loaded.scripts.scripts.home.hash,
      };
      return {
        payouts,
        parts,
        check,
        spec: {
          kind: "pool",
          detail: { pool },
          reason: "Open a Minswap V2 pool for ADA and " + t.terms.ticker + " and lock the LP tokens for this account",
          ask: "the new " + t.terms.ticker + " pool",
          extra: [{ ref: factoryRef.txHash + "#" + factoryRef.outputIndex, address: pair.factoryAddress }],
        },
      };
    });
    if (!result.ok) return { error: result.refusal.message };
    return { href: "/" + n + "/sign/" + result.payment.id };
  } catch (e) {
    const s = e instanceof Error ? e.message : "";
    return {
      error:
        s && s.length < 180 && !/query|secret|https?:|database|cbor|script failed/i.test(s)
          ? s
          : "Unable to build the pool. Check treasury balances, spending limits and the current Minswap factory.",
    };
  }
}
