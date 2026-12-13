// Cards: a small wallet of its own for one holder (a person or an agent),
// spending alone within the card's cap, while the account can pause or freeze
// it at once and any one signer can revoke it, everything going home.
//
// A card is a library smart wallet `Wg` whose signers record `Pg` names only
// the holder, whose admin is `allowance_admin(A)`, and whose rules are
// `card_rules(A, Wg)` (the account's pause, the card's freeze, its end date),
// the library's per-period ada cap and its fee cap. The card's address joins
// the account's allow list (a payee change) before the account can fund it.

import {
  type BuiltTx,
  certificate,
  collateral,
  type Data,
  guard,
  type IFetcher,
  mConStr0,
  mConStr1,
  minCoin,
  mint,
  output,
  type PartEntry,
  type Payer,
  referenceInput,
  spend,
  type TxBuilder,
  TxBuildError,
  type TxPlan,
  type TxWallet,
  type UTxO,
  validity,
  withdrawal,
} from "@meshsdk/core";
import {
  assetDepositAllowListScript,
  feeCapScript,
  fullRecipientAllowListScript,
  lovelaceSpendingPeriodLimitScript,
  mintRedeemer as settingsMintRedeemer,
  registerWithdrawalScript,
  settingsDatumToData,
  settingsScript,
  smartWalletScript,
  spendingPeriodStateToData,
  walletBurnRedeemer,
  walletCloseRedeemer,
  walletConfigToData,
  walletDatumToData,
  walletDepositRedeemer,
  walletMintRedeemer,
  walletSpendRedeemer,
} from "@contracts-library/meshjs";

import { pickCollateral, networkPart } from "./collateral.js";
import { fromStore, ruleScript } from "./create.js";
import { amountLabel, constr, decode, int, SETTINGS_TOKEN, toData, WALLET_TOKEN } from "./data.js";
import { sameDatum } from "./deposit.js";
import { type Payout, Refused } from "./pay.js";
import { type AccountScripts, named, type OutRef, ours, scriptAddress, scriptCredential, type Script } from "./scripts.js";
import { type Loaded, utxosAt, valueOf, walletStateOf } from "./state.js";

const UNIT = mConStr0([]);

export type CardTerms = {
  /** The holder's payment key hash: the only signer the card needs. */
  holder: string;
  /** The cap's period (ms) and the lovelace it allows per period. */
  interval: number;
  cap: bigint;
  /** The highest fee one card payment may pay (lovelace). */
  maxFee: number;
  /** After this (POSIX ms) the card spends no more; null for no end. */
  until: number | null;
  /**
   * Exact addresses the card may pay (the library's payee allow list on the
   * card); absent or null for no list. Its change always goes back to itself.
   */
  payees?: string[] | null;
};

export type CardSeeds = { signers: OutRef; wallet: OutRef };
export type CardRef = { seeds: CardSeeds; terms: CardTerms };

export function deriveCard(account: AccountScripts, ref: CardRef) {
  const { teamAuth, applyNoClose, allowanceAdmin, stakeGuard } = account.scripts;
  const { networkId } = account.settings;
  const t = ref.terms;
  const signers = named(
    settingsScript({
      seedUtxo: ref.seeds.signers,
      proposeAuth: { kind: "script", hash: teamAuth.hash },
      applyAuth: { kind: "script", hash: applyNoClose.hash },
      applyDelay: account.settings.noticeMs,
      settingsTokenName: SETTINGS_TOKEN,
    }),
    "card signers",
  );
  const wallet = named(
    smartWalletScript({
      seedUtxo: ref.seeds.wallet,
      settingsPolicy: signers.hash,
      settingsTokenName: SETTINGS_TOKEN,
      walletTokenName: WALLET_TOKEN,
      admin: { kind: "script", hash: allowanceAdmin.hash },
    }),
    "card",
  );
  const cred = { kind: "script" as const, hash: wallet.hash };
  const until: Data = t.until === null ? mConStr1([]) : mConStr0([t.until]);
  const rules = ours("rules.card_rules", [account.a, scriptCredential(wallet.hash), WALLET_TOKEN, until],account.settings.validatorBuild);
  const limit = named(
    lovelaceSpendingPeriodLimitScript({ wallet: cred, walletTokenName: WALLET_TOKEN, interval: t.interval, maxSpend: Number(t.cap) }),
    "card cap",
  );
  const feeCap = named(feeCapScript({ wallet: cred, walletTokenName: WALLET_TOKEN, maxFee: t.maxFee }), "card fee cap");
  const deposits = named(
    assetDepositAllowListScript({ wallet: cred, walletTokenName: WALLET_TOKEN, allowed: [["", [""]]] }),
    "card deposits",
  );
  // `null` (or absent) is any payee; a list is exactly those payees, so an empty one is a mistake, not "anyone".
  if (t.payees && t.payees.length === 0) throw new Error("A card limited to payees needs at least one payee");
  const payees = t.payees
    ? named(fullRecipientAllowListScript({ wallet: cred, walletTokenName: WALLET_TOKEN, allowed: [...new Set(t.payees)] }), "card payees")
    : null;
  return {
    ref,
    signers,
    wallet,
    rules,
    limit,
    feeCap,
    deposits,
    payees,
    spenders: (payees ? [rules, limit, payees, feeCap] : [rules, limit, feeCap]) as Script[],
    depositors: [deposits] as Script[],
    address: scriptAddress(wallet.hash, stakeGuard.hash, networkId),
    signersAddress: scriptAddress(signers.hash, null, networkId),
  };
}

