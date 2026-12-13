// Opening an account: six transactions (seven for a treasury-funded one)
// built as one Mesh plan, so every fee
// is known before anyone signs and a crash halfway resumes from the record.
//
//   seeds    four small outputs to the payer; each later step spends one, and
//            the account's scripts are fixed by them
//   refs     puts the account and wallet scripts in reference outputs (no
//            script runs): the control step mints by reference, and later
//            control changes stay small
//   control  mints the control NFT with its record and registers the stake
//            credentials of the account's authorisers
//   records  launches the signers and terms records together, authorised by
//            apply_no_close, which reads the control record
//   store    puts the account_rules and deposit-list scripts in reference
//            outputs: a payment or deposit runs them by reference
//   wallet   mints the wallet NFT into the account's address (stake part
//            included) and publishes every rule the terms name
//   abstain  a treasury-funded account only: its vote follows Abstain from the
//            start, with no signatures (`stake_guard` allows nothing else)

import {
  certificate,
  type Data,
  mConStr0,
  mint,
  output,
  type PlutusScript,
  referenceInput,
  spend,
  type TxBuilder,
  type TxPlan,
  type Payer,
  type IFetcher,
  type InputRef,
  toUtxo,
  type UTxO,
  type Utxo,
  type UtxoInput,
  withdrawal,
} from "@meshsdk/core";
import {
  mintRedeemer as settingsMintRedeemer,
  registerWithdrawalScript,
  settingsDatumToData,
  walletConfigToData,
  walletDatumToData,
  walletMintRedeemer,
} from "@contracts-library/meshjs";

import {
  CONTROL_TOKEN,
  type Control,
  controlToData,
  EMPTY_STATE,
  rulesStateToData,
  SETTINGS_TOKEN,
  type Terms,
  termsProblem,
  termsToData,
  WALLET_TOKEN,
} from "./data.js";
import { Refused } from "./pay.js";
import {
  type AccountScripts,
  type AccountSeeds,
  deriveAccount,
  type OutRef,
  type Script,
  type ScriptSettings,
} from "./scripts.js";

/** What the person opening the account chooses. */
export type AccountSetup = {
  members: string[];
  threshold: number;
  overseers: string[];
  overseerThreshold: number;
  /** The notice before a change to signers or terms applies (ms). */
  noticeMs: number;
  /** Who money may leave to, besides the account's own schedules. */
  payees: string[];
  maxFee: number;
  deposits: ScriptSettings["deposits"];
  /** The terms, without the rule lists (they follow from the scripts). */
  terms: Omit<Terms, "rules" | "depositors">;
  /** Lovelace the wallet opens with (its minimum is added by the build). */
  opening: bigint;
};

/** Everything that re-derives an account: keep it, and the chain gives the rest. */
export type AccountRef = { seeds: AccountSeeds; settings: ScriptSettings };

/** The account's scripts that sit in reference outputs at its store. */
export const STORED = ["wallet", "accountRules", "account", "depositList"] as const;

/**
 * Account scripts put at the store when first needed, not at creation: the
 * card admin goes there with the account's first card, so issuing and revoking
 * a card read its 3 KB from the store instead of carrying it beside the card's
 * five rule scripts (the wallet step passed 16 KB with one payee).
 */
export const STORED_LATER = ["allowanceAdmin"] as const;
export const KEPT = [...STORED, ...STORED_LATER] as const;
export type Kept = Partial<Record<(typeof KEPT)[number], OutRef>>;

/**
 * The step whose transaction puts each stored script on chain, two steps of
 * about 13 KB each. The account script goes first: it carries every refusal's
 * label, and running it inline beside its own reference output would not fit
 * one transaction. The deposit rule runs in every deposit, stop, recovery and
 * card top-up or revoke; the rules in every payment.
 */
const STORED_IN: Record<(typeof STORED)[number], "refs" | "store"> = { account: "refs", wallet: "refs", accountRules: "store", depositList: "store" };
const storedIn = (step: "refs" | "store") => STORED.filter((name) => STORED_IN[name] === step);

const UNIT: Data = mConStr0([]);
const SEED_LOVELACE = 2_000_000n;
const SEEDS = ["control", "signers", "terms", "wallet"] as const;

