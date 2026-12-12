// Money in (ACC-05, ACC-06): anyone adds money from the deposit link, with their own wallet. The
// deposit runs the account's deposit rules, so the wallet output that `loadAccount` reads grows;
// sending ada straight to the address would not (Codex pre-mortem), so the link never shows the
// bare address as the way in. The depositor's collateral is put up apart from what pays.

import "server-only";
import { offchainServer, offchain } from "./offchain";
import { money } from "../format";
import type { Network } from "../networks";
import { invalidate, loadProject, projectRow } from "./accounts";
import { getChain } from "./chain";
import { payerFor, type PayerInput } from "./opening";
import { publishApp } from "./app-events";
import { refusalWords, shortfallWords } from "./refusal-words";

export type DepositBuilt = { ok: true; tx: string; txHash: string; fee: string } | { ok: false; refusal: { label: string; message: string; fix: string | null } };

export async function buildDepositTx(network: Network, slug: string, value: { unit: string; amount: string }[], payerInput: PayerInput): Promise<DepositBuilt> {
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw new Error("No open account here.");
  const { loaded } = await loadProject(row, { fresh: true });
  const { buildDeposit, takes, pickCollateral, Refused } = await offchain();
  const deposit: Record<string, bigint> = {};
  for (const v of value) {
    const q = BigInt(v.amount);
    if (q <= 0n) continue;
    deposit[v.unit] = (deposit[v.unit] ?? 0n) + q;
  }
  if (Object.keys(deposit).length === 0) return { ok: false, refusal: { label: "nothing to deposit", message: "Enter an amount.", fix: null } };
  for (const unit of Object.keys(deposit))
    if (!takes(loaded, unit))
      return { ok: false, refusal: { label: "asset not allowed", message: `This account doesn't take ${money(unit, 0).unit}.`, fix: "It takes ada and the tokens its signers listed. Ask them to add it with a terms change." } };
  const chain = await getChain(network);
  const payer = await payerFor(network, payerInput);
  try {
    let collateral;
    try {
      collateral = await pickCollateral(payer as never);
    } catch {
      collateral = undefined;
    }
    let built;
    try {
      built = await buildDeposit(chain.builder, loaded, deposit, payer, { collateral });
    } catch (e) {
      // A wallet whose only big output is the collateral: let the builder choose.
      if (!collateral) throw e;
      built = await buildDeposit(chain.builder, loaded, deposit, payer);
    }
    return { ok: true, tx: built.tx, txHash: built.txHash, fee: String(built.fee) };
  } catch (e) {
    if (e instanceof Refused) return { ok: false, refusal: { label: e.label, message: e.message, fix: null } };
    const m = e instanceof Error ? e.message : String(e);
    const short = shortfallWords(e);
    if (short || /INSUFFICIENT|not enough|insufficient|are missing/i.test(m))
      return {
        ok: false,
        refusal: {
          label: "wallet too low",
          message: short ?? "Your wallet holds too little for this deposit and its fee.",
          // The sentence with the figure already says what to do; the fix adds only where test ada comes from.
          fix: network === "preprod" ? "Test ada comes from the faucet." : short ? null : "Deposit less, or add ada to the wallet first.",
        },
      };
    throw e;
  }
}

export async function submitDeposit(network: Network, slug: string, tx: string, witnesses: string): Promise<{ txHash: string }> {
  const chain = await getChain(network);
  const { mergeWitness, submitTx } = await offchainServer();
  const merged = await mergeWitness(tx, witnesses);
  const txHash = await submitTx(chain, merged.tx).catch((e: unknown) => {
    const m = e instanceof Error ? e.message : String(e);
    console.error("[submit] deposit", m);
    throw new Error(refusalWords(m));
  });
  invalidate(network, slug);
  await publishApp({ kind: "project", network, project: slug });
  return { txHash };
}
