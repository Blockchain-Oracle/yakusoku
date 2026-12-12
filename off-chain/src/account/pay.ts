// A payment out of the account's wallet.
//
// The wallet pays its own fee: nothing of the signer's is spent but the
// collateral, and nothing returns to them, so the payee allow list sees only
// payees and the wallet. The account's rules keep a running state in the
// wallet datum (each asset's spend this period, each payee's total); this
// module works out the next state exactly as `account_rules` does on chain,
// so the transaction carries the state the validator expects.

import {
  collateral,
  deserializeAddress,
  guard,
  mConStr0,
  metadata,
  minCoin,
  networkId,
  output,
  referenceInput,
  spend,
  type TxBuilder,
  TxBuildError,
  type UTxO,
  validity,
  withdrawal,
  type BuiltTx,
  type PartEntry,
  type TxWallet,
} from "@meshsdk/core";
import { walletDatumToData, walletSpendRedeemer } from "@contracts-library/meshjs";
import type { Credential } from "@contracts-library/meshjs";

import { amountLabel, type AssetClass, rulesStateToData, type RulesState, type Need, tokenLabel, unitOf } from "./data.js";
import { pickCollateral } from "./collateral.js";
import { fromStore } from "./create.js";
import type { Loaded } from "./state.js";
import { valueOf } from "./state.js";
import type { Script } from "./scripts.js";

const UNIT = mConStr0([]);

/** One output of a payment. Lovelace left out is the output's minimum. */
export type Payout = {
  address: string;
  assets: Record<string, bigint>;
  /** Who the payee totals count it for, when not the address itself (a stream, a vesting). */
  payee?: Credential;
  datum?: Parameters<typeof output>[0]["datum"];
  /** Value already in an input this output continues (a card's own balance): it leaves nothing. */
  keeps?: Record<string, bigint>;
  /** A label, for a redeemer that points at this output. */
  label?: string;
};

/** Why the account's rules would refuse a payment, in words a person reads. */
export class Refused extends Error {
  constructor(
    readonly label: string,
    message: string,
  ) {
    super(message);
  }
}

const periodEnd = (time: number, interval: number) => (Math.floor(time / interval) + 1) * interval;

export function credentialOfAddress(address: string): Credential {
  const d = deserializeAddress(address);
  return d.scriptHash ? { kind: "script", hash: d.scriptHash } : { kind: "key", hash: d.pubKeyHash };
}

const sameCredential = (a: Credential, b: Credential) => a.kind === b.kind && a.hash === b.hash;
const sameAsset = (a: AssetClass, b: AssetClass) => a.policy === b.policy && a.name === b.name;

/** Who must sign beyond the floor for this spend, if a tier asks for more. */
export function needs(
  loaded: Loaded,
  outflow: Map<string, bigint>,
  lower: number,
): { members: number; overseers: boolean } {
  let members = 0;
  let overseers = false;
  for (const at of loaded.terms.record.assets) {
    const out = outflow.get(unitOf(at.asset)) ?? 0n;
    if (out === 0n) continue;
    const spent = carried(loaded.wallet!.rules, at.asset, periodEnd(lower, at.interval)) + out;
    for (const tier of at.tiers) {
      if (spent <= tier.over) continue;
      const n: Need = tier.needs;
      if (n === "overseers") overseers = true;
      else members = Math.max(members, n.members);
    }
  }
  return { members, overseers };
}

const signedCount = (keys: string[], signers: string[]) => keys.filter((k) => signers.includes(k)).length;

function carried(state: RulesState, asset: AssetClass, period: number): bigint {
  const previous = state.periods.find((p) => sameAsset(p.asset, asset));
  return previous && previous.period === period ? previous.spent : 0n;
}

/**
 * The next state of the account's rules for a spend that takes `outflow` out
 * of the wallet and pays `paid` (credential, unit, amount), valid from
 * `lower` until `upper`. Throws `Refused` with the validator's own label for
 * every promise the spend would break.
 */
