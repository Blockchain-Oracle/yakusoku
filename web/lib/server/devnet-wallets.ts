// The devnet's test wallets: named wallets whose keys live in ./.data and sign on the server, so the
// whole path (create, deposit, pay with two signers) can be walked in a browser with no wallet
// extension. Lead, Kofi and Ama are kept topped up; Kojo and Yaa start empty and stay so unless someone
// sends to them, which is what a newcomer's fresh wallet looks like. Yaa is kept for someone who has
// never signed in, so an invite can be walked to its end. They exist only on the local
// devnet; preprod and mainnet never see them, and every entry point checks the network first.

import "server-only";
import { offchainServer } from "./offchain";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { MeshWallet } from "yakusoku-off-chain/server";
import { getConfig } from "./config";
import { availability, getChain } from "./chain";

export const DEVNET_WALLETS = ["Lead", "Kofi", "Ama", "Kojo", "Yaa"] as const;
/** Never topped up from the faucet. */
const STARTS_EMPTY: readonly DevnetWalletName[] = ["Kojo", "Yaa"];
export type DevnetWalletName = (typeof DEVNET_WALLETS)[number];

export const isDevnetWallet = (x: unknown): x is DevnetWalletName =>
  typeof x === "string" && (DEVNET_WALLETS as readonly string[]).includes(x);

const g = globalThis as unknown as {
  __ykDevnet?: Map<DevnetWalletName, Promise<MeshWallet>>;
};

function assertDevnet() {
  if (!availability("devnet").open)
    throw new Error("Test wallets exist only on a local devnet.");
}

function mnemonics(): Record<DevnetWalletName, string[]> {
  const cfg = getConfig();
  mkdirSync(cfg.dataDir, { recursive: true });
  const file = path.join(
    /*turbopackIgnore: true*/ cfg.dataDir,
    "devnet-wallets.json",
  );
  const stored = existsSync(file)
    ? (JSON.parse(readFileSync(file, "utf8")) as Partial<
        Record<DevnetWalletName, string[]>
      >)
    : {};
  return stored as Record<DevnetWalletName, string[]>;
}

async function ensureMnemonics(): Promise<Record<DevnetWalletName, string[]>> {
  const cfg = getConfig();
  const file = path.join(
    /*turbopackIgnore: true*/ cfg.dataDir,
    "devnet-wallets.json",
  );
  const stored = mnemonics();
  const { newMnemonic } = await offchainServer();
  let changed = false;
  for (const n of DEVNET_WALLETS) {
    if (!stored[n]) {
      stored[n] = newMnemonic();
      changed = true;
    }
  }
  if (changed)
    writeFileSync(file, JSON.stringify(stored, null, 2), { mode: 0o600 });
  return stored;
}

export async function devnetWallet(
  name: DevnetWalletName,
): Promise<MeshWallet> {
  assertDevnet();
  g.__ykDevnet ??= new Map();
  let w = g.__ykDevnet.get(name);
  if (!w) {
    w = (async () => {
      const words = (await ensureMnemonics())[name];
      const { mnemonicWallet } = await offchainServer();
      return mnemonicWallet(await getChain("devnet"), words);
    })().catch((e) => {
      g.__ykDevnet?.delete(name);
      throw e;
    });
    g.__ykDevnet.set(name, w);
  }
  return w;
}

export type DevnetWalletInfo = {
  name: DevnetWalletName;
  address: string;
  keyHash: string;
  lovelace: string;
};