/** The legacy registration of a script's stake credential: a deposit, no witness. */
const registerQuietly = (hash: string) =>
  certificate.legacyStakeRegistration({ stake: { type: "SCRIPT", value: hash } });

/**
 * The stake credentials the account's withdraw-0 authorisers need before their
 * first use, the feature ones (cards, bonds) included: no provider reliably
 * says whether a credential is registered (a local devnet's indexer answers
 * the same either way), so the account registers them all when it opens rather
 * than guess at first use. Each keeps its deposit for good: the authorisers
 * refuse deregistration, so no one can unregister one and break its account.
 */
export function authoriserHashes(s: AccountScripts): string[] {
  const { teamAuth, applyNoClose, accountAdmin, stakeGuard, home, allowanceAdmin, bondAdmin } = s.scripts;
  return [teamAuth, applyNoClose, accountAdmin, stakeGuard, home, allowanceAdmin, bondAdmin].map((x) => x.hash);
}

function plutus(s: Script): PlutusScript {
  return { code: s.code, version: s.version };
}

export function initialControl(s: AccountScripts, setup: AccountSetup): Control {
  return {
    parts: s.parts,
    overseers: setup.overseers,
    overseerThreshold: setup.overseerThreshold,
    paused: false,
    frozen: [],
    closed: false,
  };
}

export function initialTerms(s: AccountScripts, setup: AccountSetup): Terms {
  // The wallet's creation refuses terms the account can't keep.
  const problem = termsProblem(setup.terms);
  if (problem) throw new Refused("terms the account can keep", problem);
  return {
    ...setup.terms,
    rules: s.spenders.map((x) => x.hash),
    depositors: s.depositors.map((x) => x.hash),
  };
}

/** The wallet datum the terms call for, every rule at its starting state. */
export function initialWalletDatum(s: AccountScripts) {
  return {
    spenders: s.spenders.map((x) => ({
      scriptHash: x.hash,
      data: x.hash === s.scripts.accountRules.hash ? rulesStateToData(EMPTY_STATE) : 0,
    })),
    depositors: s.depositors.map((x) => ({ scriptHash: x.hash, data: 0 })),
  };
}

const settingsRecord = (current: Data) =>
  settingsDatumToData({ current, next: null, nextApply: null });

/** The steps of an opening, in the order they land; `abstain` only for a treasury-funded account. */
export const OPENING_STEPS = ["seeds", "refs", "control", "records", "store", "wallet", "abstain"] as const;
export type OpeningStepName = (typeof OPENING_STEPS)[number];

/** Where a step finds an output of an earlier one, by the label its output part has. */
export type OutputOf = (step: OpeningStepName, label: string) => InputRef;

/** An output's out ref, from any form the builder takes it in. */
const outRefOf = (x: InputRef): OutRef => {
  if (typeof x === "string") {
    const u = toUtxo(x);
    return { txHash: u.txHash, outputIndex: u.outputIndex };
  }
  return "input" in x ? { txHash: x.input.txHash, outputIndex: x.input.outputIndex } : { txHash: x.txHash, outputIndex: x.outputIndex };
};

/** The seed outputs, in full or by out ref. */
export type SeedInputs = Record<(typeof SEEDS)[number], InputRef>;

const storeOutputs = (s: AccountScripts, step: "refs" | "store") =>
  storedIn(step).map((name) => output({ label: `store:${name}`, address: s.addresses.store, value: {}, scriptRef: plutus(s.scripts[name]) }));

/**
 * The parts of one step after `seeds`. Labels name the outputs later steps look for (`at`), so a
 * step finds an earlier one's outputs the same way whether that step is in this plan or already on
 * chain (`planAccountRest`).
 */
