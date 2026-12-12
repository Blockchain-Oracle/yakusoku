"use server";
import { bech32, hex } from "@scure/base";
import { blake2b } from "@noble/hashes/blake2.js";
import { actionInfo, registeredDrep, type ChainNet } from "@/lib/server/cardano-actions";
import { getChain, availability } from "@/lib/server/chain";
import { offchainServer } from "@/lib/server/offchain";
import { payerFor, type PayerInput } from "@/lib/server/opening";
import { decodeAddress } from "@/lib/address";
import { quantity } from "@/lib/format";

export async function prepareBallot(net: ChainNet, id: string, choice: "yes" | "no" | "abstain", pub: string, input: PayerInput) {
  if (
    (net !== "preprod" && net !== "mainnet") ||
    !availability(net).open ||
    !["yes", "no", "abstain"].includes(choice) ||
    input.kind !== "browser"
  )
    return { error: "Open the proposal with a wallet on its network." };
  if (!/^[0-9a-f]{64}$/i.test(pub)) return { error: "Your wallet did not return a DRep public key." };
  const hash = hex.encode(blake2b(hex.decode(pub), { dkLen: 28 }));
  const drep = bech32.encode("drep", bech32.toWords(hex.decode("22" + hash)));
  const payerKey = decodeAddress(input.address)?.paymentHash;
  if (!payerKey) return { error: "Reconnect your payment wallet." };
  try {
    const [a, eligible] = await Promise.all([actionInfo(net, id, true), registeredDrep(net, drep, hash)]);
    if (!a || a.row.state !== "Voting" || a.row.closes <= Date.now())
      return { error: "Voting is no longer open. Refresh to see the outcome." };
    if (!eligible)
      return {
        error:
          "This wallet has no registered DRep on this network. Switch to a registered DRep wallet or delegate your voting power in your wallet.",
      };
    try {
      const [chain, lib, payer] = await Promise.all([getChain(net), offchainServer(), payerFor(net, input)]);
      const part = lib.vote({ voter: { drep }, votes: [{ action: { txHash: a.row.hash, index: a.row.index }, vote: choice }] });
      const built = await chain.builder.build([part], { payer });
      return {
        ballot: {
          tx: built.tx,
          txId: lib.resolveTxHash(built.tx),
          choice,
          drep,
          hash,
          payerKey,
          fee: quantity(built.fee, 6),
          closes: a.row.closes,
        },
      };
    } catch {
      return { error: "Couldn’t prepare the vote. Check the wallet balance for the network fee and try again." };
    }
  } catch {
    return { error: "Couldn’t check DRep registration and proposal status. Try again shortly." };
  }
}

// Attach the CIP-30 witnesses, then let the connected wallet submit the reviewed
// transaction. The server has no signing key or submission permission here.
export async function attachBallot(tx: string, proof: string, hash: string, payerKey: string) {
  if (![tx, proof].every((s) => typeof s === "string" && s.length < 65536 && /^[0-9a-f]+$/i.test(s))) return null;
  try {
    const lib = await offchainServer();
    const signed = await lib.mergeWitness(tx, proof);
    return signed.signed.includes(hash) && signed.signed.includes(payerKey) ? signed.tx : null;
  } catch {
    return null;
  }
}
