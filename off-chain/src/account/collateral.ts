import { collateral, networkId, type TxWallet, type UTxO } from "@meshsdk/core";

type Coins = { getUtxos(): Promise<UTxO[]>; getCollateral?(): Promise<UTxO[]> };
const pureAda = (u: UTxO, min: bigint) =>
  u.output.amount.length === 1 && u.output.amount[0]!.unit === "lovelace" && !u.output.scriptRef && BigInt(u.output.amount[0]!.quantity) >= min;

/**
 * A pure-ada UTxO of the signer's, big enough to stand as collateral: the one
 * the wallet keeps aside for it when it says (Eternl, Lace), else its largest.
 */
export async function pickCollateral(payer: TxWallet): Promise<UTxO> {
  const aside = (await (payer as unknown as Coins).getCollateral?.().catch(() => [])) ?? [];
  const kept = aside.find((u) => pureAda(u, 5_000_000n));
  if (kept) return kept;
  const utxos = (await (payer as unknown as Coins).getUtxos()) ?? [];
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
 *
 * A wallet whose only coin would be its collateral has nothing else to pay
 * the fee with: a single coin and none kept aside, or a wallet that names its
 * only coin as its collateral (a MeshWallet does, and so do some browser
 * wallets). Then no collateral is named: the builder spends that coin and puts
 * the same coin up as collateral, which the ledger allows. A wallet that keeps
 * a coin aside apart from the ones it spends has that one used instead.
 */
export async function ownCollateral(payer: TxWallet) {
  const coins = payer as unknown as Coins;
  const utxos = (await coins.getUtxos()) ?? [];
  const aside = ((await coins.getCollateral?.().catch(() => [])) ?? []).some((u) => pureAda(u, 5_000_000n));
  if (!aside && utxos.length === 1) return { utxo: null, part: [], canSelect: undefined };
  const utxo = await pickCollateral(payer);
  const { txHash, outputIndex } = utxo.input;
  const isIt = (u: UTxO) => u.input.txHash === txHash && u.input.outputIndex === outputIndex;
  if (utxos.length > 0 && utxos.every(isIt)) return { utxo: null, part: [], canSelect: undefined };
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
