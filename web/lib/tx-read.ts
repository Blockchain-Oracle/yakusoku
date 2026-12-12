// Reads a Conway transaction's body from its bytes (PAY-03): outputs with their addresses and
// values, the fee, the validity window, the keys it names, its network and its certificates. The
// read-back a person checks before signing comes from here, so it shows what the bytes say, not
// what we meant to build. Runs in the browser and on the server; no Mesh.

import { Decoder } from "cbor-x";
import { hexToBech32 } from "./address";

export type ReadValue = {
  lovelace: bigint;
  assets: { unit: string; quantity: bigint }[];
};
export type ReadOutput = {
  index: number;
  address: string;
  value: ReadValue;
  datum: boolean;
  script: boolean;
  /** An inline datum's own bytes, as hex. */ inlineDatum: string | null;
};
export type ReadTx = {
  inputs: { txHash: string; index: number }[];
  referenceInputs: { txHash: string; index: number }[];
  outputs: ReadOutput[];
  fee: bigint;
  /** Slots, as the body states them. */
  validFrom: number | null;
  validUntil: number | null;
  requiredSigners: string[];
  networkId: number | null;
  /** Lovelace the certificates lock as deposits. */
  certificateDeposits: bigint;
  certificateRefunds: bigint;
  certificates: number;
  mint: { unit: string; quantity: bigint }[];
  collateral: { txHash: string; index: number }[];
};

const decoder = new Decoder({
  mapsAsObjects: false,
  useRecords: false,
  int64AsType: "bigint",
} as ConstructorParameters<typeof Decoder>[0]);

const hex = (b: unknown) => (b instanceof Uint8Array ? Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("") : "");
const fromHex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));
const big = (v: unknown) => (typeof v === "bigint" ? v : BigInt(v as number));

/** cbor-x leaves unknown tags as { tag, value }; tag 258 marks a set. Both read as plain lists. */
function list(v: unknown): unknown[] {
  const u = untag(v);
  if (Array.isArray(u)) return u;
  if (u instanceof Set) return [...u];
  return [];
}
function untag(v: unknown): unknown {
  let u = v;
  while (u && typeof u === "object" && "tag" in (u as object) && "value" in (u as object)) u = (u as { value: unknown }).value;
  return u;
}

function readValue(v: unknown): ReadValue {
  const u = untag(v);
  if (typeof u === "number" || typeof u === "bigint") return { lovelace: big(u), assets: [] };
  const [coin, multi] = u as [unknown, Map<Uint8Array, Map<Uint8Array, unknown>>];
  const assets: ReadValue["assets"] = [];
  if (multi instanceof Map) for (const [policy, names] of multi) for (const [name, q] of names) assets.push({ unit: hex(policy) + hex(name), quantity: big(q) });
  return { lovelace: big(coin), assets };
}

/** datum_option = [0, hash] / [1, #6.24(bytes)]: the inline datum's bytes, as they were encoded. */
function inlineOf(v: unknown): string | null {
  const d = untag(v);
  if (!Array.isArray(d) || Number(d[0]) !== 1) return null;
  const b = d[1] && typeof d[1] === "object" && "value" in (d[1] as object) ? (d[1] as { value: unknown }).value : d[1];
  return b instanceof Uint8Array ? hex(b) : null;
}

function readRef(v: unknown) {
  const [h, i] = untag(v) as [Uint8Array, number | bigint];
  return { txHash: hex(h), index: Number(i) };
}

export function readTx(cborHex: string): ReadTx {
  const tx = decoder.decode(fromHex(cborHex)) as unknown[];
  const body = untag(tx[0]) as Map<number, unknown>;
  const get = (k: number) => body.get(k);

  const outputs = list(get(1)).map((o, index): ReadOutput => {
    const out = untag(o);
    if (out instanceof Map) {
      return {
        index,
        address: hexToBech32(hex(out.get(0))),
        value: readValue(out.get(1)),
        datum: out.has(2),
        script: out.has(3),
        inlineDatum: inlineOf(out.get(2)),
      };
    }
    const arr = out as unknown[];
    return {
      index,
      address: hexToBech32(hex(arr[0])),
      value: readValue(arr[1]),
      datum: arr.length > 2,
      script: false,
      inlineDatum: null,
    };
  });

  let certificateDeposits = 0n;
  let certificateRefunds = 0n;
  const certs = list(get(4));
  for (const c of certs) {
    const cert = untag(c) as unknown[];
    const kind = Number(cert[0]);
    // 0: legacy stake registration (deposit from the key deposit, 2 ada); 7, 11, 12, 13: Conway registrations carry theirs.
    if (kind === 1) certificateRefunds += 2_000_000n;
    if (kind === 8) certificateRefunds += big(cert[2]);
    if (kind === 0) certificateDeposits += 2_000_000n;
    else if (kind === 7 || kind === 11 || kind === 12) certificateDeposits += big(cert[cert.length - 1]);
    else if (kind === 13) certificateDeposits += big(cert[cert.length - 1]);
  }

  const mint: ReadTx["mint"] = [];
  const m = untag(get(9));
  if (m instanceof Map) for (const [policy, names] of m as Map<Uint8Array, Map<Uint8Array, unknown>>) for (const [name, q] of names) mint.push({ unit: hex(policy) + hex(name), quantity: big(q) });

  return {
    inputs: list(get(0)).map(readRef),
    referenceInputs: list(get(18)).map(readRef),
    outputs,
    fee: big(get(2) ?? 0),
    validFrom: get(8) === undefined ? null : Number(get(8)),
    validUntil: get(3) === undefined ? null : Number(get(3)),
    requiredSigners: list(get(14)).map(hex),
    networkId: get(15) === undefined ? null : Number(get(15)),
    certificateDeposits,
    certificateRefunds,
    certificates: certs.length,
    mint,
    collateral: list(get(13)).map(readRef),
  };
}

