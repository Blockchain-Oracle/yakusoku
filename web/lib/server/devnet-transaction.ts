import "server-only";
import { decodeAddress } from "../address";
import { getChain } from "./chain";

export type DevnetOutput = {
  /** For inputs this is the funding transaction and original output index. */
  hash: string;
  index: number;
  address: string;
  assets: { unit: string; quantity: string }[];
  datum: boolean;
  /** A reference script is stored here. Script addresses alone do not imply this. */
  script: boolean;
};

export type DevnetTransaction = {
  hash: string;
  valid: true;
  block: number;
  blockHash: string;
  slot: number;
  confirmedAt: string;
  fee: string;
  inputs: DevnetOutput[];
  outputs: DevnetOutput[];
  references: DevnetOutput[];
  collateral: DevnetOutput[];
};

type RawOutput = {
  tx_hash?: string;
  output_index: number;
  address: string;
  amount: { unit: string; quantity: string | number }[];
  data_hash?: string | null;
  inline_datum?: string | null;
  reference_script_hash?: string | null;
  script_ref?: string | null;
  reference?: boolean;
  collateral?: boolean;
};
type Body = { hash: string; inputs: RawOutput[]; outputs: RawOutput[] };
type Header = Body & {
  invalid?: boolean;
  valid_contract?: boolean;
  block_height: number;
  block?: string;
  block_time?: number;
  slot: number;
  network_id?: number | null;
  netowrk_id?: number | null; // Yaci's current spelling.
  fees: string | number;
  total_output: string | number;
  utxo_count: number;
  reference_inputs?: RawOutput[] | null;
  collateral_inputs?: RawOutput[] | null;
};
type Block = { hash: string; height: number; number?: number; slot: number; time: number; tx_count: number };
type BlockEntry = { tx_hash: string; block_number: number; slot: number; fee: number | string; total_output: number | string };

const digest = /^[a-f0-9]{64}$/;
const asset = /^[a-f0-9]{56}(?:[a-f0-9]{2}){0,32}$/;
const ref = (o: DevnetOutput) => o.hash + "#" + o.index;
const index = (n: number) => Number.isSafeInteger(n) && n >= 0;
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error("Incomplete Devnet transaction.");
}
function integer(value: string | number) {
  check(typeof value === "string" ? /^(0|[1-9]\d*)$/.test(value) : index(value));
  return String(value);
}

function outputs(rows: RawOutput[], createdBy?: string): DevnetOutput[] {
  const seen = new Set<string>();
  return rows.map((o) => {
    const hash = o.tx_hash ?? createdBy;
    const address = decodeAddress(o.address);
    check(hash && digest.test(hash) && (!createdBy || hash === createdBy) && index(o.output_index));
    check(address?.networkId === 0 && address.kind !== "other" && address.bech32 === o.address);
    const units = new Set<string>();
    const assets = o.amount.map((a) => {
      check(typeof a.unit === "string" && (a.unit === "lovelace" || asset.test(a.unit)) && !units.has(a.unit));
      units.add(a.unit);
      const quantity = integer(a.quantity);
      check(quantity !== "0");
      return { unit: a.unit, quantity };
    });
    check(units.has("lovelace"));
    const result = {
      hash,
      index: o.output_index,
      address: o.address,
      assets,
      datum: !!(o.data_hash || o.inline_datum),
      script: !!(o.script_ref || o.reference_script_hash),
    };
    check(!seen.has(ref(result)));
    seen.add(ref(result));
    return result;
  });
}

function same(a: DevnetOutput, b: DevnetOutput) {
  return (
    ref(a) === ref(b) &&
    a.address === b.address &&
    a.datum === b.datum &&
    a.script === b.script &&
    a.assets.length === b.assets.length &&
    a.assets.every((x) => b.assets.some((y) => y.unit === x.unit && y.quantity === x.quantity))
  );
}

// The header and UTxO endpoint can return a different order. Match identities,
// not positions, and reject partial results even when the totals happen to agree.
function reconcile(left: DevnetOutput[], right: DevnetOutput[]) {
  const values = new Map(right.map((o) => [ref(o), o]));
  check(
    left.length === right.length &&
      left.every((o) => {
        const other = values.get(ref(o));
        return other && same(o, other);
      }),
  );
}

