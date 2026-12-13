// The preprod test-funds drip (NET-04): a signed-in wallet asks once a day and gets enough test ada
// to open an account, plus tUSDM when the drip holds some. Preprod only; off when no drip wallet is
// configured. The send comes from our own wallet, so nothing here asks the person to sign.
import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, desc, eq, gt } from "drizzle-orm";
import type { MeshWallet } from "yakusoku-off-chain/server";
import { getDb } from "../db";
import { drips } from "../db/schema";
import { NETWORK, PREPROD_LEAF, type Network } from "../networks";
import { getChain } from "./chain";
import { getConfig } from "./config";
import { offchainServer } from "./offchain";

const DAY = 86_400_000;
/** Enough for an opening (about ₳160) with room for a deposit and a payment's fees. */
export const DRIP_ADA = 250_000_000n;
const DRIP_LEAF = 100n;
/** 25 tUSDM: enough to pay a few people, and the drip's tUSDM lasts as long as its ada. */
export const DRIP_STABLE = 25_000_000n;
/** What the drip keeps back for its own fees. */
const RESERVE = 3_000_000n;

export type DripState =
  | { kind: "off" }
  | { kind: "ready"; ada: string; stable: string | null; leaf?: string | null }
  | { kind: "used"; next: number; txHash: string | null }
  | { kind: "empty" };

const g = globalThis as unknown as { __ykDrip?: Promise<MeshWallet> };

function dripWallet(): Promise<MeshWallet> {
  const cfg = getConfig().drip;
  if (!cfg) throw new Error("The test-funds drip isn't set up on this server.");
  g.__ykDrip ??= (async () => {
    const { mnemonicWallet } = await offchainServer();
    return mnemonicWallet(await getChain("preprod"), cfg.words);
  })().catch((e) => {
    g.__ykDrip = undefined;
    throw e;
  });
  return g.__ykDrip;
}

const g2 = globalThis as unknown as { __ykDripHeld?: { at: number; held: Promise<{ ada: bigint; stable: bigint; leaf: bigint }> } };

/** What the drip holds, read at most once a minute (Home shows it on every visit). */
function holdings(fresh = false): Promise<{ ada: bigint; stable: bigint; leaf: bigint }> {
  const c = g2.__ykDripHeld;
  if (!fresh && c && Date.now() - c.at < 60_000) return c.held;
  const held = readHoldings();
  g2.__ykDripHeld = { at: Date.now(), held };
  held.catch(() => (g2.__ykDripHeld = undefined));
  return held;
}

async function readHoldings(): Promise<{ ada: bigint; stable: bigint; leaf: bigint }> {
  const w = await dripWallet();
  const utxos = await w.getUtxos();
  const unit = NETWORK.preprod.stable?.unit;
  let ada = 0n;
  let stable = 0n;
  let leaf = 0n;
  for (const u of utxos)
    for (const a of u.output.amount) {
      if (a.unit === "lovelace") ada += BigInt(a.quantity);
      else if (a.unit === unit) stable += BigInt(a.quantity);
      else if (a.unit === PREPROD_LEAF) leaf += BigInt(a.quantity);
    }
  return { ada, stable, leaf };
}

async function lastSend(network: Network, keyHash: string) {
  const { db } = await getDb();
  const [row] = await db
    .select()
    .from(drips)
    .where(and(eq(drips.network, network), eq(drips.keyHash, keyHash)))
    .orderBy(desc(drips.sentAt))
    .limit(1);
  return row ?? null;
}

export async function dripState(network: Network, keyHash: string): Promise<DripState> {
  if (network !== "preprod" || !getConfig().drip) return { kind: "off" };
  const last = await lastSend(network, keyHash);
  if (last && Date.now() - last.sentAt.getTime() < DAY) return { kind: "used", next: last.sentAt.getTime() + DAY, txHash: last.txHash };
  const h = await holdings().catch(() => null);
  if (!h || h.ada < DRIP_ADA + RESERVE) return { kind: "empty" };
  return {
    kind: "ready", ada: DRIP_ADA.toString(),
    stable: h.stable >= DRIP_STABLE ? DRIP_STABLE.toString() : null,
    leaf: h.leaf >= DRIP_LEAF ? DRIP_LEAF.toString() : null,
  };
}

/** Sends the day's test funds to the signed-in wallet. The row is written first, so two clicks send once. */
export async function sendDrip(network: Network, who: { keyHash: string; address: string }, cap?: bigint): Promise<{ txHash: string }> {
  if (network !== "preprod" || !who.address.startsWith("addr_test1")) throw new Error("Connect your Preprod wallet.");
  const state = await dripState(network, who.keyHash);
  if (state.kind === "off") throw new Error("Test funds are only on Preprod.");
  if (state.kind === "used") throw new Error("This wallet had its test funds today. Use the public faucet, or come back tomorrow.");
  if (state.kind === "empty") throw new Error("The test-funds wallet is empty right now. Use the public faucet.");
  const { db } = await getDb();
  const id = randomBytes(8).toString("hex");
  await db.insert(drips).values({ id, network, keyHash: who.keyHash, address: who.address });
  // Two clicks at once both pass the check above; the earliest row today wins, the other stands down.
  const today = await db
    .select({ id: drips.id })
    .from(drips)
    .where(and(eq(drips.network, network), eq(drips.keyHash, who.keyHash), gt(drips.sentAt, new Date(Date.now() - DAY))))
    .orderBy(asc(drips.sentAt), asc(drips.id));
  if (today[0]?.id !== id) {
    await db.delete(drips).where(eq(drips.id, id));
    throw new Error("This wallet's test funds are already on their way.");
  }
  try {
    const { sendFrom } = await offchainServer();
    // A caller may cap the share. Guest wallets ask for 250, the same as a connected wallet gets: opening a project costs ~171.
    const ada = cap !== undefined && cap < BigInt(state.ada) ? cap : BigInt(state.ada);
    const value: Record<string, bigint> = { lovelace: ada };
    if (state.stable) value[NETWORK.preprod.stable!.unit] = BigInt(state.stable);
    if (state.leaf) value[PREPROD_LEAF] = BigInt(state.leaf);
    const txHash = await sendFrom(await getChain("preprod"), await dripWallet(), who.address, value);
    await db.update(drips).set({ txHash }).where(eq(drips.id, id));
    g2.__ykDripHeld = undefined;
    return { txHash };
  } catch (e) {
    await db.delete(drips).where(eq(drips.id, id));
    throw e;
  }
}