/**
 * What a chain of transactions takes from one wallet in all: fees, certificate deposits, and every
 * output to anyone else that a later transaction of the chain doesn't spend again.
 */
/** The same sums, kept apart per transaction (by its position in `txs`). */
export function chainCostEach(txs: { txHash: string; tx: string }[], home: string): { fees: bigint; deposits: bigint; locked: bigint }[] {
  const read = txs.map((t) => ({ hash: t.txHash, body: readTx(t.tx) }));
  const spent = new Set(read.flatMap((r) => r.body.inputs.map((i) => `${i.txHash}#${i.index}`)));
  return read.map((r) => ({
    fees: r.body.fee,
    deposits: r.body.certificateDeposits,
    locked: r.body.outputs.reduce((sum, o) => (o.address !== home && !spent.has(`${r.hash}#${o.index}`) ? sum + o.value.lovelace : sum), 0n),
  }));
}

export function chainCost(txs: { txHash: string; tx: string }[], home: string): { fees: bigint; deposits: bigint; locked: bigint } {
  const read = txs.map((t) => ({ hash: t.txHash, body: readTx(t.tx) }));
  const spent = new Set(read.flatMap((r) => r.body.inputs.map((i) => `${i.txHash}#${i.index}`)));
  let fees = 0n;
  let deposits = 0n;
  let locked = 0n;
  for (const r of read) {
    fees += r.body.fee;
    deposits += r.body.certificateDeposits;
    for (const o of r.body.outputs) if (o.address !== home && !spent.has(`${r.hash}#${o.index}`)) locked += o.value.lovelace;
  }
  return { fees, deposits, locked };
}

export type PoolReview = {
 unit:string;lpUnit:string;address:string;factory:string;lock:string;home:string;
 unlock:number;ada:string;tokens:string;lp:string;ticker:string;decimals:number;carried:string;
};
export function matchesPool(tx:ReadTx,d:PoolReview){
 try{
  const find=(address:string)=>tx.outputs.filter(x=>x.address===address);
  const datum=(out:ReadOutput)=>list(decoder.decode(fromHex(out.inlineDatum!)));
  const quantity=(out:ReadOutput,unit:string)=>out.value.assets.find(x=>x.unit===unit)?.quantity;
  const policy=d.lpUnit.slice(0,56),name=d.lpUnit.slice(56);
  const max=9223372036854775807n;
  const minted=(unit:string,q:bigint)=>tx.mint.some(x=>x.unit===unit&&x.quantity===q);
  if(tx.mint.length!==3||!minted(policy+"4d5346",1n)||!minted(policy+"4d5350",1n)||!minted(d.lpUnit,max))return false;
  const factories=find(d.factory),pool=find(d.address),lock=find(d.lock);
  if(factories.length!==2||pool.length!==1||lock.length!==1)return false;
  if(factories.some(x=>quantity(x,policy+"4d5346")!==1n)||hex(datum(factories[0]!)[1])!==name||hex(datum(factories[1]!)[0])!==name)return false;
  const p=pool[0]!,l=lock[0]!,f=datum(p),v=datum(l);
  const lp=BigInt(d.lp),ada=BigInt(d.ada),tokens=BigInt(d.tokens);
  if(lp<=0n||p.value.lovelace!==ada+4500000n||quantity(p,d.unit)!==tokens||quantity(p,policy+"4d5350")!==1n||quantity(p,d.lpUnit)!==max-lp)return false;
  if(list(f[2]).map(hex).join("")!==d.unit||big(f[3])!==lp+10n||big(f[4])!==ada||big(f[5])!==tokens||big(f[6])!==30n||big(f[7])!==30n)return false;
  const lockAsset=list(list(v[2])[0]);
  return quantity(l,d.lpUnit)===lp&&list(v[2]).length===1&&hex(lockAsset[0])+hex(lockAsset[1])===d.lpUnit&&big(lockAsset[2])===lp&&
   [v[0],v[1]].every(x=>(x as {tag:number}).tag===122&&hex(list(x)[0])===d.home)&&
   Number(v[3])===d.unlock-1&&Number(v[4])===d.unlock&&Number(v[5])===d.unlock+1000;
 }catch{return false}
}