/** Read a valid local transaction, regardless of whether it pays, mints,
 * withdraws rewards or locks assets. No ordinary-payment balance assumptions. */
export async function devnetTransaction(hash: string): Promise<DevnetTransaction | null> {
  if (typeof hash !== "string" || !digest.test(hash)) return null;
  try {
    const chain = await getChain("devnet");
    check(chain.network === "devnet" && chain.networkId === 0);
    const { provider } = chain;
    const [tx, ledger] = await Promise.all([
      provider.get("txs/" + hash) as Promise<Header>,
      provider.get("txs/" + hash + "/utxos") as Promise<Body>,
    ]);
    check(tx.hash === hash && ledger.hash === hash);
    check(
      (tx.invalid === false || tx.valid_contract === true) &&
        (tx.invalid === undefined || tx.invalid === false) &&
        (tx.valid_contract === undefined || tx.valid_contract === true),
    );
    check((tx.network_id == null || tx.network_id === 0) && (tx.netowrk_id == null || tx.netowrk_id === 0));
    check(index(tx.block_height) && tx.block_height > 0 && index(tx.slot));
    const fee = integer(tx.fees);
    const inputs = outputs(ledger.inputs.filter((i) => !i.reference && !i.collateral));
    const created = outputs(
      ledger.outputs.filter((o) => !o.collateral),
      hash,
    ).sort((a, b) => a.index - b.index);
    check(inputs.length > 0 && tx.utxo_count === inputs.length && created.every((o, i) => o.index === i));
    reconcile(inputs, outputs(tx.inputs));
    reconcile(created, outputs(tx.outputs, hash));
    const total = created.reduce((n, o) => n + BigInt(o.assets.find((a) => a.unit === "lovelace")!.quantity), 0n);
    check(integer(tx.total_output) === String(total));

    // Yaci reports these separately. Other indexer versions also flag them
    // on the UTxO response. Never count either list as additional spending.
    const reads = outputs(ledger.inputs.filter((i) => i.reference));
    const pledged = outputs(ledger.inputs.filter((i) => i.collateral));
    const references = tx.reference_inputs ? outputs(tx.reference_inputs) : reads;
    const backing = tx.collateral_inputs ? outputs(tx.collateral_inputs) : pledged;
    if (reads.length) reconcile(reads, references);
    if (pledged.length) reconcile(pledged, backing);
    const spent = new Map(inputs.map((i) => [ref(i), i]));
    check(references.every((i) => !spent.has(ref(i))));
    const collateral = backing.filter((i) => {
      // A single-coin wallet can use its normal input as collateral too.
      const used = spent.get(ref(i));
      if (used) check(same(used, i));
      return !used;
    });

    const block = (await provider.get("blocks/" + tx.block_height)) as Block;
    check(
      block.height === tx.block_height &&
        (block.number === undefined || block.number === block.height) &&
        block.slot === tx.slot &&
        digest.test(block.hash) &&
        (tx.block === undefined || tx.block === block.hash),
    );
    check(index(block.time) && block.time > 0 && (tx.block_time === undefined || tx.block_time === block.time));
    // The local header omits its block hash. Confirm membership through the
    // block hash itself, including the transaction count and individual fee.
    check(index(block.tx_count) && block.tx_count > 0);
    const seen = new Set<string>();
    for (let page = 1; seen.size < block.tx_count; page++) {
      const entries = (await provider.get(`blocks/${block.hash}/txs?count=100&page=${page}`)) as BlockEntry[];
      check(Array.isArray(entries) && entries.length === Math.min(100, block.tx_count - seen.size));
      for (const entry of entries) {
        check(entry.block_number === block.height && entry.slot === block.slot && digest.test(entry.tx_hash) && !seen.has(entry.tx_hash));
        seen.add(entry.tx_hash);
        if (entry.tx_hash === hash) check(integer(entry.fee) === fee && integer(entry.total_output) === String(total));
      }
    }
    check(seen.has(hash));
    return {
      hash,
      valid: true,
      block: block.height,
      blockHash: block.hash,
      slot: block.slot,
      confirmedAt: new Date(block.time * 1000).toISOString(),
      fee,
      inputs,
      outputs: created,
      references,
      collateral,
    };
  } catch {
    return null;
  }
}
