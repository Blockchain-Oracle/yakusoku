// Reference scripts for parts we don't build ourselves. The library's builders
// attach every script inline; a DAO's or a bond's scripts are several KB each,
// so a transaction that runs three of them passes the 16 KB limit. These
// helpers publish scripts at the account's store and rewrite built parts to
// read a script from there whenever it sits there, matched by hash.

import { type BuiltTx, output, type PartEntry, type Payer, type TxBuilder, type UTxO } from "@meshsdk/core";

import type { Script } from "./scripts.js";

/** Store UTxOs that carry a reference script, by script hash. */
export type StoredScripts = Map<string, UTxO>;

export async function storedScripts(fetcher: { fetchAddressUTxOs(a: string): Promise<UTxO[]> }, store: string): Promise<StoredScripts> {
  const found: StoredScripts = new Map();
  for (const u of await fetcher.fetchAddressUTxOs(store)) if (u.output.scriptHash) found.set(u.output.scriptHash, u);
  return found;
}

type Witnessed = { witness?: { type?: string; script?: { type?: string; scriptHash?: string; version?: string } } };

/** The same parts, each attached script that sits at the store read from there instead. */
export function byReference(parts: PartEntry, stored: StoredScripts): PartEntry {
  if (Array.isArray(parts)) return parts.map((p) => byReference(p, stored)) as PartEntry;
  if (!parts || typeof parts !== "object") return parts;
  const script = (parts as Witnessed).witness?.script;
  if (script?.type !== "attached" || !script.scriptHash) return parts;
  const at = stored.get(script.scriptHash);
  if (!at) return parts;
  const witness = (parts as Witnessed).witness!;
  return {
    ...(parts as object),
    witness: {
      ...witness,
      script: {
        type: "reference",
        input: { transaction_id: at.input.txHash, index: at.input.outputIndex },
        version: script.version,
        scriptHash: script.scriptHash,
      },
    },
  } as unknown as PartEntry;
}

/** Scripts in batches that each fit one transaction (a margin under 16 KB for inputs and witnesses). */
export function batches(scripts: Script[], max = 14_000): Script[][] {
  const out: Script[][] = [];
  for (const s of [...scripts].sort((a, b) => b.code.length - a.code.length)) {
    const fits = out.find((b) => b.reduce((n, x) => n + x.code.length / 2, 0) + s.code.length / 2 <= max);
    if (fits) fits.push(s);
    else out.push([s]);
  }
  return out;
}

/** Publishes scripts as reference outputs at the store, one transaction per batch. Their min-ada comes back at the store sweep. */
export async function buildStoreScripts(builder: TxBuilder, store: string, scripts: Script[], payer: Payer): Promise<BuiltTx> {
  return builder.build(
    scripts.map((s) => output({ address: store, value: {}, scriptRef: { code: s.code, version: s.version } })),
    { payer },
  );
}