export function openingStep(name: Exclude<OpeningStepName, "seeds">, s: AccountScripts, seeds: SeedInputs, setup: AccountSetup, at: OutputOf) {
  const { account, applyNoClose, signers, terms } = s.scripts;
  switch (name) {
    case "refs":
      return storeOutputs(s, "refs");
    case "control":
      return [
        spend.pubKey({ utxo: seeds.control }),
        mint.plutus({ script: fromStore(account, outRefOf(at("refs", "store:account"))), redeemer: { data: UNIT }, assets: { [CONTROL_TOKEN]: 1n } }),
        output({
          label: "control",
          address: s.addresses.control,
          value: { [s.a + CONTROL_TOKEN]: 1n },
          datum: { type: "inline", data: controlToData(initialControl(s, setup)) },
        }),
        authoriserHashes(s).map(registerQuietly),
      ];
    case "records":
      return [
        referenceInput({ utxo: at("control", "control") }),
        withdrawal.plutus({ script: plutus(applyNoClose), redeemer: { data: UNIT }, amount: 0n }),
        spend.pubKey({ utxo: seeds.signers }),
        spend.pubKey({ utxo: seeds.terms }),
        mint.plutus({
          script: plutus(signers),
          redeemer: { data: (tx) => settingsMintRedeemer(tx.output("signers")) },
          assets: { [SETTINGS_TOKEN]: 1n },
        }),
        mint.plutus({
          script: plutus(terms),
          redeemer: { data: (tx) => settingsMintRedeemer(tx.output("terms")) },
          assets: { [SETTINGS_TOKEN]: 1n },
        }),
        output({
          label: "signers",
          address: s.addresses.signers,
          value: { [signers.hash + SETTINGS_TOKEN]: 1n },
          datum: {
            type: "inline",
            data: settingsRecord(walletConfigToData({ members: setup.members, threshold: setup.threshold })),
          },
        }),
        output({
          label: "terms",
          address: s.addresses.terms,
          value: { [terms.hash + SETTINGS_TOKEN]: 1n },
          datum: { type: "inline", data: settingsRecord(termsToData(initialTerms(s, setup))) },
        }),
      ];
    case "store":
      return storeOutputs(s, "store");
    case "wallet": {
      const stored: Stored = Object.fromEntries(STORED.map((k) => [k, outRefOf(at(STORED_IN[k], `store:${k}`))]));
      return walletStep(s, seeds.wallet, setup, { control: at("control", "control"), signers: at("records", "signers"), terms: at("records", "terms"), stored });
    }
    case "abstain": {
      // A treasury-funded account's vote follows Abstain from the start (ACC-14), which
      // `stake_guard` allows with no signatures: its own seventh step.
      const guard = s.scripts.stakeGuard;
      return [
        referenceInput({ utxo: at("control", "control") }),
        referenceInput({ utxo: at("records", "signers") }),
        referenceInput({ utxo: at("records", "terms") }),
        certificate.voteDelegation({
          stake: { type: "SCRIPT", value: guard.hash },
          drep: "alwaysAbstain",
          witness: { plutus: plutus(guard), redeemer: { data: UNIT } },
        }),
      ];
    }
  }
}

/** The steps an opening of this setup has, in order. */
export const openingSteps = (setup: AccountSetup): OpeningStepName[] => OPENING_STEPS.filter((n) => n !== "abstain" || setup.terms.treasuryFunded);

/** A script taken from the account's store, by the out ref of its reference output. */
export function fromStore(s: Script, ref: OutRef) {
  return { reference: ref, scriptHash: s.hash, version: s.version };
}

/** A rule's script as a witness: from the account's store when it sits there (matched by hash), else inline. */
export function ruleScript(loaded: { scripts: AccountScripts; stored: Kept }, rule: Script) {
  const key = KEPT.find((k) => loaded.scripts.scripts[k].hash === rule.hash);
  const ref = key ? loaded.stored[key] : undefined;
  return ref ? fromStore(rule, ref) : { code: rule.code, version: rule.version };
}

type Stored = Partial<Record<keyof AccountScripts["scripts"], OutRef>>;

/** A rule is published by its own script running: from the store when it sits there. */
function publishRule(s: AccountScripts, stored: Stored, x: Script) {
  const key = STORED.find((k) => s.scripts[k].hash === x.hash);
  const ref = key ? stored[key] : undefined;
  return ref
    ? certificate.stakeRegistration({
        stake: { type: "SCRIPT", value: x.hash },
        witness: { plutus: fromStore(x, ref), redeemer: { data: UNIT } },
      })
    : registerWithdrawalScript(plutus(x));
}