// A large balance in token-bearing outputs still cannot stand as collateral.
// Replenish only development payers that the local faucet already maintains.
const topping = new Map<string,Promise<void>>();
export async function devnetPayer(name: DevnetWalletName) {
  const wallet = await devnetWallet(name);
  if (STARTS_EMPTY.includes(name)) return wallet;
  const address = await wallet.getChangeAddress();
  const chain = await getChain("devnet");
  async function ensure() {
    const hasCollateral = async () => (await chain.provider.fetchAddressUTxOs(address)).some(u =>
      !u.output.scriptRef && u.output.amount.length === 1 && u.output.amount[0]?.unit === "lovelace" &&
      BigInt(u.output.amount[0].quantity) >= 5_000_000n);
    if (await hasCollateral()) return;
    await devnetTopUp(address, "10");
    if (!await hasCollateral()) throw new Error("Waiting for the devnet collateral deposit. Check again in a moment.");
  }
  if (!topping.has(name)) topping.set(name,ensure().finally(()=>topping.delete(name)));
  await topping.get(name);
  return wallet;
}

/** The wallets with their addresses and ada; each but Kojo and Yaa is topped up from the devnet's faucet when low. */
export async function devnetWallets(only?:string): Promise<DevnetWalletInfo[]> {
  assertDevnet();
  const chain = await getChain("devnet");
  const { paymentKeyOf, topupOnDevnet } =
    await offchainServer();
  // One at a time: the devnet's faucet spends one output per top-up and refuses parallel ones.
  const out: DevnetWalletInfo[] = [];
  for (const one of DEVNET_WALLETS.filter(name=>only===undefined||only===name).map((name) => async () => {
    const w = await devnetWallet(name);
    const address = await w.getChangeAddress();
    let utxos = await chain.provider.fetchAddressUTxOs(address);
    let lovelace = utxos.reduce(
      (s, u) =>
        s +
        BigInt(
          u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
        ),
      0n,
    );
    if (lovelace < 400_000_000n && !STARTS_EMPTY.includes(name)) {
      const warn = (e: unknown) => {
        console.warn(
          `[devnet] top-up of ${name} failed: ${e instanceof Error ? e.message : JSON.stringify(e)}`,
        );
        return false;
      };
      const a = await topupOnDevnet(chain.provider, address, "2000").catch(
        warn,
      );
      // Two separate outputs: one stands as collateral while the other pays.
      if (a) await topupOnDevnet(chain.provider, address, "50").catch(warn);
      else if (a === false)
        console.warn("[devnet] the provider can't top up (no admin URL)");
      // The faucet's transactions land in the next block or two.
      for (let i = 0; i < 6 && a; i++) {
        await new Promise((r) => setTimeout(r, 1_000));
        utxos = await chain.provider
          .fetchAddressUTxOs(address)
          .catch(() => utxos);
        if (utxos.length >= 2) break;
      }
      lovelace = utxos.reduce(
        (s, u) =>
          s +
          BigInt(
            u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0",
          ),
        0n,
      );
    }
    return {
      name,
      address,
      keyHash: paymentKeyOf(address),
      lovelace: lovelace.toString(),
    };
  }))
    out.push(await one());
  return out;
}

/** The devnet's own faucet (Yaci's admin top-up): test ada to any address on it, landed before it returns. */
export async function devnetTopUp(address: string, ada = "200"): Promise<void> {
  assertDevnet();
  const chain = await getChain("devnet");
  const { topupOnDevnet } = await offchainServer();
  const before = (await chain.provider.fetchAddressUTxOs(address).catch(() => [])).length;
  if (!(await topupOnDevnet(chain.provider, address, ada))) throw new Error("The devnet's faucet didn't answer.");
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 1_000));
    if ((await chain.provider.fetchAddressUTxOs(address).catch(() => [])).length > before) return;
  }
}

/** A witness set over `tx` from a test wallet: what a browser wallet's signTx(tx, true) answers. */
export async function devnetSignTx(
  name: DevnetWalletName,
  tx: string,
): Promise<string> {
  const w = await devnetWallet(name);
  return w.signTx(tx, true, false);
}

export async function devnetSignData(
  name: DevnetWalletName,
  payloadHex: string,
): Promise<{ key: string; signature: string; address: string }> {
  const w = await devnetWallet(name);
  const address = await w.getChangeAddress();
  const s = await w.signData(payloadHex, address);
  return { ...s, address };
}