export type CardScripts = ReturnType<typeof deriveCard>;

/** The card's rule data: the cap's state is `{period, acc_spend}`, the rest stateless. */
function cardDatum(card: CardScripts, period: number, spent: bigint) {
  return walletDatumToData({
    spenders: card.spenders.map((x) => ({
      scriptHash: x.hash,
      data: x.hash === card.limit.hash ? spendingPeriodStateToData({ period, accSpend: Number(spent) }) : 0,
    })),
    depositors: card.depositors.map((x) => ({ scriptHash: x.hash, data: 0 })),
  });
}

/** What `allowance_admin(A)` acts on: the card's NFT. */
const cardRefs = (card: CardScripts): Data => [mConStr0([card.wallet.hash, WALLET_TOKEN])];

const plutus = (s: Script) => ({ code: s.code, version: s.version });

/**
 * Issues a card in three steps: two seeds; the card's signers record (the
 * holder alone), launched like the account's own records; then the card's
 * wallet, minted with the signers' threshold, publishing its rules.
 */
export async function planCard(
  builder: TxBuilder,
  loaded: Loaded,
  terms: CardTerms,
  team: string[],
  payer: Payer & { getChangeAddress(): Promise<string> },
  options: { ttlMs?: number } = {},
): Promise<{ plan: TxPlan; card: CardScripts }> {
  const home = await payer.getChangeAddress();
  const { allowanceAdmin: admin } = loaded.scripts.scripts;
  const plan = await builder.plan(
    {
      seeds: [
        ["signers", "wallet"].map((n) => output({ label: `seed:${n}`, address: home, value: { lovelace: 2_000_000n } })),
        // The account's first card puts the card admin at the store; every later card reads it there.
        loaded.stored.allowanceAdmin ? [] : [output({ label: "store:admin", address: loaded.scripts.addresses.store, value: {}, scriptRef: plutus(admin) })],
      ],
    },
    { payer, ttlMs: options.ttlMs ?? 30 * 60_000 },
  );
  const seed = (n: string) => plan.step("seeds").outputs.find((o) => o.label === `seed:${n}`)!;
  const placed = plan.step("seeds").outputs.find((o) => o.label === "store:admin");
  const adminAt: OutRef = loaded.stored.allowanceAdmin ?? { txHash: placed!.txHash, outputIndex: placed!.outputIndex };
  const ref: CardRef = {
    seeds: {
      signers: { txHash: seed("signers").txHash, outputIndex: seed("signers").outputIndex },
      wallet: { txHash: seed("wallet").txHash, outputIndex: seed("wallet").outputIndex },
    },
    terms,
  };
  const card = deriveCard(loaded.scripts, ref);
  const { applyNoClose, allowanceAdmin } = loaded.scripts.scripts;

  await plan.add({
    records: [
      referenceInput({ utxo: loaded.control.utxo }),
      withdrawal.plutus({ script: plutus(applyNoClose), redeemer: { data: UNIT }, amount: 0n }),
      spend.pubKey({ utxo: seed("signers") }),
      mint.plutus({
        script: plutus(card.signers),
        redeemer: { data: (tx) => settingsMintRedeemer(tx.output("signers")) },
        assets: { [SETTINGS_TOKEN]: 1n },
      }),
      // The card's wallet script, kept at the account's store: its mint, every
      // card payment and its revoke read it from here instead of carrying it.
      output({ label: "store:card", address: loaded.scripts.addresses.store, value: {}, scriptRef: plutus(card.wallet) }),
      output({
        label: "signers",
        address: card.signersAddress,
        value: { [card.signers.hash + SETTINGS_TOKEN]: 1n },
        datum: {
          type: "inline",
          data: settingsDatumToData({ current: walletConfigToData({ members: [terms.holder], threshold: 1 }), next: null, nextApply: null }),
        },
      }),
    ],
  });
  const stored = plan.step("records").outputs.find((o) => o.label === "store:card")!;
  const walletRef = { txHash: stored.txHash, outputIndex: stored.outputIndex };
  await plan.add({
    wallet: [
      team.map((keyHash) => guard.pubKey({ keyHash })),
      networkPart(loaded.scripts.settings.networkId),
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.signers.utxo }),
      referenceInput({ utxo: { step: "records", output: "signers" } }),
      withdrawal.plutus({ script: fromStore(allowanceAdmin, adminAt), redeemer: { data: cardRefs(card) }, amount: 0n }),
      [...card.spenders, ...card.depositors].map((x) => registerWithdrawalScript(plutus(x))),
      spend.pubKey({ utxo: seed("wallet") }),
      mint.plutus({
        script: fromStore(card.wallet, walletRef),
        redeemer: { data: (tx) => walletMintRedeemer(tx.output("card")) },
        assets: { [WALLET_TOKEN]: 1n },
      }),
      output({
        label: "card",
        address: card.address,
        value: { [card.wallet.hash + WALLET_TOKEN]: 1n },
        datum: { type: "inline", data: cardDatum(card, 0, 0n) },
      }),
    ],
  });
  return { plan, card };
}

