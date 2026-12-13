import { collateral, networkId, type TxWallet, type UTxO } from "@meshsdk/core";

type Coins = { getUtxos(): Promise<UTxO[]>; getCollateral?(): Promise<UTxO[]> };
const pureAda = (u: UTxO, min: bigint) =>
  u.output.amount.length === 1 && u.output.amount[0]!.unit === "lovelace" && !u.output.scriptRef && BigInt(u.output.amount[0]!.quantity) >= min;

const adaIn = (u: UTxO) => BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? "0");

/**
 * A UTxO of the signer's, big enough to stand as collateral: the one the
 * wallet keeps aside for it when it says (Eternl, Lace), else its largest
 * pure-ada coin, else its largest coin that also holds tokens. A wallet whose
 * change has gathered its tokens (a guest wallet holding tUSDM or LEAF) has
 * no pure-ada coin left; the builder then states the total collateral and
 * returns the rest of that coin, tokens included, as the ledger allows.
 */
export async function pickCollateral(payer: TxWallet): Promise<UTxO> {
  const aside = (await (payer as unknown as Coins).getCollateral?.().catch(() => [])) ?? [];
  const kept = aside.find((u) => pureAda(u, 5_000_000n));
  if (kept) return kept;
  const utxos = (await (payer as unknown as Coins).getUtxos()) ?? [];
  const usable = utxos
    .filter((u) => !u.output.scriptRef && adaIn(u) >= 5_000_000n)
    .sort((a, b) => Number(adaIn(b) - adaIn(a)));
  const pick = usable.find((u) => u.output.amount.length === 1) ?? usable[0];
  if (!pick) throw new Error("The signer needs a UTxO of at least 5 ada for collateral");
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
