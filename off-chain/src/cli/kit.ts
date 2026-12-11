// What every command shares: the chain session, the account files kept in
// `accounts/`, amounts and times as people write them, who signs, and how a
// transaction is finished (signed, submitted, or handed to the other signers).

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

import { type BuiltTx, deserializeAddress, type MeshWallet, TxBuilder, type TxPlan } from "@meshsdk/core";

import { chainTime } from "../chain-time.js";
import type { AccountRef } from "../account/create.js";
import { storedScripts, type StoredScripts } from "../account/refs.js";
import { sendSteps, type SignedStep, stepsOf } from "../account/send.js";
import { loadAccount, type Loaded } from "../account/state.js";
import { type ChainEnv, createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "../node.js";

export const ACCOUNTS = "accounts";

export type Session = {
  env: ChainEnv;
  wallet: MeshWallet;
  builder: TxBuilder;
  provider: Awaited<ReturnType<typeof createWalletFromEnv>>["provider"];
  /** This wallet's payment key hash and address. */
  key: string;
  address: string;
  /**
   * How long a transaction stays valid. The devnet's epochs are 10 minutes,
   * and the ledger can't place a time past its horizon, so 4 minutes there.
   */
  ttlMs: number;
};

export async function session(): Promise<Session> {
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const { wallet, provider } = await createWalletFromEnv(loaded.env);
  const network = await resolveNetwork(loaded.env, provider);
  const address = await wallet.getChangeAddress();
  const ttlMs = loaded.env.provider.kind === "yaci" ? 4 * 60_000 : 30 * 60_000;
  return { env: loaded.env, wallet, provider, builder: new TxBuilder({ network, provider }), key: deserializeAddress(address).pubKeyHash, address, ttlMs };
}

export const now = (s: Session) => chainTime(s.provider);

// ---------------------------------------------------------------- the files

const path = (name: string, what = "") => `${ACCOUNTS}/${name}${what ? `.${what}` : ""}.json`;
export const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? `${x}n` : x), 2);
const revive = (_: string, x: unknown) => (typeof x === "string" && /^-?\d+n$/.test(x) ? BigInt(x.slice(0, -1)) : x);

/** A file kept beside the account: its ref, what waits to be put in force, a list's claims. */
export function readFile<T>(name: string, what = ""): T | null {
  return existsSync(path(name, what)) ? (JSON.parse(readFileSync(path(name, what), "utf8"), revive) as T) : null;
}

export function writeFile(name: string, what: string, value: unknown) {
  mkdirSync(ACCOUNTS, { recursive: true });
  writeFileSync(path(name, what), json(value));
}

export const removeFile = (name: string, what: string) => rmSync(path(name, what), { force: true });

export function readRef(name: string): AccountRef {
  const ref = readFile<AccountRef>(name);
  if (!ref) throw new Error(`No account named "${name}" here (${path(name)}). Open one with \`open\`.`);
  return ref;
}

export const load = (s: Session, name: string) => loadAccount(s.provider, readRef(name));
export const stored = (s: Session, loaded: Loaded): Promise<StoredScripts> => storedScripts(s.provider, loaded.scripts.addresses.store);

// ---------------------------------------------------------------- the words

/** `--flag value` pairs and `--sign who…` (to the next flag), the rest positional. */
export function parse(args: string[]): { pos: string[]; flags: Record<string, string>; sign: string[] } {
  const pos: string[] = [];
  const flags: Record<string, string> = {};
  const sign: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === "--sign") {
      while (i + 1 < args.length && !args[i + 1]!.startsWith("--")) sign.push(args[++i]!);
    } else if (a.startsWith("--")) {
      flags[a.slice(2)] = args[i + 1] !== undefined && !args[i + 1]!.startsWith("--") ? args[++i]! : "true";
    } else pos.push(a);
  }
  return { pos, flags, sign };
}

/** Who signs: payment key hashes or addresses; this wallet when none are named. */
export const signers = (s: Session, who: string[]) => (who.length > 0 ? who.map(keyOf) : [s.key]);
export const keyOf = (who: string) => (who.startsWith("addr") ? deserializeAddress(who).pubKeyHash : who);

