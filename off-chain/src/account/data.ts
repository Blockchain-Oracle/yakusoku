// The account's on-chain records as Plutus data, both ways. Every encoder
// mirrors one type in ../../on-chain/lib/yakusoku/records.ak field for field
// (constructor order is the declaration order); the decoders read the JSON
// form Mesh's `deserializeDatum` gives.

import {
  type Data,
  deserializeDatum,
  mConStr,
  mConStr0,
  mConStr1,
  mConStr2,
  stringToHex,
  serializeAddressObj,
  type UTxO,
} from "@meshsdk/core";
import { blake2b } from "@meshsdk/core-cst";
import { addressToData, type Credential, credentialToData } from "@contracts-library/meshjs";

export const CONTROL_TOKEN = stringToHex("control");
export const SETTINGS_TOKEN = stringToHex("settings");
export const WALLET_TOKEN = stringToHex("wallet");


/** An asset: ada is the empty policy and name. Names are hex. */
export type AssetClass = { policy: string; name: string };
export const ADA: AssetClass = { policy: "", name: "" };

/** The asset's unit as Mesh writes values ("lovelace" for ada). */
export const unitOf = (a: AssetClass) => (a.policy === "" ? "lovelace" : a.policy + a.name);

/**
 * A unit as a person reads it: ada, or the token's name when it is printable
 * text, with the start of its policy so two tokens of one name stay apart.
 */
