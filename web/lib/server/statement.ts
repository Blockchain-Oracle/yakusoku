import "server-only";
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { Loaded } from "yakusoku-off-chain";
import { getDb } from "../db";
import { openings, operations } from "../db/schema";
import {accessFor} from "./access";
import { loadProject, roleOf, type AccountView, type ProjectRow } from "./accounts";
import { getChain } from "./chain";
import { offchainServer } from "./offchain";
import { listPayments, paymentView, type PaymentRow } from "./payments";
import { ruleResults, spendingEnvelope } from "./payment-record";
import { paymentAssetLabels } from "./payment-asset-labels";
import { checkPaymentHeader, paymentOutputs, requirePayment, sameKeys, type PaymentHeader } from "../payment-record";
import type { LedgerBody } from "./wallet-receipts";
import { evidenceOfTx } from "../payment-evidence";
import { readTx } from "../tx-read";
import { clean } from "../format";
import { decodeAddress, shortAddress } from "../address";
import { itemTitle } from "../item-words";
import { journal, sameFunds, type Funds, type Statement, type Period, type Change, type Movement, type Posting } from "../statement";

type Output = LedgerBody["outputs"][number];
type Records = { wallet: string; control: string; terms: string; signers: string };
type Chain = Awaited<ReturnType<typeof getChain>>;
const hashPattern = /^[0-9a-f]{64}$/;
function funds(amount: Output["amount"], marker: string) {
  const values: Funds = new Map();
  for (const a of amount) {
    requirePayment(
      !values.has(a.unit) &&
        /^(lovelace|[0-9a-f]{56}(?:[0-9a-f]{2}){0,32})$/.test(a.unit) &&
        /^\d+$/.test(a.quantity) &&
        BigInt(a.quantity) > 0n,
    );
    values.set(a.unit, BigInt(a.quantity));
  }
  requirePayment(values.get(marker) === 1n && values.has("lovelace"));
  values.delete(marker);
  return values;
}
async function blockRecord(chain: Chain, hash: string) {
  requirePayment(hashPattern.test(hash));
  const [h, body] = await Promise.all([
    chain.provider.get("txs/" + hash) as Promise<PaymentHeader>,
    chain.provider.get("txs/" + hash + "/utxos") as Promise<LedgerBody>,
  ]);
  requirePayment(
    h.hash === hash &&
      body.hash === hash &&
      h.invalid !== true &&
      (h.valid_contract ?? (chain.network === "devnet" && h.invalid === false)),
  );
  requirePayment(
    Number.isSafeInteger(h.block_height) && h.block_height > 0 && Number.isSafeInteger(h.slot) && /^\d+$/.test(String(h.fees)),
  );
  let seconds = h.block_time;
  if (!seconds) {
    const block = await chain.provider.get("blocks/" + h.block_height);
    requirePayment(block.height === h.block_height && block.slot === h.slot);
    seconds = block.time;
  }
  requirePayment(seconds && seconds > 0 && Number.isSafeInteger(seconds));
  return { h, body, at: seconds * 1000 };
}
type RecordAt = Awaited<ReturnType<typeof blockRecord>>;
function participant(view: AccountView, key: string) {
  const person = [...view.members, ...view.overseers, ...view.payees].find((m) => m.key === key);
  return { key, label: clean(person?.label ?? "") };
}
function destination(view: AccountView, address: string) {
  const account = Object.entries(view.addresses).find(([, v]) => v === address)?.[0];
  if (account)
    return (
      (
        { milestone: "Milestone escrow", vesting: "Vesting contract", stream: "Continuous pay", wallet: "Treasury" } as Record<
          string,
          string
        >
      )[account] ?? "Account " + account
    );
  return clean(view.payees.find((p) => p.address === address)?.label ?? shortAddress(address));
}
async function describe(
  view: AccountView,
  loaded: Loaded,
  tx: RecordAt,
  p: PaymentRow | undefined,
  signedTx: string | undefined,
  lead: string | undefined,
  prior: string,
  opening: boolean,
  feeSource: Movement["feeSource"],
  credit: boolean,
) {
  const { h, body, at } = tx;
  const m: Movement = {
    hash: h.hash,
    block: h.block_height,
    time: new Date(at).toISOString(),
    title: opening ? "Opening deposit" : credit ? "Deposit" : "Account movement",
    reason: "",
    reference: prior,
    proposer: null,
    signers: [],
    rules: [opening ? "Account marker issued." : "Account marker and balance verified."],
    evidence: "",
    invoice: "",
    payment: "",
    fee: String(h.fees),
    feeSource,
  };
  const parts: Posting[] = [];
  const { resolveTxHash, signedKeyHashes } = await offchainServer();
  if (!p) {
    if (signedTx) {
      requirePayment(resolveTxHash(signedTx) === h.hash);
      m.signers = (await signedKeyHashes(signedTx)).map((k) => participant(view, k));
    }
    const key = lead && decodeAddress(lead)?.paymentHash;
    if (key) m.proposer = participant(view, key);
    return { m, parts };
  }
  const q = paymentView(p);
  requirePayment(q.txHash === h.hash && resolveTxHash(q.tx) === h.hash);
  const data = readTx(q.tx);
  const signed = await signedKeyHashes(q.tx);
  requirePayment(String(data.fee) === m.fee && sameKeys(q.signers, signed) && sameKeys(q.signed, signed));
  m.title = itemTitle(p.kind, p.number, p.detail);
  if (q.detail.invoice) m.title = "Invoice payment";
  if (p.kind === "recovery") m.title = "Milestone return";
  if (p.kind === "stop") m.title = "Stream balance returned";
  if (p.kind === "vesting") m.title = q.detail.stoppable ? "Continuous pay funded" : "Vesting funded";
  m.reason = clean(p.reason, 2000);
  m.proposer = participant(view, p.drafterKey);
  m.signers = signed.map((k) => participant(view, k));
  m.payment = p.id;
  m.rules = [
    "Network accepted the signed transaction.",
    "Verified " + signed.length + " wallet signature" + (signed.length === 1 ? "." : "s."),
  ];
  const records = JSON.parse(p.spends) as Records;
  if (p.kind === "payment" || p.kind === "grant" || p.kind === "vesting") {
    checkPaymentHeader(view.network, q, data, signed, h);
    requirePayment(records.wallet === prior);
    const evidence = evidenceOfTx(q.tx);
    const envelope = spendingEnvelope({ ...q, evidence }, p.kind, h.auxiliary_data_hash);
    m.rules = await ruleResults(loaded, q, data, records, h, body, envelope.withdrawals);
    m.evidence = envelope.evidence?.sha256 ?? "";
    if (q.detail.invoice) {
      requirePayment(envelope.evidence?.kind === "file");
      m.invoice = m.evidence;
    }
    if (p.kind === "payment") {
      const outputs = paymentOutputs(view.network, q, view.addresses.wallet, view.marker, prior, data, body, new Map());
      for (const out of outputs) {
        const common = { label: out.label || destination(view, out.address), address: out.address, output: out.index };
        parts.push({ ...common, unit: out.unit, amount: -BigInt(out.amount) });
        if (out.unit !== "lovelace")
          parts.push({ ...common, unit: "lovelace", amount: -BigInt(out.ada), label: common.label + " · Output minimum" });
      }
    }
  }
  return { m, parts };
}

