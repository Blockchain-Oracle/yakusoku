import { addressProblem, decodeAddress } from "./address";
import type { Network } from "./networks";

export function walletBatch(raw: string, network: Network) {
  const values = raw
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean);
  if (!values.length || values.length > 10 || raw.length > 1800) return { error: "Enter one to ten wallet addresses." } as const;
  const wallets = new Map<string, string>();
  for (const [i, address] of values.entries()) {
    const issue = addressProblem(address, network, { key: true });
    if (issue) return { error: "Address " + (i + 1) + " · " + issue } as const;
    const key = decodeAddress(address)!.paymentHash;
    if (!wallets.has(key)) wallets.set(key, address);
  }
  return { wallets: [...wallets], duplicates: values.length - wallets.size } as const;
}
