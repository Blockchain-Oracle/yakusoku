// What a backend needs to build transactions for someone else's wallet and
// finish them: a chain session per network (Demeter or the local devnet), the
// builder, and Mesh's witness, signature and address helpers. The web app
// imports this subpath ("yakusoku-off-chain/server"); it never reaches a
// browser bundle.

import {
  CachedFetcher,
  addWitnesses,
  checkSignature,
  deserializeAddress,
  MeshWallet,
  type NetworkInput,
  output,
  vote,
  resolvePaymentKeyHash,
  resolveTxHash,
  signedKeyHashes,
  toMeshUtxo,
  TxBuildError,
  TxBuilder,
  type MeshFormatWallet,
  type UTxO,
} from "@meshsdk/core";

import { Ed25519PublicKey, getPublicKeyFromCoseKey } from "@meshsdk/core-cst";

import { type ChainProvider, createProvider, resolveNetwork } from "./node.js";
import { demeterBaseUrl } from "./provider/chain.js";

export { vote, addWitnesses, resolveTxHash, checkSignature, deserializeAddress, MeshWallet, resolvePaymentKeyHash, signedKeyHashes, toMeshUtxo, TxBuildError, TxBuilder };
export type { UTxO };
export type { ChainProvider };

export type ChainSource =
  | { network: "preprod" | "mainnet"; key: string }
  | { network: "devnet"; indexerUrl: string; adminUrl?: string };

export type Chain = {
  network: ChainSource["network"];
  provider: ChainProvider;
  builder: TxBuilder;
  networkInput: NetworkInput;
  networkId: 0 | 1;
  /** How long a built transaction stays valid, at most: the devnet's horizon is minutes, a public network's 36 hours. */
  horizonMs: number;
};

/** A provider and builder for one network. The devnet's slot clock is read from it. */
export async function openChain(src: ChainSource): Promise<Chain> {
  if (src.network === "devnet") {
    const provider = createProvider({ kind: "yaci", url: src.indexerUrl, adminUrl: src.adminUrl });
    const networkInput = await resolveNetwork(
      { network: "preprod", networkId: 0, provider: { kind: "yaci", url: src.indexerUrl, adminUrl: src.adminUrl }, mnemonic: [] },
      provider,
    );
    return { network: "devnet", provider, builder: new TxBuilder({ network: networkInput, provider }), networkInput, networkId: 0, horizonMs: 4 * 60_000 };
  }
  const provider = createProvider({ kind: "blockfrost", url: demeterBaseUrl(src.network, src.key) });
  return {
    network: src.network,
    provider,
    builder: new TxBuilder({ network: src.network, provider }),
    networkInput: src.network,
    networkId: src.network === "mainnet" ? 1 : 0,
    horizonMs: 35 * 3_600_000,
  };
}

/** A wallet from a mnemonic, reading through the chain's provider (the devnet's test wallets). */
export async function mnemonicWallet(chain: Chain, words: string[]): Promise<MeshWallet> {
  const wallet = new MeshWallet({
    networkId: chain.networkId,
    fetcher: chain.provider,
    submitter: chain.provider,
    key: { type: "mnemonic", words },
  });
  await wallet.init();
  return wallet;
}

/** A fresh 24-word mnemonic. */
export function newMnemonic(): string[] {
  return MeshWallet.brew(false, 256) as string[];
}

/** The payment key hash of a base or enterprise address. */
export const paymentKeyOf = (address: string): string => deserializeAddress(address).pubKeyHash;

/**
 * A browser wallet as a payer, given as data: the address its change goes to
 * (bech32) and the UTxOs its CIP-30 `getUtxos()` answered (CBOR, as given).
 * It builds, picks collateral and is read like a wallet, and signs nothing:
 * the person's wallet signs in their browser.
 */
export type BrowserPayer = MeshFormatWallet & { getChangeAddress(): Promise<string>; getUtxos(): Promise<UTxO[]>; getCollateral(): Promise<UTxO[]> };

/** A wallet as the browser described it: its coins and, when it keeps one aside, its collateral. */
export function browserPayer(changeAddress: string, utxos: readonly string[], collateral: readonly string[] = []): BrowserPayer {
  const list = utxos.map((u) => toMeshUtxo(u));
  const aside = collateral.map((u) => toMeshUtxo(u));
  return { getChangeAddress: async () => changeAddress, getUtxos: async () => list, getCollateral: async () => aside };
}

/**
 * Whether `signature` (CIP-30 `signData`, COSE) signs `message` with the
 * payment key of `address`. Mesh's own check also accepts the address's
 * stake key; a sign-in names the payment key, so that is checked here too.
 */
export async function verifySignIn(message: string, signed: { key: string; signature: string }, address: string): Promise<boolean> {
  let ok = false;
  try {
    ok = await checkSignature(message, signed, address);
  } catch {
    return false;
  }
  if (!ok) return false;
  const signer = Ed25519PublicKey.fromBytes(getPublicKeyFromCoseKey(signed.key)).hash().hex();
  return signer === deserializeAddress(address).pubKeyHash;
}

/**
 * A co-signer's witnesses (a CIP-30 `signTx(tx, true)` answer, or a whole
 * signed transaction) added to the stored transaction. Mesh checks each
 * witness against the body and changes only the witness set; the body's hash
 * is asserted unchanged all the same, and the keys that now sign are read
 * back from the result, never taken from the wallet's word.
 */
export async function mergeWitness(tx: string, witnesses: string): Promise<{ tx: string; signed: string[]; added: string[] }> {
  if (!/^[0-9a-f]+$/i.test(witnesses) || witnesses.length < 8) throw new Error("The wallet gave back no signature");
  const before = await signedKeyHashes(tx);
  const merged = await addWitnesses(tx, witnesses);
  if (resolveTxHash(merged) !== resolveTxHash(tx)) throw new Error("The wallet signed a different transaction");
  const signed = await signedKeyHashes(merged);
  return { tx: merged, signed, added: signed.filter((k) => !before.includes(k)) };
}
export { topupOnDevnet } from "./node.js";

/** Sends a finished transaction and clears Mesh's shared read cache, so the next build sees what it spent. */
export async function submitTx(chain: Chain, tx: string): Promise<string> {
  const hash = await chain.provider.submitTx(tx);
  CachedFetcher.wrap(chain.provider).clearVolatile();
  return hash;
}

/**
 * Sends `value` from a wallet the server holds (the preprod test-funds drip) to `to`, signs it with
 * that wallet and submits it. Returns the transaction's hash.
 */
export async function sendFrom(chain: Chain, wallet: MeshWallet, to: string, value: Record<string, bigint>): Promise<string> {
  const built = await chain.builder.build([output({ address: to, value })], { payer: wallet });
  const signed = await wallet.signTx(built.tx, false, true);
  return submitTx(chain, signed);
}

/** Whether a transaction is in a block (its outputs can be read). */
export async function isOnChain(chain: Chain, txHash: string): Promise<boolean> {
  try {
    return (await chain.provider.fetchUTxOs(txHash)).length > 0;
  } catch {
    return false;
  }
}

/** Whether an output is still unspent at its address: null when the provider can't say. */
export async function isUnspent(chain: Chain, address: string, ref: { txHash: string; outputIndex: number }): Promise<boolean | null> {
  try {
    const at = await chain.provider.fetchAddressUTxOs(address);
    return at.some((u) => u.input.txHash === ref.txHash && u.input.outputIndex === ref.outputIndex);
  } catch {
    return null;
  }
}