/** "12.5" is ada; "300@<policy><name>" is 300 of a token. */
export function amount(text: string): [unit: string, quantity: bigint] {
  const at = text.indexOf("@");
  if (at < 0) return ["lovelace", lovelace(text)];
  const q = text.slice(0, at);
  if (!/^\d+$/.test(q)) throw new Error(`A token amount is a whole number (got "${q}")`);
  return [text.slice(at + 1), BigInt(q)];
}

export const lovelace = (ada: string | number) => {
  if (!/^\d+(\.\d{1,6})?$/.test(String(ada))) throw new Error(`An ada amount is like 12 or 12.5 (got "${ada}")`);
  const [whole, frac = ""] = String(ada).split(".");
  return BigInt(whole!) * 1_000_000n + BigInt(frac.padEnd(6, "0"));
};
export const ada = (l: bigint | string) => (Number(l) / 1_000_000).toLocaleString("en", { maximumFractionDigits: 6 });

export function parseDuration(text: string): number {
  const m = /^(\d+)\s*(s|m|h|d)$/.exec(text.trim());
  if (!m) throw new Error(`A length is a number and a unit, like "90s", "10m", "1h" or "30d" (got "${text}")`);
  return Number(m[1]) * { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as "s" | "m" | "h" | "d"];
}

/** A time: "now", "+10m" from now, or a date ("2026-12-31", "2026-12-31T18:00Z"). */
export function when(text: string, from: number): number {
  if (text === "now") return from;
  if (text.startsWith("+")) return from + parseDuration(text.slice(1));
  const t = Date.parse(text);
  if (Number.isNaN(t)) throw new Error(`A time is "now", "+10m" or a date (got "${text}")`);
  return t;
}

export const date = (t: number) => new Date(t).toISOString().replace(".000", "");

/** A list file: one `address,amount` per line (ada, or a token's whole units with `--asset`). */
export function readList(file: string, unit: string): { address: string; amount: bigint }[] {
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && !/^address\s*,/i.test(l))
    .map((l, i) => {
      const [address, value] = l.split(",").map((x) => x.trim());
      if (!address?.startsWith("addr") || !value) throw new Error(`${file} line ${i + 1}: expected "address,amount"`);
      return { address, amount: unit === "lovelace" ? lovelace(value) : BigInt(value) };
    });
}

// ---------------------------------------------------------------- the end

/** Signs with this wallet; submits when nothing is missing, else writes the file the others sign. */
export async function finish(s: Session, tx: BuiltTx, what: string): Promise<string | null> {
  await tx.sign({ signers: s.wallet });
  if (tx.missing.length > 0) {
    const file = `${what.replace(/\W+/g, "-")}-${tx.txHash.slice(0, 8)}.tx.json`;
    writeFileSync(file, json(tx.toJSON()));
    console.log(`Still needs: ${tx.missing.map((k) => k.keyHash).join(", ")}`);
    console.log(`Written to ${file}. Each of them runs \`sign ${file}\`; the last one runs \`submit ${file}\`.`);
    console.log(window(tx));
    return null;
  }
  await submit(s, tx);
  console.log(`${what}: ${tx.txHash}  (fee ₳${ada(tx.fee)}, ${tx.tx.length / 2} bytes)`);
  return tx.txHash;
}

/**
 * A plan of several transactions (an opening, a card): signs every step this
 * wallet can; sends them in order when nothing is missing, else writes the
 * steps for the others to sign. `keep` names a file the steps stay in until
 * every one has landed, so a stop halfway carries on. True once all landed.
 */
