// An account's history (PROOF-01, the Activity tab): every transaction that touched its wallet,
// read from the chain and kept in the database, since a transaction never changes. Each is told
// apart by what it did to the wallet: money in, a payment out (matched to our payment record when
// it is one), or the opening. Rollbacks don't rewrite these rows: a missing transaction simply
// falls out of the next listing, which is read from the chain each time (cheaply, one request).

import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db";
import { chainTxs, openings, payments } from "../db/schema";
import type { Network } from "../networks";
import type { AccountView } from "./accounts";
import { evidenceOfTx, type PaymentEvidence } from "../payment-evidence";
import { getChain } from "./chain";
import { readLedgerActivity } from "./ledger-activity";

type Amount = { unit: string; quantity: string };
type Funds = { address: string; amount: Amount[] };
type TxBody = { version: 2; inputs: Funds[]; outputs: Funds[]; fee: string };
const funds = ({ address, amount }: Funds): Funds => ({ address, amount });

export type HistoryItem = {
  hash: string;
  time: number;
  kind: "deposit" | "payment" | "opened" | "change";
  /** Net change of the wallet by unit (positive in, negative out); the account's own tokens left out. */
  delta: Amount[];
  /** Outputs to people (a payment's payees), by address, with the name the item was drafted with when it has one. */
  paid: { address: string; unit: string; quantity: string; label?: string }[];
  /** Who sent a deposit: the first input's address. */
  from: string | null;
  payment: {
    id: string;
    number: number;
    reason: string;
    evidence?: PaymentEvidence | null;
    kind: string;
    /** A vesting's recipient, a stop's split, who paid a stop's fee: the line says them in words. */
    detail: { stops?: import("../stream-stop").StopLine[]; recipient?: string; label?: string; toRecipient?: string; home?: string; unit?: string; feeBy?: string; start?: number; end?: number; cardNumber?: number };
  } | null;
  /** The transaction fee in lovelace on outgoing payments. */
  fee: string | null;
};

const g = globalThis as unknown as { __ykHist?: Map<string, { at: number; items: Promise<HistoryItem[]> }> };

export async function accountHistory(view: AccountView, opts: { fresh?: boolean } = {}): Promise<HistoryItem[]> {
  g.__ykHist ??= new Map();
  const key = `v2/${view.network}/${view.slug}`;
  const hit = g.__ykHist.get(key);
  if (hit && !opts.fresh && Date.now() - hit.at < 8_000) return hit.items;
  const items = read(view).catch((e) => {
    g.__ykHist?.delete(key);
    throw e;
  });
  g.__ykHist.set(key, { at: Date.now(), items });
  return items;
}