function walletStep(
  s: AccountScripts,
  seed: InputRef,
  setup: AccountSetup,
  refs: { control: InputRef; signers: InputRef; terms: InputRef; stored: Stored },
) {
  const { wallet, accountAdmin } = s.scripts;
  return [
    referenceInput({ utxo: refs.control }),
    referenceInput({ utxo: refs.signers }),
    referenceInput({ utxo: refs.terms }),
    withdrawal.plutus({ script: plutus(accountAdmin), redeemer: { data: UNIT }, amount: 0n }),
    [...s.spenders, ...s.depositors].map((x) => publishRule(s, refs.stored, x)),
    spend.pubKey({ utxo: seed }),
    mint.plutus({
      script: fromStore(wallet, refs.stored.wallet!),
      redeemer: { data: (tx) => walletMintRedeemer(tx.output("wallet")) },
      assets: { [WALLET_TOKEN]: 1n },
    }),
    output({
      label: "wallet",
      address: s.addresses.wallet,
      value: { lovelace: setup.opening, [wallet.hash + WALLET_TOKEN]: 1n },
      datum: { type: "inline", data: walletDatumToData(initialWalletDatum(s)) },
    }),
  ];
}

/**
 * Builds the whole opening as one plan: every transaction and its fee, nothing
 * signed. The account's scripts are known after the first step; they come
 * back with the plan.
 */
export async function planAccount(
  builder: TxBuilder,
  payer: Payer & { getChangeAddress(): Promise<string> },
  setup: AccountSetup,
  settings: Pick<ScriptSettings, "networkId">,
  options: { ttlMs?: number; id?: string } = {},
): Promise<{ plan: TxPlan; account: AccountScripts; ref: AccountRef }> {
  const home = await payer.getChangeAddress();
  const plan = await builder.plan(
    {
      seeds: SEEDS.map((name) =>
        output({ label: `seed:${name}`, address: home, value: { lovelace: SEED_LOVELACE } }),
      ),
    },
    { payer, ttlMs: options.ttlMs ?? 30 * 60_000, id: options.id },
  );
  const seedsStep = plan.step("seeds");
  const seedUtxo = (name: string) => {
    const out = seedsStep.outputs.find((o) => o.label === `seed:${name}`);
    if (!out) throw new Error(`The seeds step has no ${name} seed`);
    return out;
  };
  const seedRef = (name: string): OutRef => {
    const u = seedUtxo(name);
    return { txHash: u.txHash, outputIndex: u.outputIndex };
  };
  const seeds: AccountSeeds = {
    control: seedRef("control"),
    signers: seedRef("signers"),
    terms: seedRef("terms"),
    wallet: seedRef("wallet"),
  };
  const full: ScriptSettings = {
    validatorBuild:"traced",
    ...settings,
    noticeMs: setup.noticeMs,
    payees: setup.payees,
    maxFee: setup.maxFee,
    deposits: setup.deposits,
  };
  const account = deriveAccount(seeds, full);

  const seedUtxos = Object.fromEntries(SEEDS.map((n) => [n, seedUtxo(n)])) as SeedInputs;
  const at: OutputOf = (step, label) => {
    const out = plan.step(step).outputs.find((o) => o.label === label);
    if (!out) throw new Error(`The ${step} step has no ${label} output`);
    return { txHash: out.txHash, outputIndex: out.outputIndex };
  };
  for (const name of openingSteps(setup).slice(1)) await plan.add({ [name]: openingStep(name as Exclude<OpeningStepName, "seeds">, account, seedUtxos, setup, at) });

  return { plan, account, ref: { seeds, settings: full } };
}

/**
 * The rest of an opening, built again, for an opening whose signing window closed after some of its
 * steps landed. Building the whole opening again would make a second account and leave the first
 * one's records and stored scripts behind for good; this builds only the steps not on chain, on the
 * same seeds, so the account is the one the landed steps began. The landed steps' outputs are read
 * from the chain by the tokens and scripts they hold; the seeds still to be spent are checked at the
 * lead's address and kept out of coin selection, so no step spends a seed a later one needs.
 */
