import { collateral, networkId, type TxWallet, type UTxO } from "@meshsdk/core";

/** A pure-ada UTxO of the signer's, big enough to stand as collateral. */
export async function pickCollateral(payer: TxWallet): Promise<UTxO> {
  const utxos = (await (payer as unknown as { getUtxos(): Promise<UTxO[]> }).getUtxos()) ?? [];
  const pure = utxos
    .filter((u) => u.output.amount.length === 1 && u.output.amount[0]!.unit === "lovelace" && !u.output.scriptRef)
    .sort((a, b) => Number(BigInt(b.output.amount[0]!.quantity) - BigInt(a.output.amount[0]!.quantity)));
  const pick = pure.find((u) => BigInt(u.output.amount[0]!.quantity) >= 5_000_000n);
  if (!pick)
    throw new Error("The signer needs a UTxO of at least 5 ada, holding only ada, for collateral");
  return pick;
}

/**
 * The signer's collateral, put up as given and kept out of selection: Eternl
 * refuses a body whose collateral is also one of its inputs. Pass `part` with
 * the parts and `canSelect` with the build options.
 */
export async function ownCollateral(payer: TxWallet) {
  const utxo = await pickCollateral(payer);
  const { txHash, outputIndex } = utxo.input;
  return {
    utxo,
    part: collateral({ utxo }),
    canSelect: (u: { txHash: string; outputIndex: number }) => !(u.txHash === txHash && u.outputIndex === outputIndex),
  };
}

/**
 * The network, stated in the body. A co-signer's wallet that owns no input of
 * the transaction (a proposal, a card's wallet, a mint) has nothing else to
 * tell it the network, and Lace refuses to sign such a body.
 */
export function networkPart(id: 0 | 1) {
  return networkId({ network: id === 1 ? "mainnet" : "testnet" });
}
