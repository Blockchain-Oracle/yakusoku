// Reading an account from the chain: its four records, its store and its
// state, found by the NFTs each record holds.

import type { IFetcher, UTxO } from "@meshsdk/core";

import {
  constr,
  type Control,
  CONTROL_TOKEN,
  controlOf,
  decode,
  int,
  type PlutusJson,
  rulesStateOf,
  type RulesState,
  SETTINGS_TOKEN,
  settingsOf,
  termsOf,
  WALLET_TOKEN,
  walletConfigOf,
} from "./data.js";
import { referenceOutputs } from "./refs.js";
import { KEPT, type Kept } from "./create.js";
import { type AccountScripts, deriveAccount, type OutRef } from "./scripts.js";
import type { AccountRef } from "./create.js";

export type Entry = { scriptHash: string; data: PlutusJson };

/** The wallet datum as stored: rule hash → its own data, in the stored order. */
export type WalletState = { spenders: Entry[]; depositors: Entry[] };

export type Loaded = {
  scripts: AccountScripts;
  control: { utxo: UTxO; record: Control };
  signers: { utxo: UTxO; members: string[]; threshold: number; pending: { members: string[]; threshold: number } | null; applyAfter: number | null };
  terms: { utxo: UTxO; record: ReturnType<typeof termsOf>; pending: ReturnType<typeof termsOf> | null; applyAfter: number | null };
  wallet: { utxo: UTxO; datum: WalletState; rules: RulesState } | null;
  stored: Kept;
};

/**
 * An inline datum carries its own bytes; some indexers (Yaci Store's address
 * endpoint) report a data hash that is not theirs, which Mesh rightly refuses.
 */
export const clean = (u: UTxO): UTxO =>
  u.output.plutusData ? { ...u, output: { ...u.output, dataHash: undefined } } : u;

export const utxosAt = async (fetcher: IFetcher, address: string) => (await fetcher.fetchAddressUTxOs(address)).map(clean);

const holding = (u: UTxO, unit: string) => u.output.amount.some((a) => a.unit === unit && a.quantity === "1");

async function one(fetcher: IFetcher, address: string, unit: string, what: string): Promise<UTxO> {
  const found = (await utxosAt(fetcher, address)).filter((u) => holding(u, unit));
  if (found.length !== 1) throw new Error(`The account's ${what} record was not found at ${address}`);
  return found[0]!;
}

const entries = (j: PlutusJson): Entry[] => {
  if (!("map" in j)) throw new Error("Unexpected wallet datum");
  return j.map.map(({ k, v }) => {
    if (!("bytes" in k)) throw new Error("Unexpected wallet datum key");
    return { scriptHash: k.bytes, data: v };
  });
};

export function walletStateOf(cbor: string): WalletState {
  const c = constr(decode(cbor), "wallet");
  return { spenders: entries(c.fields[0]!), depositors: entries(c.fields[1]!) };
}

// Computing all parameterized scripts for every account on every block stalls
// the UI. Reuse only deterministic artifacts for this loaded blueprint. Keep
// chain reads fresh, include the full network/settings and all four seeds,
// and return an isolated copy so a caller cannot change a later read.
const scriptCache = new Map<string, AccountScripts>();
function readScripts(ref: AccountRef): AccountScripts {
  const key = JSON.stringify([ref.seeds, ref.settings]);
  const previous = scriptCache.get(key);
  if (previous) return structuredClone(previous);
  const scripts = deriveAccount(ref.seeds, ref.settings);
  if (scriptCache.size >= 32) scriptCache.delete(scriptCache.keys().next().value!);
  scriptCache.set(key, structuredClone(scripts));
  return scripts;
}

/** Reads the account made from `ref`: every record, the wallet (null once closed) and the store. */
export async function loadAccount(fetcher: IFetcher, ref: AccountRef): Promise<Loaded> {
  const scripts = readScripts(ref);
  const { addresses, a, parts } = scripts;

  const [controlUtxo, signersUtxo, termsUtxo, walletUtxos, storeUtxos] = await Promise.all([
    one(fetcher, addresses.control, a + CONTROL_TOKEN, "control"),
    one(fetcher, addresses.signers, parts.signers + SETTINGS_TOKEN, "signers"),
    one(fetcher, addresses.terms, parts.terms + SETTINGS_TOKEN, "terms"),
    utxosAt(fetcher, addresses.wallet),
    referenceOutputs(fetcher, addresses.store),
  ]);

  const s = settingsOf(signersUtxo.output.plutusData!);
  const current = walletConfigOf(s.current);
  const t = settingsOf(termsUtxo.output.plutusData!);

  const walletUtxo = walletUtxos.find((u) => holding(u, parts.wallet + WALLET_TOKEN)) ?? null;
  let wallet: Loaded["wallet"] = null;
  if (walletUtxo) {
    const datum = walletStateOf(walletUtxo.output.plutusData!);
    const own = datum.spenders.find((e) => e.scriptHash === scripts.scripts.accountRules.hash);
    if (!own) throw new Error("The wallet does not run the account's rules");
    wallet = { utxo: walletUtxo, datum, rules: rulesStateOf(own.data) };
  }

  const stored: Loaded["stored"] = {};
  for (const name of KEPT) {
    const u = storeUtxos.find((x) => x.output.scriptHash === scripts.scripts[name].hash);
    if (u) stored[name] = { txHash: u.input.txHash, outputIndex: u.input.outputIndex };
  }

  return {
    scripts,
    control: { utxo: controlUtxo, record: controlOf(controlUtxo.output.plutusData!) },
    signers: {
      utxo: signersUtxo,
      members: current.members,
      threshold: current.threshold,
      pending: s.next ? walletConfigOf(s.next) : null,
      applyAfter: s.nextApply,
    },
    terms: {
      utxo: termsUtxo,
      record: termsOf(t.current, scripts.settings.networkId),
      pending: t.next ? termsOf(t.next, scripts.settings.networkId) : null,
      applyAfter: t.nextApply,
    },
    wallet,
    stored,
  };
}

/** Lovelace and tokens of a UTxO by unit. */
export function valueOf(u: UTxO): Map<string, bigint> {
  const m = new Map<string, bigint>();
  for (const a of u.output.amount) m.set(a.unit, (m.get(a.unit) ?? 0n) + BigInt(a.quantity));
  return m;
}

export { int };
