// Our own small CIP-30 layer (SHELL-16, NET-02): the wallets a browser has, with their own names
// and icons; enable with the CIP-95 and CIP-142 extensions asked for (a wallet ignores what it
// doesn't know); the network read with CIP-142's magic first and CIP-30's network id as the
// fallback; addresses turned to bech32 here, so nothing of Mesh loads in the browser.

import { decodeAddress, hexToBech32 } from "../address";
import { NETWORK, type Network } from "../networks";

export type Cip30Api = {
  getNetworkId(): Promise<number>;
  getUtxos(amount?: string, paginate?: unknown): Promise<string[] | null>;
  getChangeAddress(): Promise<string>;
  getUsedAddresses(): Promise<string[]>;
  signTx(tx: string, partialSign?: boolean): Promise<string>;
  signData(addr: string, payload: string): Promise<{ signature: string; key: string }>;
  submitTx(tx: string): Promise<string>;
  getExtensions?(): Promise<{ cip: number }[]>;
  cip95?: { getPubDRepKey(): Promise<string> };
  cip142?: { getNetworkMagic(): Promise<number> };
  experimental?: { getCollateral?(): Promise<string[] | null> };
};

export type InjectedWallet = {
  id: string;
  name: string;
  icon: string;
  apiVersion?: string;
  enable(opts?: { extensions?: { cip: number }[] }): Promise<Cip30Api>;
  isEnabled(): Promise<boolean>;
};

/** Wallets we know, in the order we list them, with where to get them when none is installed. */
export const KNOWN_WALLETS = [
  { id: "lace", name: "Lace", url: "https://www.lace.io" },
  { id: "eternl", name: "Eternl", url: "https://eternl.io" },
  { id: "vespr", name: "VESPR", url: "https://vespr.xyz" },
  { id: "yoroi", name: "Yoroi", url: "https://yoroi-wallet.com" },
  { id: "typhoncip30", name: "Typhon", url: "https://typhonwallet.io" },
  { id: "nufi", name: "NuFi", url: "https://nu.fi" },
  { id: "begin", name: "Begin", url: "https://begin.is" },
] as const;

/** A stale guest injection or saved test-wallet ID must never open another network's wallet. */
export function walletAllowed(id: string, network: Network) {
  if (id === "yakusoku") return network === "preprod";
  if (id.startsWith("devnet:")) return network === "devnet";
  return true;
}

/** Every CIP-30 wallet for this page, one per name (Eternl also answers as "ccvault"). */
export function injectedWallets(network: Network): InjectedWallet[] {
  if (typeof window === "undefined") return [];
  const c = (window as unknown as { cardano?: Record<string, Partial<InjectedWallet>> }).cardano;
  if (!c) return [];
  const seen = new Set<string>();
  const out: InjectedWallet[] = [];
  const order = KNOWN_WALLETS.map((w) => w.id as string);
  const keys = Object.keys(c).sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  for (const id of keys) {
    if (!walletAllowed(id, network) || id.startsWith("devnet:")) continue;
    const w = c[id];
    if (!w || typeof w !== "object" || typeof w.enable !== "function" || typeof w.name !== "string") continue;
    const name = w.name.replace(/[^\p{L}\p{N} .-]/gu, "").slice(0, 24) || id;
    if (seen.has(name.toLowerCase()) || id === "ccvault") continue;
    seen.add(name.toLowerCase());
    out.push({
      id,
      name,
      icon: typeof w.icon === "string" && w.icon.startsWith("data:image/") ? w.icon : "",
      apiVersion: w.apiVersion,
      enable: w.enable.bind(w),
      isEnabled: typeof w.isEnabled === "function" ? w.isEnabled.bind(w) : async () => false,
    });
  }
  return out;
}

