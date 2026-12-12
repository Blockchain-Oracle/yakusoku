import { stopLines } from "../stream-stop";
import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { getDb } from "../db";
import type { GovernSetup } from "./govern";
import { operations, payments, projects } from "../db/schema";
import { NETWORK, type Network } from "../networks";
import type { WalletReceipt, WalletReport } from "../wallet-report";
import type { Viewer } from "./auth";
import { getChain } from "./chain";
import type { Effect } from "./operations";
import { belongsTo, verifyReceipts, type AssetLabels, type Candidate, type Expected, type LedgerBody } from "./wallet-receipts";

async function candidates(network: Network, key: string, address: string) {
  const { db } = await getDb();
  const [accounts, paid, claims] = await Promise.all([
    db.select({ slug: projects.slug, name: projects.name, setup: projects.setup }).from(projects).where(eq(projects.network, network)),
    db
      .select({
        id: payments.id,
        hash: payments.txHash,
        project: payments.project,
        kind: payments.kind,
        payouts: payments.payouts,
        detail: payments.detail,
      })
      .from(payments)
      .where(
        and(
          eq(payments.network, network),
          eq(payments.state, "confirmed"),
          inArray(payments.kind, ["launch", "payment", "execute", "stop"]),
        ),
      ),
    db
      .select({ hash: operations.hash, project: operations.project, effect: operations.effect })
      .from(operations)
      .where(
        and(
          eq(operations.network, network),
          eq(operations.state, "confirmed"),
          inArray(operations.kind, ["campaign-claim", "schedule", "member", "card-pay"]),
        ),
      ),
  ]);
  const names = new Map(accounts.map((a) => [a.slug, a.name]));
  const labels: AssetLabels = new Map();
  // Earlier mints kept precision in the sealed token setup. Only use it for
  // that project's confirmed launch and the matching full asset ID.
  const minted = new Set(paid.filter((p) => p.kind === "launch").map((p) => p.project));
  for (const a of accounts) {
    const token = (a.setup as { govern?: GovernSetup })?.govern?.token;
    if (!minted.has(a.slug) || !token?.unit) continue;
    const { ticker, decimals } = token.terms;
    if (ticker && Number.isInteger(decimals) && decimals >= 0 && decimals <= 18) labels.set(token.unit, { ticker, decimals });
  }
  const stable = NETWORK[network].stable;
  if (stable) labels.set(stable.unit, stable);
  const items = new Map<string, Candidate>();
  function add({ hash, project, id }: { hash: string; project: string; id?: string }, kind: Candidate["kind"], lines: Expected[]) {
    const mine = lines.filter((l) => belongsTo(network, key, l.address));
    // A drafter who also receives a stop may have funded the other
    // recipients’ network minimums. Their own earnings exclude those costs.
    const otherMinimums =
      kind === "Stream stop"
        ? String(lines.filter((l) => !belongsTo(network, key, l.address)).reduce((q, l) => q + BigInt(l.stopTopUp ?? 0), 0n))
        : undefined;
    if (mine.length)
      items.set(hash, {
        hash,
        project: names.get(project) ?? project,
        kind,
        lines: mine,
        otherMinimums,
        payment: kind === "Payment" ? id : undefined,
      });
  }
  for (const p of paid) {
    if (p.kind === "launch") {
      const { ticker, issuance } = p.detail as { ticker?: string; issuance?: { unit: string; decimals: number } };
      if (ticker && issuance && Number.isInteger(issuance.decimals) && issuance.decimals >= 0 && issuance.decimals <= 18)
        labels.set(issuance.unit, { ticker, decimals: issuance.decimals });
    } else if (p.kind === "stop") {
      add(
        p,
        "Stream stop",
        stopLines(p.detail)
          .filter((d) => BigInt(d.toRecipient) > 0n)
          .map((d) => ({
            address: d.recipientAddress,
            unit: d.unit,
            amount: d.toRecipient,
            index: d.output,
            stopTopUp: d.topUp,
            earned: d.earned,
          })),
      );
    } else add(p, p.kind === "execute" ? "Voted payment" : "Payment", p.payouts as Expected[]);
  }
  for (const op of claims) {
    const e = op.effect as Effect | null;
    if (e?.area === "rewards")
      add(
        op,
        "Campaign reward",
        e.lines.map((l) => ({
          address: e.address,
          unit: l.unit,
          amount: l.paid,
          index: l.outputIndex,
          source: l.source.txHash + "#" + l.source.outputIndex,
        })),
      );
    if (e?.area === "schedule" && e.recipient === key)
      add(op, "Schedule release", [
        { address: e.destination ?? address, unit: e.unit, amount: e.released, releasedAda: e.adaReleased, index: e.output },
      ]);
    if (e?.area === "membership" && e.action.kind === "redeem")
      add(op, "Membership redemption", [{ address: e.address, unit: "lovelace", amount: e.amount, source: e.action.vault }]);
    if (e?.area === "card" && e.type === "history" && e.entry.kind === "pay")
      add(
        op,
        "Card payment",
        e.entry.payouts.map((l) => ({ address: l.address, unit: "lovelace", amount: l.lovelace })),
      );
  }
  return { items: [...items.values()], labels };
}

type Header = {
  hash: string;
  block_height: number;
  block_time?: number;
  slot: number;
  fees: number | string;
  valid_contract?: boolean;
  invalid?: boolean;
};

export async function inspectWalletReceipt(
  network: Network,
  key: string,
  item: Candidate,
  labels: AssetLabels,
  accountAddress?: string,
): Promise<WalletReceipt[]> {
  const { provider } = await getChain(network);
  const hash = item.hash;
  if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error();
  const [tx, body] = await Promise.all([
    provider.get("txs/" + hash) as Promise<Header>,
    provider.get("txs/" + hash + "/utxos") as Promise<LedgerBody>,
  ]);
  const valid = tx.valid_contract ?? (network === "devnet" && tx.invalid === false);
  if (tx.hash !== hash || tx.invalid === true || valid !== true || !Number.isSafeInteger(tx.block_height)) throw new Error();
  let time = tx.block_time;
  // Yaci reports the height on the transaction and the time on the block.
  if (!time) {
    const block = await provider.get("blocks/" + tx.block_height);
    if (block.height !== tx.block_height || block.slot !== tx.slot) throw new Error();
    time = block.time;
  }
  if (!time) throw new Error();
  return verifyReceipts(network, key, item, body, tx.block_height, time * 1000, String(tx.fees), labels, accountAddress);
}

export async function walletReport(network: Network, me: Viewer): Promise<WalletReport> {
  if (me.network !== network || !belongsTo(network, me.keyHash, me.address)) throw new Error("Connect this wallet again.");
  const report: WalletReport = { address: me.address, receipts: [], missing: [] };
  const { items, labels } = await candidates(network, me.keyHash, me.address);
  if (!items.length) return report;
  async function inspect(item: Candidate) {
    try {
      report.receipts.push(...(await inspectWalletReceipt(network, me.keyHash, item, labels)));
    } catch {
      // A missing transaction can indicate a rollback or provider failure. The
      // wallet can still inspect other evidence but cannot export an incomplete file.
      report.missing.push(item.hash);
    }
  }
  for (let i = 0; i < items.length; i += 2) await Promise.all(items.slice(i, i + 2).map(inspect));
  report.receipts.sort((a, b) => b.time - a.time || a.hash.localeCompare(b.hash) || a.index - b.index);
  return report;
}