/** An amount as a person reads it: "₳40", "₳12.5", "300 GOOD (policy ab0a9b1b…)". */
export function amountLabel(unit: string, quantity: bigint): string {
  if (unit === "lovelace" || unit === "") {
    const fraction = (quantity % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
    return `₳${(quantity / 1_000_000n).toLocaleString("en")}${fraction ? `.${fraction}` : ""}`;
  }
  return `${quantity.toLocaleString("en")} ${tokenLabel(unit)}`;
}

export function tokenLabel(unit: string): string {
  if (unit === "lovelace" || unit === "") return "ada";
  const policy = unit.slice(0, 56);
  const name = unit.slice(56);
  const text = Buffer.from(name, "hex").toString("utf8");
  const printable = name.length > 0 && /^[\x20-\x7e]+$/.test(text);
  return printable ? `${text} (policy ${policy.slice(0, 8)}…)` : `token ${policy.slice(0, 8)}…${name ? `.${name}` : ""}`;
}

export function assetOfUnit(unit: string): AssetClass {
  return unit === "lovelace" || unit === ""
    ? ADA
    : { policy: unit.slice(0, 56), name: unit.slice(56) };
}

const bool = (b: boolean): Data => (b ? mConStr1([]) : mConStr0([]));
const option = <T>(v: T | null | undefined, f: (x: T) => Data): Data =>
  v === null || v === undefined ? mConStr1([]) : mConStr0([f(v)]);

export const assetToData = (a: AssetClass): Data => mConStr0([a.policy, a.name]);

/** A library vesting the account makes from a release or a claim recovers home this long after it ends (`recovery_after`). */
export const RECOVERY_AFTER = 31_536_000_000;

/** How a grant's tranche or an airdrop's claim is paid: straight to the person, or into a library vesting. */
export type Release = { kind: "atOnce" } | { kind: "vested"; start: number; end: number };
export const releaseToData = (r: Release): Data => (r.kind === "atOnce" ? mConStr0([]) : mConStr1([r.start, r.end]));

export type Parts = {
  signers: string;
  terms: string;
  wallet: string;
  walletToken: string;
  stake: string;
  stream: string;
  milestone: string;
  airdrop: string;
  vesting: string;
  home: string;
  claims: string;
};

export const partsToData = (p: Parts): Data =>
  mConStr0([
    p.signers,
    p.terms,
    p.wallet,
    p.walletToken,
    p.stake,
    p.stream,
    p.milestone,
    p.airdrop,
    p.vesting,
    p.home,
    p.claims,
  ]);

export type Control = {
  parts: Parts;
  overseers: string[];
  overseerThreshold: number;
  paused: boolean;
  frozen: string[];
  closed: boolean;
};

export const controlToData = (c: Control): Data =>
  mConStr0([
    partsToData(c.parts),
    c.overseers,
    c.overseerThreshold,
    bool(c.paused),
    c.frozen,
    bool(c.closed),
  ]);

/** Who may spend: signers approve every payment; Company adds roles and cards; Community votes. */
export type Mode = { kind: "team" } | { kind: "company" } | { kind: "community"; daoExecute: string };

const modeToData = (m: Mode): Data =>
  m.kind === "team" ? mConStr0([]) : m.kind === "company" ? mConStr1([]) : mConStr2([m.daoExecute]);

/** What a tier needs: more signers, or the overseers too. */
export type Need = { members: number } | "overseers";

export type Tier = { over: bigint; needs: Need };

export type AssetTerms = {
  asset: AssetClass;
  /** The period's length in ms (periods start at POSIX 0). */
  interval: number;
  cap: bigint | null;
  tiers: Tier[];
};

export type PayeeTotal = { payee: Credential; asset: AssetClass; total: bigint };

export type RevenueTerms = { share: number; season: string };

/** Points per purchase: `paid * numerator / denominator` of `name` under `purchase_points(A)`, rounded down. */
export type PointsTerms = { paidIn: AssetClass; numerator: bigint; denominator: bigint; name: string };

export type Terms = {
  rules: string[];
  depositors: string[];
  endDate: number | null;
  /** Bech32. */
  returnAddress: string;
  treasuryFunded: boolean;
  mode: Mode;
  assets: AssetTerms[];
  payees: PayeeTotal[];
  scheduleTo: Credential[];
  revenue: RevenueTerms | null;
  points: PointsTerms | null;
};

/** Most entries a terms list may hold, and most assets with spending rules (`max_terms_entries`, `max_terms_assets`). */
export const MAX_TERMS_ENTRIES = 200;
export const MAX_TERMS_ASSETS = 16;

/**
 * What makes terms ones the account can't keep, in the validator's order
 * (`terms_valid`), or null when they are sound: periods that move forward,
 * caps and totals that can't be negative, tiers with a reachable need, a
 * revenue share of at most the whole, a positive points rate, bounded lists.
 */
export function termsProblem(t: Pick<Terms, "assets" | "payees" | "scheduleTo" | "revenue" | "points">): string | null {
  if (t.assets.length > MAX_TERMS_ASSETS) return `At most ${MAX_TERMS_ASSETS} assets can have spending rules.`;
  if (t.payees.length > MAX_TERMS_ENTRIES) return `At most ${MAX_TERMS_ENTRIES} payees can have totals.`;
  if (t.scheduleTo.length > MAX_TERMS_ENTRIES) return `At most ${MAX_TERMS_ENTRIES} people can be named for schedules.`;
  for (const a of t.assets) {
    if (a.interval <= 0) return "A spending period needs a length.";
    if (a.cap !== null && a.cap < 0n) return "A cap can't be negative.";
    if (a.tiers.some((x) => x.over < 0n || (x.needs !== "overseers" && x.needs.members <= 0))) return "A tier starts at zero or more and needs at least one signer.";
  }
  if (t.payees.some((p) => p.total < 0n)) return "A payee's total can't be negative.";
  if (t.revenue && (t.revenue.share < 0 || t.revenue.share > 10_000)) return "The holders' share is between 0% and 100% of revenue.";
  if (t.points && (t.points.numerator <= 0n || t.points.denominator <= 0n)) return "A points rate is positive.";
  return null;
}

const needToData = (n: Need): Data => (n === "overseers" ? mConStr1([]) : mConStr0([n.members]));

export const termsToData = (t: Terms): Data =>
  mConStr0([
    t.rules,
    t.depositors,
    option(t.endDate, (d) => d),
    addressToData(t.returnAddress),
    bool(t.treasuryFunded),
    modeToData(t.mode),
    t.assets.map((a) =>
      mConStr0([
        assetToData(a.asset),
        a.interval,
        option(a.cap, (c) => c),
        a.tiers.map((tier) => mConStr0([tier.over, needToData(tier.needs)])),
      ]),
    ),
    t.payees.map((p) => mConStr0([credentialToData(p.payee), assetToData(p.asset), p.total])),
    t.scheduleTo.map(credentialToData),
    option(t.revenue, (r) => mConStr0([r.share, r.season])),
    option(t.points, (p) => mConStr0([assetToData(p.paidIn), p.numerator, p.denominator, p.name])),
  ]);

export type PeriodSpend = { asset: AssetClass; period: number; spent: bigint };
export type Paid = { payee: Credential; asset: AssetClass; paid: bigint };
export type RulesState = { periods: PeriodSpend[]; paid: Paid[] };

export const EMPTY_STATE: RulesState = { periods: [], paid: [] };

export const rulesStateToData = (s: RulesState): Data =>
  mConStr0([
    s.periods.map((p) => mConStr0([assetToData(p.asset), p.period, p.spent])),
    s.paid.map((p) => mConStr0([credentialToData(p.payee), assetToData(p.asset), p.paid])),
  ]);

export type StreamAsset = { asset: AssetClass; total: bigint };

export type StreamDatum = {
  recipient: Credential;
  /** Bech32. */
  recipientAddress: string;
  assets: StreamAsset[];
  start: number;
  end: number;
  cliff: number;
  reserve: bigint;
};

export const streamToData = (s: StreamDatum): Data =>
  mConStr0([
    credentialToData(s.recipient),
    addressToData(s.recipientAddress),
    s.assets.map((a) => mConStr0([assetToData(a.asset), a.total])),
    s.start,
    s.end,
    s.cliff,
    s.reserve,
  ]);

export const StreamAction = {
  claim: (): Data => mConStr0([]),
  stop: (): Data => mConStr1([]),
  move: (recipient: Credential, address: string): Data =>
    mConStr2([credentialToData(recipient), addressToData(address)]),
};

export const ControlSpend = {
  pause: (): Data => mConStr0([]),
  resume: (): Data => mConStr1([]),
  changeOverseers: (): Data => mConStr2([]),
  freeze: (card: string): Data => mConStr(3, [card]),
  unfreeze: (card: string): Data => mConStr(4, [card]),
  close: (): Data => mConStr(5, []),
};

/** An output reference as Plutus data (also how payout tags are written). */
/**
 * Decode every UTxO at a script address one by one, dropping any that won't
 * decode: anyone can send an output with any datum (or none) to a script
 * address, and one such output must not hide the account's real records.
 */
export function decodeEach<T>(utxos: UTxO[], read: (u: UTxO) => T | null): T[] {
  const out: T[] = [];
  for (const u of utxos) {
    if (!u.output.plutusData) continue;
    try {
      const v = read(u);
      if (v !== null) out.push(v);
    } catch {
      // Not one of ours: skip it.
    }
  }
  return out;
}

/** The asset name of the one token of `policy` a UTxO holds, or null if it holds none or several. */
export function onlyTokenOf(u: UTxO, policy: string): string | null {
  const units = u.output.amount.filter((a) => a.unit.startsWith(policy) && a.unit.length > 56);
  return units.length === 1 && units[0]!.quantity === "1" ? units[0]!.unit.slice(56) : null;
}

export const outRefToData = (txHash: string, index: number): Data => mConStr0([txHash, index]);

/**
 * The name our validators give a token minted from a seed: blake2b-224 of the
 * seed's transaction id and its index as two big-endian bytes (`seed_name` in
 * `lib/yakusoku/keys.ak`). Bond records and vaults are named this way.
 */
export function seedName(seed: { txHash: string; outputIndex: number }): string {
  return blake2b.hash(seed.txHash + seed.outputIndex.toString(16).padStart(4, "0"), 28);
}

// ------------------------------------------------------------------ decoding

/** The JSON form of Plutus data (`deserializeDatum`). */
export type PlutusJson =
  | { constructor: number | bigint; fields: PlutusJson[] }
  | { bytes: string }
  | { int: number | bigint }
  | { list: PlutusJson[] }
  | { map: { k: PlutusJson; v: PlutusJson }[] };

const fail = (what: string): never => {
  throw new Error(`Unexpected on-chain record: ${what}`);
};

export function constr(j: PlutusJson, what = "constructor"): { index: number; fields: PlutusJson[] } {
  if (!("constructor" in j) || typeof j.constructor === "function") fail(what);
  const c = j as { constructor: number | bigint; fields: PlutusJson[] };
  return { index: Number(c.constructor), fields: c.fields };
}
export const bytes = (j: PlutusJson): string => ("bytes" in j ? j.bytes : fail("bytes"));
export const int = (j: PlutusJson): bigint => ("int" in j ? BigInt(j.int) : fail("int"));

export function releaseOf(j: PlutusJson): Release {
  const r = constr(j, "release");
  return r.index === 0 ? { kind: "atOnce" } : { kind: "vested", start: Number(int(r.fields[0]!)), end: Number(int(r.fields[1]!)) };
}
export const list = (j: PlutusJson): PlutusJson[] => ("list" in j ? j.list : fail("list"));
export const boolOf = (j: PlutusJson): boolean => constr(j, "bool").index === 1;
export function optionOf<T>(j: PlutusJson, f: (x: PlutusJson) => T): T | null {
  const c = constr(j, "option");
  return c.index === 0 ? f(c.fields[0]!) : null;
}
export function credentialOf(j: PlutusJson): Credential {
  const c = constr(j, "credential");
  return { kind: c.index === 0 ? "key" : "script", hash: bytes(c.fields[0]!) };
}
export const assetOf = (j: PlutusJson): AssetClass => {
  const c = constr(j, "asset");
  return { policy: bytes(c.fields[0]!), name: bytes(c.fields[1]!) };
};

export const decode = (cbor: string): PlutusJson => deserializeDatum<PlutusJson>(cbor);

/** Plutus data read from the chain, back into Mesh's form, losslessly. */
export function toData(j: PlutusJson): Data {
  if ("constructor" in j && typeof j.constructor !== "function") {
    const c = j as { constructor: number | bigint; fields: PlutusJson[] };
    return mConStr(Number(c.constructor), c.fields.map(toData));
  }
  if ("bytes" in j) return j.bytes;
  if ("int" in j) return BigInt(j.int);
  if ("list" in j) return j.list.map(toData);
  if ("map" in j) return new Map(j.map.map(({ k, v }) => [toData(k), toData(v)]));
  return fail("data");
}

export function controlOf(cbor: string): Control {
  const c = constr(decode(cbor), "control");
  const p = constr(c.fields[0]!, "parts").fields.map(bytes);
  return {
    parts: {
      signers: p[0]!,
      terms: p[1]!,
      wallet: p[2]!,
      walletToken: p[3]!,
      stake: p[4]!,
      stream: p[5]!,
      milestone: p[6]!,
      airdrop: p[7]!,
      vesting: p[8]!,
      home: p[9]!,
      claims: p[10]!,
    },
    overseers: list(c.fields[1]!).map(bytes),
    overseerThreshold: Number(int(c.fields[2]!)),
    paused: boolOf(c.fields[3]!),
    frozen: list(c.fields[4]!).map(bytes),
    closed: boolOf(c.fields[5]!),
  };
}

export function rulesStateOf(j: PlutusJson): RulesState {
  const c = constr(j, "rules state");
  return {
    periods: list(c.fields[0]!).map((p) => {
      const f = constr(p).fields;
      return { asset: assetOf(f[0]!), period: Number(int(f[1]!)), spent: int(f[2]!) };
    }),
    paid: list(c.fields[1]!).map((p) => {
      const f = constr(p).fields;
      return { payee: credentialOf(f[0]!), asset: assetOf(f[1]!), paid: int(f[2]!) };
    }),
  };
}

/** The settings record's `{current, next, next_apply}`. */
export function settingsOf(cbor: string): { current: PlutusJson; next: PlutusJson | null; nextApply: number | null } {
  const c = constr(decode(cbor), "settings");
  return {
    current: c.fields[0]!,
    next: optionOf(c.fields[1]!, (x) => x),
    nextApply: optionOf(c.fields[2]!, (x) => Number(int(x))),
  };
}

export function walletConfigOf(j: PlutusJson): { members: string[]; threshold: number } {
  const c = constr(j, "signers");
  return { members: list(c.fields[0]!).map(bytes), threshold: Number(int(c.fields[1]!)) };
}

/** A bech32 address from its Plutus form, for display. Needs the network id. */
export function needFrom(j: PlutusJson): Need {
  const c = constr(j);
  return c.index === 1 ? "overseers" : { members: Number(int(c.fields[0]!)) };
}

/** Terms as stored (the return address stays in Plutus form: compare, don't print). */
/** Terms read from the chain: the return address both as bech32 (for `networkId`) and as stored. */
export function termsOf(j: PlutusJson, networkId: 0 | 1 = 0): Terms & { returnAddressData: PlutusJson } {
  const f = constr(j, "terms").fields;
  const mode = constr(f[5]!);
  return {
    rules: list(f[0]!).map(bytes),
    depositors: list(f[1]!).map(bytes),
    endDate: optionOf(f[2]!, (x) => Number(int(x))),
    returnAddressData: f[3]!,
    returnAddress: serializeAddressObj(f[3]! as Parameters<typeof serializeAddressObj>[0], networkId),
    treasuryFunded: boolOf(f[4]!),
    mode:
      mode.index === 0
        ? { kind: "team" }
        : mode.index === 1
          ? { kind: "company" }
          : { kind: "community", daoExecute: bytes(mode.fields[0]!) },
    assets: list(f[6]!).map((a) => {
      const af = constr(a).fields;
      return {
        asset: assetOf(af[0]!),
        interval: Number(int(af[1]!)),
        cap: optionOf(af[2]!, int),
        tiers: list(af[3]!).map((t) => {
          const tf = constr(t).fields;
          return { over: int(tf[0]!), needs: needFrom(tf[1]!) };
        }),
      };
    }),
    payees: list(f[7]!).map((p) => {
      const pf = constr(p).fields;
      return { payee: credentialOf(pf[0]!), asset: assetOf(pf[1]!), total: int(pf[2]!) };
    }),
    scheduleTo: list(f[8]!).map(credentialOf),
    revenue: optionOf(f[9]!, (r) => {
      const rf = constr(r).fields;
      return { share: Number(int(rf[0]!)), season: bytes(rf[1]!) };
    }),
    points: optionOf(f[10]!, (p) => {
      const pf = constr(p).fields;
      return { paidIn: assetOf(pf[0]!), numerator: int(pf[1]!), denominator: int(pf[2]!), name: bytes(pf[3]!) };
    }),
  };
}

/**
 * Mainnet's per-transaction limits (protocol parameters as of Dec 2026):
 * what every transaction is built to fit, so one that passes on preprod
 * (memory 17.5M there) passes on mainnet too.
 */
export const MAX_TX_BYTES = 16_384;
export const MAX_MEM = 16_500_000n;
export const MAX_STEPS = 10_000_000_000n;