export async function finishPlan(s: Session, plan: TxPlan, what: string, keep?: () => void): Promise<boolean> {
  await plan.sign({ signers: s.wallet });
  for (const step of plan.steps) console.log(`  ${step.name.padEnd(10)} fee ₳${ada(step.fee)}  ${step.tx.length / 2} bytes`);
  console.log(`  ${"total".padEnd(10)} fee ₳${ada(plan.fee)}`);
  const steps = stepsOf(plan);
  keep?.();
  const missing = [...new Set(steps.flatMap((step) => step.missing))];
  if (missing.length > 0) {
    const file = `${what.replace(/\W+/g, "-")}-${steps[0]!.txHash.slice(0, 8)}.steps.json`;
    writeFileSync(file, json({ kind: "Steps", steps }));
    console.log(`Still needs: ${missing.join(", ")}`);
    console.log(`Written to ${file}. Each of them runs \`sign ${file}\`; the last one runs \`submit ${file}\`.`);
    return false;
  }
  await sendPlan(s, steps);
  return true;
}

export const sendPlan = (s: Session, steps: SignedStep[]) =>
  sendSteps(steps, s.provider, { timeoutMs: 10 * 60_000, onStep: (name, hash) => console.log(`  landed ${name.padEnd(8)} ${hash}`) });

/** A transaction or a plan's steps written by `finish` / `finishPlan`, restored. */
export async function restore(s: Session, file: string | undefined): Promise<{ kind: "tx"; tx: BuiltTx } | { kind: "steps"; steps: SignedStep[] }> {
  if (!file) throw new Error("Name the transaction file: the .tx.json or .steps.json the build wrote.");
  if (!existsSync(file)) throw new Error(`There is no ${file} here: name the file the build wrote.`);
  const data = JSON.parse(readFileSync(file, "utf8")) as { kind?: string; steps?: SignedStep[] };
  return data.kind === "Steps"
    ? { kind: "steps", steps: data.steps! }
    : { kind: "tx", tx: await s.builder.restore(data as Parameters<TxBuilder["restore"]>[0]) };
}

/** This wallet's witness on every step that still needs it. */
export async function signSteps(s: Session, steps: SignedStep[]): Promise<SignedStep[]> {
  return Promise.all(
    steps.map(async (step) =>
      step.missing.includes(s.key) ? { ...step, tx: await s.wallet.signTx(step.tx, true, true), missing: step.missing.filter((k) => k !== s.key) } : step,
    ),
  );
}

/** Submits and waits; a transaction whose inputs moved meanwhile is stale, and says so. */
/** When a transaction can land: from its start (a notice, a vesting date) until it lapses. */
export function window(tx: BuiltTx): string {
  const { from, until } = tx.validity ?? {};
  const start = from !== undefined && from > Date.now() + 30_000 ? `from ${date(from)} ` : "";
  return `It can land ${start}until ${until !== undefined ? date(until) : "any time"}.`;
}

export async function submit(s: Session, tx: BuiltTx) {
  const { from, until } = tx.validity ?? {};
  const t = await now(s);
  if (from !== undefined && t < from) throw new Error(`Too early: this transaction can land from ${date(from)}. Submit it then; the signatures stay good.`);
  if (until !== undefined && t >= until) throw new Error(`This transaction lapsed at ${date(until)}: build it again and sign the new one.`);
  try {
    await tx.submit();
  } catch (e) {
    if (await stale(s, tx))
      throw new Error("This transaction is stale: something it spends or reads moved since it was built (another payment landed first). Build it again; the account is unchanged.");
    throw e;
  }
  await waitForTx(s.provider, tx.txHash);
}

/** Whether something the transaction spends or reads is no longer on chain as it was built. */
async function stale(s: Session, tx: BuiltTx): Promise<boolean> {
  const wanted = [...tx.inputs, ...tx.referenceInputs];
  const byAddress = new Map<string, Set<string>>();
  for (const u of wanted) byAddress.set(u.address, (byAddress.get(u.address) ?? new Set()).add(`${u.txHash}#${u.outputIndex}`));
  for (const [address, refs] of byAddress) {
    const live = new Set((await s.provider.fetchAddressUTxOs(address)).map((u) => `${u.input.txHash}#${u.input.outputIndex}`));
    if ([...refs].some((r) => !live.has(r))) return true;
  }
  return false;
}