export type LoadedCard = { scripts: CardScripts; utxo: UTxO; signers: UTxO; stored: OutRef | null; period: number; spent: bigint };

/** The card's wallet script: from the store when it sits there. */
const walletScript = (card: LoadedCard) =>
  card.stored ? fromStore(card.scripts.wallet, card.stored) : plutus(card.scripts.wallet);

export async function loadCard(fetcher: IFetcher, loaded: Loaded, ref: CardRef): Promise<LoadedCard | null> {
  const card = deriveCard(loaded.scripts, ref);
  const [wallets, records, store] = await Promise.all([
    utxosAt(fetcher, card.address),
    utxosAt(fetcher, card.signersAddress),
    utxosAt(fetcher, loaded.scripts.addresses.store),
  ]);
  const kept = store.find((u) => u.output.scriptHash === card.wallet.hash);
  const utxo = wallets.find((u) => valueOf(u).get(card.wallet.hash + WALLET_TOKEN) === 1n);
  const signers = records.find((u) => valueOf(u).get(card.signers.hash + SETTINGS_TOKEN) === 1n);
  if (!utxo || !signers) return null;
  const state = walletStateOf(utxo.output.plutusData!).spenders.find((e) => e.scriptHash === card.limit.hash)!;
  const f = constr(state.data).fields;
  return {
    scripts: card,
    utxo,
    signers,
    stored: kept ? { txHash: kept.input.txHash, outputIndex: kept.input.outputIndex } : null,
    period: Number(int(f[0]!)),
    spent: int(f[1]!),
  };
}

const periodEnd = (t: number, interval: number) => (Math.floor(t / interval) + 1) * interval;

/** The holder pays alone; the fee comes from the card and counts toward its cap. */
export async function buildCardPayment(
  builder: TxBuilder,
  loaded: Loaded,
  card: LoadedCard,
  payouts: { address: string; lovelace: bigint }[],
  holder: TxWallet,
  from: number,
): Promise<BuiltTx> {
  const c = card.scripts;
  const t = c.ref.terms;
  if (loaded.control.record.paused) throw new Refused("the account is paused", "The account is paused.");
  if (loaded.control.record.frozen.includes(c.wallet.hash)) throw new Refused("the card is frozen", "This card is frozen.");
  const lower = builder.timeAt(builder.slotAt(from, "up"));
  const period = periodEnd(lower, t.interval);
  const upper = builder.timeAt(builder.slotAt(Math.min(lower + 4 * 60_000, period, t.until ?? Infinity)));
  if (t.until !== null && lower >= t.until) throw new Refused("the card has expired", "This card has passed its end date.");
  const allowed = t.payees ? new Set(t.payees) : null;
  const stranger = allowed && payouts.find((p) => !allowed.has(p.address));
  if (stranger) throw new Refused("not one of the card's payees", "This card may pay only the payees it was issued for.");
  const carried = card.period === period ? card.spent : 0n;
  const held = valueOf(card.utxo);
  const collateralUtxo = await pickCollateral(holder);

  let fee = 500_000n;
  for (let attempt = 0; attempt < 4; attempt++) {
    const out = payouts.reduce((s, p) => s + p.lovelace, 0n) + fee;
    if (carried + out > t.cap)
      throw new Refused(
        "over the card's cap",
        `This would pass the card's cap of ${amountLabel("lovelace", t.cap)} a period: ${amountLabel("lovelace", t.cap > carried ? t.cap - carried : 0n)} is left until ${new Date(period).toUTCString()}. A top-up adds money, not allowance.`,
      );
    const left = new Map(held);
    left.set("lovelace", (left.get("lovelace") ?? 0n) - out);
    if (left.get("lovelace")! < 0n) throw new Refused("not enough", "The card holds too little ada.");
    const parts = [
      guard.pubKey({ keyHash: t.holder }),
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: card.signers }),
      spend.plutus({ utxo: card.utxo, script: walletScript(card), redeemer: { data: walletSpendRedeemer() } }),
      c.spenders.map((x) => withdrawal.plutus({ script: plutus(x), redeemer: { data: UNIT }, amount: 0n })),
      payouts.map((p) => output({ address: p.address, value: { lovelace: p.lovelace } })),
      output({ address: c.address, value: Object.fromEntries(left), datum: { type: "inline", data: cardDatum(c, period, carried + out) } }),
      validity({ from: lower, until: upper }),
      collateral({ utxo: collateralUtxo }),
    ];
    try {
      return await builder.build(parts, { payer: holder, fee, canSelect: () => false });
    } catch (e) {
      if (e instanceof TxBuildError && e.code === "FEE_TOO_LOW") {
        fee = (e.details as { minFee: bigint }).minFee + 2_000n;
        continue;
      }
      // The library's cap and fee cap print no label: name them by hash.
      const hash = /script: ([0-9a-f]{56})/.exec(e instanceof Error ? e.message : String(e))?.[1];
      if (hash === c.feeCap.hash)
        throw new Refused("over the card's fee cap", `Its fee would pass the card's cap on fees, ₳${t.maxFee / 1e6}: pay fewer people at once.`);
      if (hash === c.limit.hash) throw new Refused("over the card's cap", `This would pass the card's cap of ${amountLabel("lovelace", t.cap)} this period.`);
      if (c.payees && hash === c.payees.hash) throw new Refused("not one of the card's payees", "This card may pay only the payees it was issued for.");
      throw e;
    }
  }
  throw new Error("The card payment's fee would not settle");
}