export function nextState(
  loaded: Loaded,
  outflow: Map<string, bigint>,
  paid: { payee: Credential; unit: string; amount: bigint }[],
  lower: number,
  upper: number,
  signers: string[] = [],
  voted = false,
): RulesState {
  const terms = loaded.terms.record;
  const current = loaded.wallet!.rules;
  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const datum = loaded.wallet!.datum;
  if (
    !sameSet(datum.spenders.map((e) => e.scriptHash), terms.rules) ||
    !sameSet(datum.depositors.map((e) => e.scriptHash), terms.depositors)
  )
    throw new Refused("rules out of date: swap them first", "The terms changed: swap the wallet's rules before paying.");
  if (loaded.control.record.paused) throw new Refused("the account is paused", "The account is paused.");
  if (terms.endDate !== null && upper > terms.endDate)
    throw new Refused("after the end date", "The account's end date has passed.");
  if (terms.mode.kind === "community" && !voted)
    throw new Refused("not voted", "This account spends only what its holders vote for.");

  const periods = terms.assets.map((at) => {
    const out = outflow.get(unitOf(at.asset)) ?? 0n;
    const period = periodEnd(lower, at.interval);
    const spent = carried(current, at.asset, period) + out;
    if (upper > period) throw new Refused("one period per payment", "A payment must fall inside one period.");
    if (at.cap !== null && spent > at.cap)
      throw new Refused(
        "over the period's cap",
        `This would bring this period's spending to ${amountLabel(unitOf(at.asset), spent)}, past its cap of ${amountLabel(unitOf(at.asset), at.cap)}.`,
      );
    if (out > 0n)
      for (const tier of at.tiers) {
        if (spent <= tier.over) continue;
        const met =
          tier.needs === "overseers"
            ? signedCount(loaded.control.record.overseers, signers) >= loaded.control.record.overseerThreshold
            : signedCount(loaded.signers.members, signers) >= tier.needs.members;
        if (!met)
          throw new Refused(
            "needs a higher approval tier",
            tier.needs === "overseers"
              ? `Over ${amountLabel(unitOf(at.asset), tier.over)} this period, the overseers must approve.`
              : `Over ${amountLabel(unitOf(at.asset), tier.over)} this period, ${tier.needs.members} signers must approve.`,
          );
      }
    return { asset: at.asset, period, spent };
  });

  const paidTotals = terms.payees.map((pt) => {
    const now = paid
      .filter((p) => sameCredential(p.payee, pt.payee) && p.unit === unitOf(pt.asset))
      .reduce((sum, p) => sum + p.amount, 0n);
    const before = current.paid.find((p) => sameCredential(p.payee, pt.payee) && sameAsset(p.asset, pt.asset));
    const total = (before?.paid ?? 0n) + now;
    if (total > pt.total)
      throw new Refused(
        "over a payee's total",
        `This would pay them ${amountLabel(unitOf(pt.asset), total)} in all, past their total of ${amountLabel(unitOf(pt.asset), pt.total)}.`,
      );
    return { payee: pt.payee, asset: pt.asset, paid: total };
  });

  return { periods, paid: paidTotals };
}

export type PaymentEvidence = { kind: "file" | "link"; sha256: string };

/** PAY-08. The label and metadata format are part of the payment specification.
 * Only a digest and its interpretation are public. Never forward extra fields. */
export function paymentEvidencePart(evidence: PaymentEvidence) {
  if (!evidence || (evidence.kind !== "file" && evidence.kind !== "link") ||
      typeof evidence.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(evidence.sha256) ||
      Object.keys(evidence).some(k => k !== "kind" && k !== "sha256"))
    throw new Error("Payment evidence needs a file or link and a lowercase SHA-256 digest.");
  return metadata({ metadataLabel: 0x594b5355, value: ["yakusoku-v1", evidence.kind, evidence.sha256] });
}