export async function planAccountRest(
  builder: TxBuilder,
  fetcher: IFetcher,
  payer: { getChangeAddress(): Promise<string>; getUtxos(): Promise<readonly UtxoInput[]> },
  setup: AccountSetup,
  ref: AccountRef,
  landed: readonly OpeningStepName[],
  options: { ttlMs?: number; id?: string; seedsAt: string },
): Promise<{ plan: TxPlan; account: AccountScripts; rest: OpeningStepName[] }> {
  const order = openingSteps(setup);
  if (!landed.includes("seeds")) throw new Refused("nothing landed", "Nothing of this opening is on chain yet: build it whole.");
  if (landed.some((n, i) => order[i] !== n)) throw new Error("The landed steps aren't the start of this opening.");
  const rest = order.slice(landed.length) as Exclude<OpeningStepName, "seeds">[];
  if (rest.length === 0) throw new Refused("all landed", "Every step of this opening is on chain.");

  const account = deriveAccount(ref.seeds, ref.settings);
  const { addresses, a, parts } = account;
  const read = async (address: string) =>
    (await fetcher.fetchAddressUTxOs(address)).map((u): UTxO => (u.output.plutusData ? { ...u, output: { ...u.output, dataHash: undefined } } : u));
  const holding = (u: UTxO, unit: string) => u.output.amount.some((x) => x.unit === unit && x.quantity === "1");
  const key = (r: OutRef) => `${r.txHash}#${r.outputIndex}`;

  // What the landed steps made, as the steps after them name it.
  const onChain = new Map<string, InputRef>();
  const find = (list: UTxO[], pick: (u: UTxO) => boolean, what: string) => {
    const u = list.find(pick);
    if (!u) throw new Error(`The account's ${what} isn't on chain, though its step landed.`);
    return u;
  };
  if (landed.includes("refs") || landed.includes("store")) {
    const store = await read(addresses.store);
    for (const k of STORED) {
      if (!landed.includes(STORED_IN[k])) continue;
      const u = find(store, (x) => x.output.scriptHash === account.scripts[k].hash, `${k} script`);
      onChain.set(`${STORED_IN[k]}/store:${k}`, { txHash: u.input.txHash, outputIndex: u.input.outputIndex });
    }
  }
  if (landed.includes("control")) onChain.set("control/control", find(await read(addresses.control), (u) => holding(u, a + CONTROL_TOKEN), "control record"));
  if (landed.includes("records")) {
    onChain.set("records/signers", find(await read(addresses.signers), (u) => holding(u, parts.signers + SETTINGS_TOKEN), "signers record"));
    onChain.set("records/terms", find(await read(addresses.terms), (u) => holding(u, parts.terms + SETTINGS_TOKEN), "terms record"));
  }

  // The seeds the rest spends must still be at the lead's address: one spent by another
  // transaction can't be spent again, and the account's scripts are fixed to it.
  const needs = (["control", "records", "wallet"] as const).filter((n) => rest.includes(n));
  const seedsNeeded = needs.flatMap((n) => (n === "records" ? [ref.seeds.signers, ref.seeds.terms] : [ref.seeds[n]]));
  const home = new Set((await read(options.seedsAt)).map((u) => key({ txHash: u.input.txHash, outputIndex: u.input.outputIndex })));
  if (seedsNeeded.some((r) => !home.has(key(r))))
    throw new Refused("seed spent", "A seed this opening needs was spent by another transaction from your wallet, so this account can't be finished. Start it again.");

  const seedKeys = new Set(Object.values(ref.seeds).map(key));
  const utxos = (await payer.getUtxos()).filter((u) => !seedKeys.has(key(outRefOf(u))));
  const snapshot = { changeAddress: await payer.getChangeAddress(), utxos };

  let plan: TxPlan | null = null;
  const at: OutputOf = (step, label) => {
    const here = plan?.steps.some((s) => s.name === step) ? plan.step(step).outputs.find((o) => o.label === label) : undefined;
    if (here) return { txHash: here.txHash, outputIndex: here.outputIndex };
    const there = onChain.get(`${step}/${label}`);
    if (!there) throw new Error(`The ${step} step has no ${label} output`);
    return there;
  };
  const seeds = ref.seeds as SeedInputs;
  for (const name of rest) {
    const step = { [name]: openingStep(name, account, seeds, setup, at) };
    if (!plan) plan = await builder.plan(step, { payer: snapshot, ttlMs: options.ttlMs ?? 30 * 60_000, id: options.id });
    else await plan.add(step);
  }
  return { plan: plan!, account, rest };
}
