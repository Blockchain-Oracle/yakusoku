// Read-only compatibility check. This script needs no wallet and submits nothing.
import { createHash } from "node:crypto";
import { resolveScriptHash } from "@meshsdk/core";
import { instantiate, type Blueprint } from "./scripts.js";

export const revision = "c3293ad435792ba502f5a2b1691c6736e5f167e6";
const files = {
  "plutus.json": "b88801834c021008f030906ec36854c3cf7e1b90",
  "deployed/preprod/script.json": "f6769e18a5e2db30fdd0858ed9bb81de31178d95",
  "deployed/preprod/params.json": "8877d11085bc11d2ee3ec11e5a9cfbe4e12a6106",
} as const;
async function source<T>(file: keyof typeof files): Promise<T> {
  const r = await fetch("https://raw.githubusercontent.com/minswap/minswap-dex-v2/" + revision + "/" + file, {
    signal: AbortSignal.timeout(18000),
  });
  if (!r.ok) throw Error(file + " unavailable (" + r.status + ")");
  const bytes = Buffer.from(await r.arrayBuffer());
  const sha = createHash("sha1")
    .update("blob " + bytes.length + "\0")
    .update(bytes)
    .digest("hex");
  if (sha !== files[file]) throw Error("Upstream file did not match pinned Git object: " + file);
  return JSON.parse(bytes.toString("utf8"));
}
export async function verifiedBlueprint() {
  const [blueprint, reference, params] = await Promise.all([
    source<Blueprint>("plutus.json"),
    source<Record<string, { script: string }>>("deployed/preprod/script.json"),
    source<{ seedTxIn: string; poolStakeCredential: { type: string; hash: string } }>("deployed/preprod/params.json"),
  ]);
  if (params.poolStakeCredential.type !== "Key") throw Error("Unexpected pool stake credential");
  const [txHash, index] = params.seedTxIn.split("#");
  const made = instantiate(blueprint, { txHash, outputIndex: Number(index) }, params.poolStakeCredential.hash);
  for (const [name, script] of Object.entries(made)) {
    const original = reference[name + "Script"].script;
    const match = original === script.code && resolveScriptHash(original, "V2") === script.hash;
    console.log(match ? "ok" : "mismatch", name, script.hash);
    if (!match) throw Error("Incompatible script " + name);
  }

  return blueprint;
}
