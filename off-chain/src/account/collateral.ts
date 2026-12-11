import type { TxWallet, UTxO } from "@meshsdk/core";

/** A pure-ada UTxO of the signer's, big enough to stand as collateral. */
export async function pickCollateral(payer: TxWallet): Promise<UTxO> {
  const utxos = (await (payer as unknown as { getUtxos(): Promise<UTxO[]> }).getUtxos()) ?? [];
  const pure = utxos
    .filter((u) => u.output.amount.length === 1 && u.output.amount[0]!.unit === "lovelace" && !u.output.scriptRef)
    .sort((a, b) => Number(BigInt(b.output.amount[0]!.quantity) - BigInt(a.output.amount[0]!.quantity)));
  const pick = pure.find((u) => BigInt(u.output.amount[0]!.quantity) >= 5_000_000n);
  if (!pick) throw new Error("The signer needs a UTxO of at least 5 ada, holding only ada, for collateral");
  return pick;
}
