import "server-only";
import type { Network } from "../networks";
import { loadProject, projectRow, type ProjectRow } from "./accounts";
import { getChain } from "./chain";
import { offchain } from "./offchain";
import { payerFor, type PayerInput } from "./opening";

async function read(row: ProjectRow, fresh = false) {
  const c = await getChain(row.network as Network);
  const [{ loaded }, lib] = await Promise.all([loadProject(row, { fresh }), offchain()]);
  const source = lib.stakeAddress(loaded);
  // A missing provider response must never be rendered as a zero balance.
  const data = (await c.provider.get("accounts/" + source)) as {
    withdrawable_amount?: string;
    active?: boolean;
    drep_id?: string | null;
    pool_id?: string | null;
  };
  if (!data || !/^\d+$/.test(data.withdrawable_amount ?? "")) throw Error("The reward balance is unavailable.");
  return { c, loaded, lib, source, amount: data.withdrawable_amount!, delegation: data.drep_id, pool: data.pool_id };
}
export async function incoming(row: ProjectRow) {
  const { amount, source, delegation, pool } = await read(row);
  return { amount, source, delegation, pool };
}
export async function buildIncoming(network: Network, slug: string, input: PayerInput, expected: string) {
  const row = await projectRow(network, slug);
  if (!row || row.state !== "open") throw Error("This account is unavailable.");
  const { c, loaded, lib, source, amount } = await read(row, true);
  if (expected !== amount || BigInt(amount) === 0n) throw Error("The balance changed. Refresh the account before continuing.");
  const built = await lib.buildRewardDeposit(c.builder, loaded, BigInt(amount), await payerFor(network, input));
  return { tx: built.tx, txHash: built.txHash, fee: built.fee, incoming: { amount, source, name: row.name } };
}
