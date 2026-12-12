import "server-only";
import { Decoder } from "cbor-x";
import type { Loaded } from "yakusoku-off-chain";
import { clean, money } from "../format";
import { NETWORK, type Network } from "../networks";
import { cliffLabel } from "../cliff";
import { evidenceOfTx, signedMetadata } from "../payment-evidence";
import { checkPaymentHeader, paymentOutputs, requirePayment, sameKeys, type PaymentHeader, type PaymentRecord } from "../payment-record";
import { readTx, type ReadTx } from "../tx-read";
import { loadProject, projectRow, roleOf } from "./accounts";
import { getChain } from "./chain";
import { offchain, offchainServer } from "./offchain";
import { paymentAssetLabels } from "./payment-asset-labels";
import { getPayment, paymentView, type PaymentView } from "./payments";
import { belongsTo, type LedgerBody } from "./wallet-receipts";

const decoder = new Decoder({ mapsAsObjects: false, useRecords: false });

/** Only the auxiliary bytes bound to signed body field 7 can supply a fingerprint.
 * A stale view, an unrecognized commitment or a conflicting indexer hash fails closed. */
export function receiptEnvelope(p: Pick<PaymentView, "tx" | "evidence">, auxiliaryHash?: string | null) {
  return spendingEnvelope(p, "payment", auxiliaryHash);
}

export function spendingEnvelope(p: Pick<PaymentView, "tx" | "evidence">, kind: string, auxiliaryHash?: string | null) {
  const [body, , valid, auxiliary] = decoder.decode(Buffer.from(p.tx, "hex"));
  requirePayment(valid === true && body instanceof Map);
  const evidence = evidenceOfTx(p.tx);
  if (body.has(7) || auxiliary != null || auxiliaryHash || p.evidence) {
    const commitment = body.get(7);
    // Vesting can commit to a cliff schedule instead of payment evidence.
    const cliff = kind === "vesting" ? signedMetadata(p.tx, cliffLabel) : null;
    requirePayment(
      (Array.isArray(cliff) && cliff.length === 3 && cliff[0] === "yakusoku-cliff-v1" && !p.evidence ||
        evidence && p.evidence?.kind === evidence.kind && p.evidence.sha256 === evidence.sha256) &&
        commitment instanceof Uint8Array &&
        (!auxiliaryHash || Buffer.from(commitment).toString("hex") === auxiliaryHash),
    );
  }
  return { evidence, withdrawals: body.get(5) as unknown };
}

type Records = Record<"wallet" | "control" | "terms" | "signers", string>;

/** The current account determines access. The referenced records at the time
 * of payment determine which signers, limits and scripts were in force. */
export async function ruleResults(
  loaded: Loaded,
  p: PaymentView,
  tx: ReadTx,
  records: Records,
  header: PaymentHeader,
  ledger: LedgerBody,
  withdrawals: unknown,
): Promise<string[]> {
  const lib = await offchain();
  const { a, addresses, parts, scripts, settings } = loaded.scripts;
  const refs = header.reference_inputs ?? ledger.inputs.filter((i) => i.reference);
  function datum(key: "control" | "terms" | "signers", token: string) {
    const ref = records[key];
    requirePayment(tx.referenceInputs.some((i) => i.txHash + "#" + i.index === ref));
    const found = refs.filter((i) => i.tx_hash + "#" + i.output_index === ref);
    requirePayment(
      found.length === 1 &&
        found[0].address === addresses[key] &&
        found[0].inline_datum &&
        found[0].amount.some((x) => x.unit === token && x.quantity === "1"),
    );
    return found[0].inline_datum;
  }
  const control = lib.controlOf(datum("control", a + lib.CONTROL_TOKEN));
  const signers = lib.walletConfigOf(lib.settingsOf(datum("signers", parts.signers + lib.SETTINGS_TOKEN)).current);
  const terms = lib.termsOf(lib.settingsOf(datum("terms", parts.terms + lib.SETTINGS_TOKEN)).current, settings.networkId);
  const members = p.signed.filter((key) => signers.members.includes(key));
  requirePayment(
    control.parts.wallet === parts.wallet &&
      !control.paused &&
      !control.closed &&
      signers.threshold > 0 &&
      members.includes(p.drafterKey) &&
      members.length >= signers.threshold &&
      p.signed.every((key) => members.includes(key) || control.overseers.includes(key)),
  );

  // Body field 5 contains the zero-value script withdrawals that run the rules.
  requirePayment(withdrawals instanceof Map);
  const rules = [...withdrawals].map(([key, amount]) => {
    requirePayment(key instanceof Uint8Array && key.length === 29 && key[0] === 0xf0 + settings.networkId && BigInt(amount) === 0n);
    return Buffer.from(key.subarray(1)).toString("hex");
  });
  const continuation = tx.outputs.find((o) => o.address === addresses.wallet);
  requirePayment(continuation?.inlineDatum && sameKeys(rules, terms.rules) && rules.includes(scripts.accountRules.hash));
  const resulting = lib.walletStateOf(continuation.inlineDatum);
  requirePayment(
    sameKeys(
      rules,
      resulting.spenders.map((s) => s.scriptHash),
    ),
  );
  const state = lib.rulesStateOf(resulting.spenders.find((s) => s.scriptHash === scripts.accountRules.hash)!.data);
  const checks = [
    `${members.length} account ${members.length === 1 ? "member signed" : "members signed"} (${signers.threshold} required).`,
    `The network accepted all ${rules.length} spending rules in the referenced account terms.`,
  ];
  if (rules.includes(scripts.feeCap.hash)) {
    requirePayment(tx.fee <= BigInt(settings.maxFee));
    checks.push(`The fee was within the ${money("lovelace", settings.maxFee).value} ADA limit.`);
  }
  if (scripts.allowList && rules.includes(scripts.allowList.hash)) checks.push("Every destination passed the recipient allowlist.");
  const caps = terms.assets.filter((asset) => asset.cap !== null);
  for (const cap of caps) {
    const period = state.periods.find((r) => lib.unitOf(r.asset) === lib.unitOf(cap.asset));
    requirePayment(period && period.spent <= cap.cap!);
  }
  if (caps.length) checks.push("The resulting balances were within the period spending limits.");
  return checks;
}

