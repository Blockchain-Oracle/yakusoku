// Guest wallets (judge access): on Preprod, a visitor with no wallet extension gets a wallet in one
// click. Its words are made and sealed here, the visitor holds it by an httpOnly cookie, and the
// test-funds drip pays it on creation, so the first screen after the click is a funded wallet that
// signs in and signs like any CIP-30 wallet (the browser side answers CIP-30 through these calls).
// Test ada only: never on mainnet, and every entry point checks the network.
import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt } from "drizzle-orm";
import type { MeshWallet } from "yakusoku-off-chain/server";
import { getDb } from "../db";
import { guestWallets } from "../db/schema";
import { getChain } from "./chain";
import { offchainServer } from "./offchain";
import { protect, reveal } from "./work-requests";

export const GUEST_COOKIE = "yk_guest";
/** A judging room shares one address: room for a whole panel, still a ceiling on a script. */
const PER_IP_HOUR = 30;
const PER_DAY = 60;
/** Enough to open a project, pay from it and trade on Minswap; the rest of the drip (tUSDM, LEAF) as for anyone. */
// Enough to open a project (₳ 170.57 on Preprod, most of it returned on closing) and still trade:
// the same as a day's test funds.
const GUEST_ADA = 250_000_000n;
const failures = ((globalThis as unknown as { __ykGuestFail?: Map<string, string> }).__ykGuestFail ??= new Map());

/** Why the drip couldn't fund this guest wallet, if it couldn't. */
export const fundingFailure = (id: string) => failures.get(id) ?? null;

const g = globalThis as unknown as { __ykGuests?: Map<string, Promise<MeshWallet>> };
const seal = (id: string) => "guest/preprod/" + id;
const ipHashOf = (ip: string) => createHash("sha256").update((process.env.SESSION_SECRET ?? "yakusoku") + "|" + ip).digest("hex").slice(0, 32);

export async function guestRow(id: string | undefined | null) {
  if (!id || !/^[0-9a-f]{32}$/.test(id)) return null;
  const { db } = await getDb();
  const [row] = await db.select().from(guestWallets).where(eq(guestWallets.id, id));
  return row ?? null;
}

export async function guestWallet(id: string): Promise<MeshWallet> {
  const cache = (g.__ykGuests ??= new Map());
  let w = cache.get(id);
  if (!w) {
    w = (async () => {
      const row = await guestRow(id);
      if (!row) throw new Error("This guest wallet is gone. Make a new one from Connect wallet.");
      const words = JSON.parse(reveal(seal(id), row.sealed).toString()) as string[];
      const { mnemonicWallet } = await offchainServer();
      return mnemonicWallet(await getChain("preprod"), words);
    })();
    w.catch(() => cache.delete(id));
    cache.set(id, w);
  }
  return w;
}

/** Makes a guest wallet for this visitor and asks the drip to fund it; the funding lands within a block or two. */
export async function createGuest(ip: string): Promise<{ id: string; address: string; keyHash: string }> {
  const { db } = await getDb();
  const ipHash = ipHashOf(ip);
  const hour = new Date(Date.now() - 3_600_000),
    day = new Date(Date.now() - 86_400_000);
  const [[mine], [all]] = await Promise.all([
    db.select({ n: count() }).from(guestWallets).where(and(eq(guestWallets.ipHash, ipHash), gt(guestWallets.createdAt, hour))),
    db.select({ n: count() }).from(guestWallets).where(gt(guestWallets.createdAt, day)),
  ]);
  if ((mine?.n ?? 0) >= PER_IP_HOUR) throw new Error("Too many guest wallets from this network this hour. Try again later, or connect your own wallet.");
  if ((all?.n ?? 0) >= PER_DAY) throw new Error("Today's guest wallets are all handed out. Connect your own Preprod wallet instead.");
  // Never hand out a wallet the drip can't fund.
  const { dripState } = await import("./drip");
  const drip = await dripState("preprod", "0".repeat(56));
  if (drip.kind === "off") throw new Error("Test funds are off on this server. Connect your own Preprod wallet instead.");
  if (drip.kind === "empty")
    throw new Error("The test-funds wallet is empty right now, so a new test wallet can't be funded. Connect your own Preprod wallet and use the public faucet.");
  const lib = await offchainServer();
  const id = randomBytes(16).toString("hex");
  const words = lib.newMnemonic();
  const w = await lib.mnemonicWallet(await getChain("preprod"), words);
  const address = await w.getChangeAddress();
  const keyHash = lib.paymentKeyOf(address);
  await db.insert(guestWallets).values({ id, keyHash, address, sealed: protect(seal(id), Buffer.from(JSON.stringify(words))), ipHash });
  (g.__ykGuests ??= new Map()).set(id, Promise.resolve(w));
  void fund(id, { keyHash, address });
  return { id, address, keyHash };
}

async function fund(id: string, who: { keyHash: string; address: string }) {
  try {
    const { sendDrip } = await import("./drip");
    const { txHash } = await sendDrip("preprod", who, GUEST_ADA);
    const { db } = await getDb();
    await db.update(guestWallets).set({ fundedTx: txHash }).where(eq(guestWallets.id, id));
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    failures.set(id, message);
    console.warn("[guest] funding failed:", message);
  }
}

/** The CIP-30 calls a guest wallet answers, each from its own key on the server. */
export async function guestCall(id: string, method: string, args: unknown[]): Promise<unknown> {
  const w = await guestWallet(id);
  switch (method) {
    case "getUtxos":
      return w.getUtxosHex();
    case "getCollateral":
      return w.getCollateralHex();
    case "getBalance":
      return null;
    case "getChangeAddress":
      return w.getChangeAddressHex();
    case "getUsedAddresses":
      return w.getUsedAddressesHex();
    case "getRewardAddresses":
      return w.getRewardAddressesHex();
    case "signTx": {
      const [tx] = args as [string];
      if (typeof tx !== "string" || !/^[0-9a-f]+$/i.test(tx)) throw new Error("Nothing to sign.");
      return w.signTx(tx, true, false);
    }
    case "signData": {
      const [, payload] = args as [string, string];
      if (typeof payload !== "string" || !/^[0-9a-f]*$/i.test(payload)) throw new Error("Nothing to sign.");
      return w.signData(payload, await w.getChangeAddress());
    }
    case "submitTx": {
      const [tx] = args as [string];
      const { submitTx } = await offchainServer();
      return submitTx(await getChain("preprod"), tx);
    }
    default:
      throw new Error("This wallet doesn't do " + method + ".");
  }
}
