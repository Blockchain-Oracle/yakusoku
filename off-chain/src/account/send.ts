// Sending a plan's transactions in order, whatever the provider can report.
// `TxPlan.run` needs a provider that says whether a transaction's scripts
// passed; a local devnet's indexer does not, so this signs every step and sends
// each once the one before it is on chain. Steps already on chain are skipped,
// so a crash halfway resumes by calling it again with the same plan.

import { CachedFetcher, type IFetcher, type ISubmitter, type Signer, type TxPlan } from "@meshsdk/core";

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function onChain(fetcher: IFetcher, txHash: string): Promise<boolean> {
  try {
    return (await fetcher.fetchUTxOs(txHash)).length > 0;
  } catch {
    return false;
  }
}

export async function sendInOrder(
  plan: TxPlan,
  signer: Signer | Signer[],
  chain: IFetcher & ISubmitter,
  options: { timeoutMs?: number; onStep?: (name: string, txHash: string) => void } = {},
): Promise<string[]> {
  await plan.sign({ signers: signer });
  const sent: string[] = [];
  for (const step of plan.steps) {
    if (!(await onChain(chain, step.txHash))) {
      if (!step.signedTx) throw new Error(`Step ${step.name} still needs a signature`);
      await chain.submitTx(step.signedTx);
      // A submit through the provider leaves Mesh's shared read cache as it
      // was; clear it, or the next build may pick the inputs this one spent.
      CachedFetcher.wrap(chain).clearVolatile();
      const deadline = Date.now() + (options.timeoutMs ?? 180_000);
      while (!(await onChain(chain, step.txHash))) {
        if (Date.now() > deadline) throw new Error(`Step ${step.name} (${step.txHash}) did not land in time`);
        await pause(1500);
      }
    }
    options.onStep?.(step.name, step.txHash);
    sent.push(step.txHash);
  }
  return sent;
}