async function read(view: AccountView): Promise<HistoryItem[]> {
  const network = view.network as Network;
  const chain = await getChain(network);
  const wallet = view.addresses.wallet!;
  const listed = (await chain.provider.get(`addresses/${wallet}/transactions?order=desc&count=50`).catch(() => [])) as {
    tx_hash: string;
    block_time: number;
    block_height?: number;
  }[];
  if (!Array.isArray(listed) || listed.length === 0) return [];
  const { db } = await getDb();
  const hashes = listed.map((t) => t.tx_hash);
  const cached = await db.select().from(chainTxs).where(and(eq(chainTxs.network, network), inArray(chainTxs.hash, hashes)));
  // Old cache rows discarded reference and collateral flags before filtering.
  // Never reuse them, even if the provider is unavailable during the refresh.
  const bodies = new Map<string, TxBody>();
  for (const row of cached) {
    const body = row.body as TxBody;
    if (body?.version === 2) bodies.set(row.hash, body);
  }
  for (const t of listed) {
    if (bodies.has(t.tx_hash)) continue;
    const tx = await readLedgerActivity(chain.provider, network, t.tx_hash).catch(() => null);
    if (!tx?.valid) continue;
    const body: TxBody = {
      version: 2,
      inputs: tx.inputs.map(funds),
      outputs: tx.outputs.map(funds),
      fee: String(tx.tx.fees),
    };
    bodies.set(t.tx_hash, body);
    await db
      .insert(chainTxs)
      .values({ network, hash: t.tx_hash, blockTime: t.block_time * 1000, blockHeight: t.block_height ?? null, body })
      .onConflictDoUpdate({
        target: [chainTxs.network, chainTxs.hash],
        set: { body, fetchedAt: new Date() },
      });
  }

  const ours = await db.select().from(payments).where(and(eq(payments.network, network), eq(payments.project, view.slug)));
  const byHash = new Map(ours.map((p) => [p.txHash, p]));
  const opened = await db.select().from(openings).where(and(eq(openings.network, network), eq(openings.slug, view.slug)));
  const openingHashes = new Set(opened.flatMap((o) => ((o.steps as { txHash: string }[] | null) ?? []).map((s) => s.txHash)));
  const own = new Set(Object.values(view.addresses));

  const atWallet = (o: Funds) => o.address === wallet;
  const marked = (o: Funds) => atWallet(o) && o.amount.some((a) => a.unit === view.marker && BigInt(a.quantity) === 1n);
  return listed
    .filter((t) => {
      const b = bodies.get(t.tx_hash);
      return b && (b.inputs.some(atWallet) || b.outputs.some(atWallet));
    })
    .map((t) => {
      const b = bodies.get(t.tx_hash)!;
      const net = new Map<string, bigint>();
      for (const o of b.outputs) if (o.address === wallet) for (const a of o.amount) net.set(a.unit, (net.get(a.unit) ?? 0n) + BigInt(a.quantity));
      for (const i of b.inputs) if (i.address === wallet) for (const a of i.amount) net.set(a.unit, (net.get(a.unit) ?? 0n) - BigInt(a.quantity));
      const delta = [...net].filter(([unit, q]) => q !== 0n && unit !== view.marker).map(([unit, q]) => ({ unit, quantity: q.toString() }));
      const p = byHash.get(t.tx_hash);
      // Deposits also spend and remake the wallet output, so which way the money moved says what
      // happened: out is a payment, in is a deposit. A payment's payouts are what its signers
      // signed for; one made outside the app pays every output that isn't the account's own or
      // change back to a wallet that paid in.
      const out = delta.some((d) => BigInt(d.quantity) < 0n);
      const into = delta.some((d) => BigInt(d.quantity) > 0n);
      const payers = new Set(b.inputs.filter((i) => i.address !== wallet).map((i) => i.address));
      // An account opened by the operator has no app opening record.
      const minted = b.outputs.some(marked) && !b.inputs.some(marked);
      const kind: HistoryItem["kind"] = minted || openingHashes.has(t.tx_hash) ? "opened" : p || out ? "payment" : into ? "deposit" : "change";
      const paid =
        kind !== "payment"
          ? []
          : p
            ? (p.payouts as { address: string; unit: string; amount: string; label?: string }[]).map((x) => ({ address: x.address, unit: x.unit, quantity: x.amount, label: x.label }))
            : b.outputs
                .filter((o) => (!own.has(o.address) || o.address === view.addresses.vesting) && !payers.has(o.address))
                .flatMap((o) => o.amount.map((a) => ({
                  address: o.address, unit: a.unit, quantity: a.quantity,
                  ...(o.address === view.addresses.vesting ? { label: "Vesting contract" } : {}),
                })));
      return {
        hash: t.tx_hash,
        time: t.block_time * 1000,
        kind,
        delta,
        paid,
        from: kind === "deposit" ? (b.inputs.find((i) => i.address !== wallet)?.address ?? null) : null,
        payment: p
          ? {
              id: p.id,
              number: p.number,
              reason: p.reason,
              evidence: p.kind === "payment" && p.tx ? evidenceOfTx(p.tx) : null,
              kind: p.kind,
              detail: (({ stops, recipient, label, toRecipient, home, unit, feeBy, start, end, cardNumber }) => ({ stops, recipient, label, toRecipient, home, unit, feeBy, start, end, cardNumber }))(
                (p.detail ?? {}) as Record<string, never>,
              ),
            }
          : null,
        fee: kind === "payment" ? b.fee : null,
      };
    });
}