/** Any one signer revokes: the card's NFT burns, its rules unregister, everything goes home. */
export async function buildCardRevoke(
  builder: TxBuilder,
  loaded: Loaded,
  card: LoadedCard,
  signer: string,
  payer: Payer,
): Promise<BuiltTx> {
  if (!loaded.wallet || !loaded.stored.wallet) throw new Error("The account's wallet is closed or its script store is missing");
  const c = card.scripts;
  const home = valueOf(loaded.wallet.utxo);
  for (const [unit, q] of valueOf(card.utxo)) if (unit !== c.wallet.hash + WALLET_TOKEN) home.set(unit, (home.get(unit) ?? 0n) + q);
  const { scripts } = loaded;
  return builder.build(
    [
      guard.pubKey({ keyHash: signer }),
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.signers.utxo }),
      referenceInput({ utxo: card.signers }),
      withdrawal.plutus({ script: ruleScript(loaded, scripts.scripts.allowanceAdmin), redeemer: { data: cardRefs(c) }, amount: 0n }),
      [...c.spenders, ...c.depositors].map((x) =>
        certificate.stakeDeregistration({ stake: { type: "SCRIPT", value: x.hash }, witness: { plutus: plutus(x), redeemer: { data: UNIT } } }),
      ),
      spend.plutus({ utxo: card.utxo, script: walletScript(card), redeemer: { data: walletCloseRedeemer() } }),
      mint.plutus({ script: walletScript(card), redeemer: { data: walletBurnRedeemer() }, assets: { [WALLET_TOKEN]: -1n } }),
      scripts.depositors.map((rule) => withdrawal.plutus({ script: ruleScript(loaded, rule), redeemer: { data: UNIT }, amount: 0n })),
      spend.plutus({
        utxo: loaded.wallet.utxo,
        script: fromStore(scripts.scripts.wallet, loaded.stored.wallet),
        redeemer: { data: (tx) => walletDepositRedeemer(tx.output("wallet")) },
      }),
      output({ label: "wallet", address: loaded.wallet.utxo.output.address, value: Object.fromEntries(home), datum: { type: "inline", data: sameDatum(loaded) } }),
    ],
    { payer },
  );
}



/**
 * Funding a card from the account: one payment whose payout continues the
 * card's own UTxO through the library's `Deposit` (a plain send to the card's
 * address would sit outside its wallet). For `buildPayment`.
 */
export function cardTopUp(card: LoadedCard, lovelace: bigint): { payout: Payout; parts: PartEntry[] } {
  const c = card.scripts;
  return {
    payout: {
      address: c.address,
      assets: { lovelace },
      keeps: Object.fromEntries(valueOf(card.utxo)),
      datum: { type: "inline", data: toData(decode(card.utxo.output.plutusData!)) },
      label: "card",
      payee: { kind: "script", hash: c.wallet.hash },
    },
    parts: [
      spend.plutus({ utxo: card.utxo, script: walletScript(card), redeemer: { data: (tx) => walletDepositRedeemer(tx.output("card")) } }),
      c.depositors.map((x) => withdrawal.plutus({ script: plutus(x), redeemer: { data: UNIT }, amount: 0n })),
    ],
  };
}