export async function paymentRecord(network: Network, id: string, viewerKey: string): Promise<PaymentRecord | null> {
  const row = await getPayment(network, id);
  if (!row || row.network !== network || row.id !== id || row.kind !== "payment" || row.state !== "confirmed" || !row.confirmedAt)
    return null;
  const project = await projectRow(network, row.project);
  if (!project || project.network !== network || project.slug !== row.project) return null;
  const { view, loaded } = await loadProject(project, { fresh: true });
  if (
    view.network !== network ||
    view.slug !== row.project ||
    roleOf(view, viewerKey) !== "signer" ||
    !loaded.signers.members.includes(viewerKey)
  )
    return null;

  const account = view.addresses.wallet;
  const p = paymentView(row);
  const records = JSON.parse(row.spends) as Records;
  const { resolveTxHash, signedKeyHashes } = await offchainServer();
  requirePayment(
    account === loaded.scripts.addresses.wallet &&
      loaded.scripts.settings.networkId === NETWORK[network].networkId &&
      belongsTo(network, p.drafterKey, row.drafterAddress) &&
      /^[a-f0-9]{64}$/.test(p.txHash) &&
      resolveTxHash(p.tx) === p.txHash,
  );
  const tx = readTx(p.tx);
  const chain = await getChain(network);
  requirePayment(chain.network === network && chain.networkId === tx.networkId);
  const [header, ledger, signed, labels] = await Promise.all([
    chain.provider.get("txs/" + p.txHash) as Promise<PaymentHeader>,
    chain.provider.get("txs/" + p.txHash + "/utxos") as Promise<LedgerBody>,
    signedKeyHashes(p.tx),
    paymentAssetLabels(
      view,
      p.payouts.map((line) => line.unit),
    ),
  ]);
  checkPaymentHeader(network, p, tx, signed, header);
  const outputs = paymentOutputs(network, p, account, view.marker, records.wallet, tx, ledger, labels);
  const { evidence, withdrawals } = receiptEnvelope(p, header.auxiliary_data_hash);
  const rules = await ruleResults(loaded, p, tx, records, header, ledger, withdrawals);
  let time = header.block_time;
  if (!time) {
    const block = await chain.provider.get("blocks/" + header.block_height);
    requirePayment(block.height === header.block_height && block.slot === header.slot);
    time = block.time;
  }
  requirePayment(time && time > 0 && Number.isSafeInteger(time));
  const people = [...view.members, ...view.overseers];
  return {
    network,
    id,
    number: p.number,
    project: clean(view.name),
    slug: row.project,
    account,
    input: records.wallet,
    txHash: p.txHash,
    block: header.block_height,
    confirmedAt: new Date(time * 1000).toISOString(),
    fee: String(tx.fee),
    reason: clean(p.reason, 2000),
    outputs,
    rules,
    evidence,
    approvers: tx.requiredSigners.map((key) => ({
      key,
      drafter: key === p.drafterKey,
      label: clean(people.find((person) => person.key === key)?.label ?? "") || null,
    })),
  };
}