export type PayInput = {
  /** One optional fingerprint for the whole payment, including every payee in a batch. */
  evidence?: PaymentEvidence;
  builder: TxBuilder;
  loaded: Loaded;
  payouts: Payout[];
  /** Key hashes that sign (members, and overseers when a tier asks). */
  signers: string[];
  /** The wallet that pays nothing but puts up collateral and signs. */
  payer: TxWallet;
  /** POSIX ms the payment is valid from: the chain's time, at a slot start. */
  from: number;
  /** How long the payment stays valid (ms); cut to the period's end. */
  ttlMs?: number;
  /** More of the same transaction: the spend of an output a payout continues, and its rules. */
  parts?: PartEntry[];
  /** The transaction carries a won vote (a DAO execution's parts): a Community account's payments need one. */
  voted?: boolean;
  /**
   * An exact end of validity, at a slot start, for parts that read it (a bond
   * join's certificate starts there). It must fall inside the payment's period.
   */
  until?: number;
};

export type PayPlan = { tx: BuiltTx; next: RulesState; fee: bigint; from: number; until: number };

/** Builds a payment, the fee taken from the wallet. Throws `Refused` before building one that would fail. */
export async function buildPayment(p: PayInput): Promise<PayPlan> {
  const { loaded, builder } = p;
  const evidence = p.evidence === undefined ? [] : [paymentEvidencePart(p.evidence)];
  if (!loaded.wallet) throw new Refused("closed", "The account is closed.");
  const wallet = loaded.wallet;
  const { scripts } = loaded;
  const stored = loaded.stored;
  if (!stored.wallet || !stored.accountRules) throw new Error("The account's script store is missing a script");

  const chain = await builder.chain();
  const params = chain.params;

  // Each payout's full value (what it keeps included), its lovelace at least
  // the output's minimum; `leaves` is what of it comes out of the wallet.
  const outs = p.payouts.map((po) => {
    const keeps = po.keeps ?? {};
    const value: Record<string, bigint> = { ...keeps };
    for (const [unit, q] of Object.entries(po.assets)) value[unit] = (value[unit] ?? 0n) + q;
    const part = output({ address: po.address, value, datum: po.datum });
    const min = minCoin(part, params);
    if ((value.lovelace ?? 0n) < min) value.lovelace = min;
    const leaves = Object.fromEntries(Object.entries(value).map(([unit, q]) => [unit, q - (keeps[unit] ?? 0n)]).filter(([, q]) => (q as bigint) > 0n));
    return { ...po, value, leaves: leaves as Record<string, bigint> };
  });

  // The smart wallet itself asks for the signers record's threshold (with no
  // label when it refuses), whatever the tiers ask on top.
  const { members, threshold } = loaded.signers;
  const count = signedCount(members, p.signers);
  if (count < threshold)
    throw new Refused("not enough signers", `${threshold} of the account's ${members.length} signers must approve; ${count} of those named are signers.`);

  // The allow list counts every output not back at the wallet, by full address.
  const allowed = scripts.allowed;
  if (allowed)
    for (const o of outs)
      if (!allowed.includes(o.address) && deserializeAddress(o.address).scriptHash !== scripts.scripts.wallet.hash)
        throw new Refused("not a payee", `${o.address} isn't one of the account's payees: add it with a terms change first.`);

  const terms = loaded.terms.record;
  const lower = builder.timeAt(builder.slotAt(p.from, "up"));
  const periodEnds = terms.assets.map((at) => periodEnd(lower, at.interval));
  const cap = Math.min(lower + (p.ttlMs ?? 10 * 60_000), ...periodEnds, terms.endDate ?? Infinity);
  const upper = p.until ?? builder.timeAt(builder.slotAt(cap));
  if (p.until !== undefined && (p.until <= lower || p.until > cap || builder.timeAt(builder.slotAt(p.until)) !== p.until))
    throw new Error(`The payment's end of validity (${p.until}) must be a slot start after ${lower} and by ${cap}`);

  const balance = valueOf(wallet.utxo);
  // Payee totals count each output's whole value, as the chain does (a card
  // under a total counts its balance again at each top-up: conservative).
  const paid = outs.flatMap((o) =>
    Object.entries(o.value).map(([unit, amount]) => ({
      payee: o.payee ?? credentialOfAddress(o.address),
      unit,
      amount,
    })),
  );

  const collateralUtxo = await pickCollateral(p.payer);
  let fee = 600_000n;
  for (let attempt = 0; attempt < 4; attempt++) {
    const outflow = new Map<string, bigint>();
    for (const o of outs) for (const [unit, q] of Object.entries(o.leaves)) outflow.set(unit, (outflow.get(unit) ?? 0n) + q);
    outflow.set("lovelace", (outflow.get("lovelace") ?? 0n) + fee);

    const remaining: Record<string, bigint> = {};
    for (const [unit, q] of balance) {
      const left = q - (outflow.get(unit) ?? 0n);
      if (left < 0n) throw new Refused("not enough", `The account holds too little ${tokenLabel(unit)}.`);
      if (left > 0n) remaining[unit] = left;
    }

    const next = nextState(loaded, outflow, paid, lower, upper, p.signers, p.voted);
    const datum = {
      spenders: wallet.datum.spenders.map((e) => ({
        scriptHash: e.scriptHash,
        data: e.scriptHash === scripts.scripts.accountRules.hash ? rulesStateToData(next) : 0,
      })),
      depositors: wallet.datum.depositors.map((e) => ({ scriptHash: e.scriptHash, data: 0 })),
    };

    const parts = [
      p.signers.map((keyHash) => guard.pubKey({ keyHash })),
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.signers.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      spend.plutus({
        utxo: wallet.utxo,
        script: fromStore(scripts.scripts.wallet, stored.wallet),
        redeemer: { data: walletSpendRedeemer() },
      }),
      scripts.spenders.map((rule: Script) =>
        withdrawal.plutus({
          script:
            rule.hash === scripts.scripts.accountRules.hash
              ? fromStore(rule, stored.accountRules!)
              : { code: rule.code, version: rule.version },
          redeemer: { data: UNIT },
          amount: 0n,
        }),
      ),
      outs.map((o) => output({ label: o.label, address: o.address, value: o.value, datum: o.datum })),
      p.parts ?? [],
      ...evidence,
      output({
        label: "wallet",
        address: wallet.utxo.output.address,
        value: remaining,
        datum: { type: "inline", data: walletDatumToData(datum) },
      }),
      validity({ from: lower, until: upper }),
      collateral({ utxo: collateralUtxo }),
      // A co-signer's wallet owns no input of a payment; Lace refuses to sign
      // a body that states no network unless it spends one of its own UTxOs.
      networkId({ network: loaded.scripts.settings.networkId === 1 ? "mainnet" : "testnet" }),
    ];

    try {
      const tx = await builder.build(parts, { payer: p.payer, fee, canSelect: () => false });
      return { tx, next, fee, from: lower, until: upper };
    } catch (e) {
      if (e instanceof TxBuildError && e.code === "FEE_TOO_LOW") {
        const d = e.details as { minFee: bigint };
        fee = d.minFee + 2_000n;
        continue;
      }
      throw libraryRefusal(e, loaded) ?? e;
    }
  }
  throw new Error("The payment's fee would not settle");
}

/**
 * The library's own spending rules (the payee list, the fee cap) print no
 * label when they refuse, so a failure in one is named by its script's hash.
 */
export function libraryRefusal(e: unknown, loaded: Loaded): Refused | null {
  const hash = /script: ([0-9a-f]{56})/.exec(e instanceof Error ? e.message : String(e))?.[1];
  const { scripts, settings } = loaded.scripts;
  if (!hash) return null;
  if (hash === scripts.feeCap.hash)
    return new Refused(
      "over the fee cap",
      `Its fee would pass the account's cap on fees, ₳${Number(settings.maxFee) / 1e6}: send it as smaller payments.`,
    );
  if (scripts.allowList && hash === scripts.allowList.hash)
    return new Refused("not a payee", "It pays an address that isn't one of the account's payees: add it with a terms change first.");
  return null;
}