// Follow the marker-bearing wallet output backwards. This excludes unrelated
// transfers to the same script and never relies on the 50-row Activity feed.
export async function statement(row: ProjectRow, viewer: string, range: Period): Promise<Statement | null> {
  const { loaded, view } = await loadProject(row, { fresh: true });
  const appAccess=!["signer", "overseer"].includes(roleOf(view, viewer) ?? "");
  if(appAccess && (await accessFor(view.network,view.slug,viewer))?.role!=="bookkeeper")return null;
  const network = view.network,
    account = view.addresses.wallet,
    marker = view.marker;
  const chain = await getChain(network);
  const { db } = await getDb();
  const [items, opened, ops] = await Promise.all([
    listPayments(network, view.slug),
    db
      .select({ lead: openings.leadAddress, steps: openings.steps })
      .from(openings)
      .where(and(eq(openings.network, network), eq(openings.slug, view.slug))),
    db
      .select({ hash: operations.hash, signed: operations.signedTx })
      .from(operations)
      .where(and(eq(operations.network, network), eq(operations.project, view.slug))),
  ]);
  const payments = new Map(items.filter((p) => p.txHash).map((p) => [p.txHash, p]));
  const signatures = new Map(ops.map((o) => [o.hash, o.signed]));
  const initial = new Map(opened.flatMap((o) => ((o.steps ?? []) as { txHash: string }[]).map((s) => [s.txHash, o.lead] as const)));
  const marked = (o: Output) => o.address === account && o.amount.some((a) => a.unit === marker);
  const start = Date.parse(range.from),
    end = Date.parse(range.through) + 86400000;
  let ref = view.walletRef;
  let closing: Funds | undefined,
    anchor = "";
  let cursor: Funds = new Map(view.balances.map((b) => [b.unit, BigInt(b.quantity)]));
  const seen = new Set<string>(),
    changes: Change[] = [];
  let latest = Infinity;
  if (!ref) {
    // A closed wallet has no continuing output. Only accept a spend that
    // demonstrably consumed its marker and did not recreate it.
    requirePayment(view.closed);
    const recent = (await chain.provider.get("addresses/" + account + "/transactions?order=desc&count=100")) as { tx_hash: string }[];
    for (const { tx_hash: hash } of recent) {
      const { body } = await blockRecord(chain, hash);
      if (body.inputs.some((i) => !i.reference && !i.collateral && marked(i)) && !body.outputs.some(marked)) {
        ref = hash + "#closed";
        break;
      }
    }
    requirePayment(ref);
  }
  while (ref) {
    const [hash, index] = ref.split("#");
    requirePayment(!seen.has(hash));
    seen.add(hash);
    const tx = await blockRecord(chain, hash);
    const { body, at, h } = tx;
    requirePayment(at <= latest);
    latest = at;
    const outputs = body.outputs.filter((o) => !o.collateral && marked(o));
    const inputs = body.inputs.filter((i) => !i.collateral && !i.reference);
    requirePayment(inputs.length > 0 && new Set(inputs.map((i) => i.tx_hash + "#" + i.output_index)).size === inputs.length);
    if (network === "devnet") requirePayment(inputs.length === (h as PaymentHeader & { utxo_count: number }).utxo_count);
    const previous = inputs.filter(marked);
    const closed = index === "closed";
    requirePayment(
      previous.length <= 1 &&
        (closed ? outputs.length === 0 && previous.length === 1 : outputs.length === 1 && String(outputs[0].output_index) === index),
    );
    const after = closed ? new Map<string, bigint>() : funds(outputs[0].amount, marker);
    requirePayment(sameFunds(cursor, after));
    if (at < end && !closing) {
      closing = after;
      anchor = ref;
    }
    if (at < start) break;
    const prev = previous[0];
    if (!prev) requirePayment(initial.has(hash) || (!initial.size && !inputs.some((i) => i.address === account)));
    if (prev) requirePayment(hashPattern.test(prev.tx_hash) && Number.isSafeInteger(prev.output_index) && prev.output_index >= 0);
    const before = prev ? funds(prev.amount, marker) : new Map<string, bigint>();
    const prior = prev ? prev.tx_hash + "#" + prev.output_index : "";
    if (at < end) {
      const feeSource = !prev
        ? "separate"
        : inputs.length === 1
          ? "treasury"
          : (after.get("lovelace") ?? 0n) >= (before.get("lovelace") ?? 0n)
            ? "separate"
            : "mixed";
      const delta = new Map(
        [...new Set([...before.keys(), ...after.keys()])].map((unit) => [unit, (after.get(unit) ?? 0n) - (before.get(unit) ?? 0n)]),
      );
      if (feeSource === "treasury") delta.set("lovelace", (delta.get("lovelace") ?? 0n) + BigInt(h.fees));
      const credit = [...delta.values()].some((n) => n > 0n) && ![...delta.values()].some((n) => n < 0n);
      const { m, parts } = await describe(
        view,
        loaded,
        tx,
        payments.get(hash),
        signatures.get(hash) ?? undefined,
        initial.get(hash),
        prior,
        !prev,
        feeSource,
        credit,
      );
      if (closed) m.title = "Account closed";
      if (!parts.length) {
        const outside = inputs.filter((i) => i.address !== account);
        const from = new Set(outside.map((i) => i.address));
        const to = body.outputs.filter((o) => o.address !== account && !o.collateral);
        const address = credit ? (from.size === 1 ? outside[0].address : "") : to.length === 1 ? to[0].address : "";
        for (const [unit, amount] of delta)
          if (amount !== 0n) parts.push({ unit, amount, address, label: address ? destination(view, address) : m.title });
      }
      changes.push({ movement: m, before, after, parts });
    }
    cursor = before;
    ref = prior || null;
  }
  closing ??= new Map();
  const labels = await paymentAssetLabels(view, [
    ...new Set([...cursor.keys(), ...closing.keys(), ...changes.flatMap((c) => c.parts.map((p) => p.unit))]),
  ]);
  const data = {
    ...range,
    project: view.slug,
    name: clean(view.name),
    network,
    account,
    anchor,
    ...journal(cursor, closing, changes.reverse(), labels),
  };
  const fresh = await loadProject(row, { fresh: true });
  if(appAccess && (await accessFor(view.network,view.slug,viewer))?.role!=="bookkeeper")return null;
  requirePayment(fresh.view.walletRef === view.walletRef && roleOf(fresh.view, viewer) === roleOf(view, viewer));
  return { ...data, fingerprint: createHash("sha256").update(JSON.stringify(data)).digest("hex") };
}
