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
  type Utxo,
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

/**
 * The steps after `seeds`, given the seed outputs: control, records, store.
 * Labels name the outputs later steps and the wallet step look for.
 */
const storeOutputs = (s: AccountScripts, step: "refs" | "store") =>
  storedIn(step).map((name) => output({ label: `store:${name}`, address: s.addresses.store, value: {}, scriptRef: plutus(s.scripts[name]) }));

function recordSteps(s: AccountScripts, seeds: Record<(typeof SEEDS)[number], Utxo>, setup: AccountSetup, accountRef: OutRef) {
  const { account, applyNoClose, signers, terms } = s.scripts;
  return {
    control: [
      spend.pubKey({ utxo: seeds.control }),
      mint.plutus({ script: fromStore(account, accountRef), redeemer: { data: UNIT }, assets: { [CONTROL_TOKEN]: 1n } }),
      output({
        label: "control",
        address: s.addresses.control,
        value: { [s.a + CONTROL_TOKEN]: 1n },
        datum: { type: "inline", data: controlToData(initialControl(s, setup)) },
      }),
      authoriserHashes(s).map(registerQuietly),
    ],
    records: [
      referenceInput({ utxo: { step: "control", output: "control" } }),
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
    ],
    store: storeOutputs(s, "store"),
  };
}

/** A script taken from the account's store, by the out ref of its reference output. */
export function fromStore(s: Script, ref: OutRef) {
  return { reference: ref, scriptHash: s.hash, version: s.version };
}

/** A rule's script as a witness: from the account's store when it sits there (matched by hash), else inline. */
export function ruleScript(loaded: { scripts: AccountScripts; stored: Partial<Record<(typeof STORED)[number], OutRef>> }, rule: Script) {
  const key = STORED.find((k) => loaded.scripts.scripts[k].hash === rule.hash);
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
  seed: Utxo,
  setup: AccountSetup,
  refs: { control: OutRef; signers: OutRef; terms: OutRef; stored: Stored },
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
    ...settings,
    noticeMs: setup.noticeMs,
    payees: setup.payees,
    maxFee: setup.maxFee,
    deposits: setup.deposits,
  };
  const account = deriveAccount(seeds, full);

  const seedUtxos = Object.fromEntries(SEEDS.map((n) => [n, seedUtxo(n)])) as Record<
    (typeof SEEDS)[number],
    Utxo
  >;
  const at = (step: string, label: string): OutRef => {
    const out = plan.step(step).outputs.find((o) => o.label === label);
    if (!out) throw new Error(`The ${step} step has no ${label} output`);
    return { txHash: out.txHash, outputIndex: out.outputIndex };
  };
  await plan.add({ refs: storeOutputs(account, "refs") });
  await plan.add(recordSteps(account, seedUtxos, setup, at("refs", "store:account")));
  const stored: Stored = Object.fromEntries(STORED.map((name) => [name, at(STORED_IN[name], `store:${name}`)]));
  await plan.add({
    wallet: walletStep(account, seedUtxos.wallet, setup, {
      control: at("control", "control"),
      signers: at("records", "signers"),
      terms: at("records", "terms"),
      stored,
    }),
  });
  // A treasury-funded account's vote follows Abstain from the start (ACC-14),
  // which `stake_guard` allows with no signatures: its own seventh step.
  if (setup.terms.treasuryFunded) {
    const guard = account.scripts.stakeGuard;
    await plan.add({
      abstain: [
        referenceInput({ utxo: at("control", "control") }),
        referenceInput({ utxo: at("records", "signers") }),
        referenceInput({ utxo: at("records", "terms") }),
        certificate.voteDelegation({
          stake: { type: "SCRIPT", value: guard.hash },
          drep: "alwaysAbstain",
          witness: { plutus: plutus(guard), redeemer: { data: UNIT } },
        }),
      ],
    });
  }

  return { plan, account, ref: { seeds, settings: full } };
}