export async function enableWallet(w: InjectedWallet): Promise<Cip30Api> {
  try {
    return await w.enable({ extensions: [{ cip: 95 }, { cip: 142 }] });
  } catch (e) {
    // A user's refusal is final; anything else may be a wallet that chokes on extensions.
    if (isRefusal(e)) throw e;
    return w.enable();
  }
}

export function isRefusal(e: unknown): boolean {
  const code = (e as { code?: number })?.code;
  const info = String((e as { info?: string; message?: string })?.info ?? (e as Error)?.message ?? "");
  return code === -3 || code === 2 || code === 3 || /refus|reject|declin|cancel|denied|user/i.test(info);
}

export type NetworkRead = { magic: number | null; networkId: number; label: string };

/** Only report a destination when the wallet's signals agree. CIP-30 ID 0 alone
 * identifies a test network, never which one. */
export function walletNetwork({ magic, networkId }: Pick<NetworkRead, "magic" | "networkId">): Network | null {
  if (magic === null) return networkId === 1 ? "mainnet" : null;
  return Object.values(NETWORK).find((n) => n.magic === magic && n.networkId === networkId)?.name ?? null;
}

export function unidentifiedTestnet(read: NetworkRead) {
  return read.networkId === 0 && read.magic === null;
}

export async function readNetwork(api: Cip30Api): Promise<NetworkRead> {
  // A failed or malformed CIP-142 response is not permission to skip the check.
  let magic: number | null = null;
  if (api.cip142?.getNetworkMagic) {
    magic = await api.cip142.getNetworkMagic();
    if (!Number.isSafeInteger(magic) || magic < 0) throw new Error("The wallet reported an invalid network. Reconnect and try again.");
  }
  const networkId = await api.getNetworkId();
  const known = walletNetwork({ networkId, magic });
  const label = known ? (known === "mainnet" ? "Mainnet" : NETWORK[known].label)
    : networkId === 0 && magic === 2 ? "Preview"
    : networkId === 0 && magic === null ? "an unidentified test network"
    : "an unsupported network";
  return { magic, networkId, label };
}

/** Confirmation applies only to this connection, never overrides known magic or a changed address. */
export function fitsNetwork(read: NetworkRead, network: Network, confirmedPreprod = false): boolean {
  return walletNetwork(read) === network || (network === "preprod" && confirmedPreprod && unidentifiedTestnet(read));
}

export async function checkWallet(api: Cip30Api, network: Network, confirmedPreprod = false, expectedAddress?: string) {
  const read = await readNetwork(api);
  if (!fitsNetwork(read, network, confirmedPreprod)) return { ok: false as const, read };
  const addr = await walletAddress(api);
  const info = decodeAddress(addr.bech32);
  if (!info?.keyPayment || info.networkId !== NETWORK[network].networkId) {
    throw new Error("The wallet address doesn't match this network. Check your wallet settings and reconnect.");
  }
  if (expectedAddress && expectedAddress !== addr.bech32) {
    throw new Error("Your wallet account changed. Reconnect to use the current account.");
  }
  return {
    ok: true as const,
    address: addr.bech32,
    addressHex: addr.hex,
    keyHash: info.paymentHash,
    confirmedPreprod: confirmedPreprod && unidentifiedTestnet(read),
  };
}

/** Connect links are one-shot. Preserve the view and anchor when removing the flag. */
export function consumeConnectFlag(url: URL): string | null {
  if (url.searchParams.get("connect") !== "1") return null;
  url.searchParams.delete("connect");
  return url.pathname + url.search + url.hash;
}

export async function walletAddress(api: Cip30Api): Promise<{ hex: string; bech32: string }> {
  const raw = await api.getChangeAddress();
  const hex = /^[0-9a-f]+$/i.test(raw) ? raw : "";
  if (hex) return { hex, bech32: hexToBech32(hex) };
  // A few wallets answer in bech32 already.
  return { hex: raw, bech32: raw };
}

export const utf8ToHex = (s: string) => Array.from(new TextEncoder().encode(s), (b) => b.toString(16).padStart(2, "0")).join("");
