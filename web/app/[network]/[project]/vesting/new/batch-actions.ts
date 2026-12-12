"use server";

import { decodeAddress } from "@/lib/address";
import { draftVesting, type VestingInput } from "@/lib/server/vesting";
import type { PayerInput } from "@/lib/server/opening";
import { shortfallWords } from "@/lib/server/refusal-words";
import { getDb } from "@/lib/db";
import type { Network } from "@/lib/networks";
import { scheduleProgress, validScheduleBatch, type ScheduleBatch, type ScheduleDraft } from "@/lib/schedule-batch";
import { loadProject } from "@/lib/server/accounts";
import { listPayments, paymentView } from "@/lib/server/payments";
import { freshPayments, projectContext } from "@/lib/server/project";
import { tokenOf } from "@/lib/format";

async function read(network: Network, project: string, batch: ScheduleBatch, signer: string) {
  const ctx = await projectContext(network, project);
  if (
    ctx.kind !== "open" ||
    ctx.role !== "signer" ||
    ctx.viewer?.keyHash !== signer ||
    ctx.view.mode === "community" ||
    !validScheduleBatch(batch)
  )
    return null;
  await freshPayments(network, project);
  const { view } = await loadProject(ctx.row, { fresh: true });
  const items = await listPayments(network, project);
  const drafts: ScheduleDraft[] = [];
  let pending: string | null = null;
  for (const p of items) {
    if (["collecting", "ready", "sending"].includes(p.state)) {
      const spends = JSON.parse(p.spends);
      if (p.state === "sending" || (spends.wallet === view.walletRef && (!spends.reads || spends.reads.includes("wallet")))) pending = p.id;
    }
    if (p.kind !== "vesting" || p.drafterKey !== signer) continue;
    const detail = p.detail as VestingInput;
    if (detail.scheduleBatch?.id !== batch.id) continue;
    const terms = batch.terms;
    if (
      detail.scheduleBatch.count !== batch.rows.length ||
      detail.start !== terms.start ||
      detail.end !== terms.end ||
      detail.cliff !== terms.cliff ||
      detail.cliffBps !== terms.cliffBps ||
      detail.stoppable !== terms.stoppable ||
      detail.recovery !== terms.recovery ||
      detail.reason !== terms.reason
    )
      return null;
    if (p.state === "confirmed" && JSON.parse(p.spends).wallet === view.walletRef) return null;
    drafts.push({
      id: p.id,
      run: batch.id,
      index: detail.scheduleBatch.index,
      state: p.state,
      address: detail.recipient,
      amount: detail.amount,
      unit: detail.unit,
    });
  }
  const progress = scheduleProgress(batch, drafts);
  if (!progress) return null;
  return { view, drafts, pending, progress };
}

export async function checkScheduleBatch(network: Network, project: string, batch: ScheduleBatch, signer: string) {
  const checked = await read(network, project, batch, signer);
  if (!checked) return null;
  const { drafts, pending } = checked;
  return { drafts, pending };
}

// Postgres coordinates workers. A local PGlite process also needs a guard
// across simultaneous reviews in different browser tabs.
const building = ((globalThis as { __ykScheduleBuild?: Set<string> }).__ykScheduleBuild ??= new Set());
export async function draftScheduleRow(
  network: Network,
  project: string,
  batch: ScheduleBatch,
  signer: string,
  index: number,
  walletRef: string | null,
  payer: PayerInput,
) {
  const key = "schedule-batch:" + network + ":" + project;
  const fail = (error: string) => ({ ok: false as const, error });
  if (building.has(key)) return fail("A review is being prepared. Check progress before starting another.");
  building.add(key);
  try {
    const db = await getDb();
    return await db.withLock(key, async () => {
      const checked = await read(network, project, batch, signer);
      if (!checked) return fail("Sign in with the original signer and check the saved list.");
      const { view, progress, pending } = checked;
      if (pending || progress.blocked || progress.index !== index || index < 0)
        return fail("Check the existing review before drafting another schedule.");
      if (!walletRef || view.walletRef !== walletRef || view.paused || view.closed)
        return fail("The account changed. Refresh before continuing.");
      const { terms, rows } = batch;
      const row = rows[index];
      const payee = view.payees.find((p) => p.address === row.address);
      if (!payee || terms.end <= Date.now()) return fail("Check the approved recipient and release dates.");
      const token = tokenOf(
        terms.unit,
        view.tokens.find((t) => t.unit === terms.unit),
      );
      if (token.decimals !== batch.decimals || !view.balances.some((b) => b.unit === terms.unit))
        return fail("The asset changed. Check the account balance.");
      const input = {
        unit: terms.unit,
        amount: row.amount,
        recipient: payee.address,
        label: payee.label,
        reason: terms.reason,
        start: terms.start,
        end: terms.end,
        cliff: terms.cliff,
        cliffBps: terms.cliffBps,
        stoppable: terms.stoppable,
        recovery: terms.recovery,
        signers: terms.signers,
        scheduleBatch: { id: batch.id, index, count: rows.length },
      };
      // The project context above checks this session and its signer role. The
      // wallet providing collateral must control the same payment credential.
      let address: string;
      if (payer.kind === "browser") address = payer.address;
      else {
        const { devnetWallet, isDevnetWallet } = await import("@/lib/server/devnet-wallets");
        if (network !== "devnet" || payer.kind !== "devnet" || !isDevnetWallet(payer.name))
          return fail("Use a wallet on this account’s network.");
        address = await (await devnetWallet(payer.name)).getChangeAddress();
      }
      const key = decodeAddress(address);
      if (!key?.keyPayment || key.paymentHash !== signer || !terms.signers.includes(signer))
        return fail("Connect the signer who prepared the list.");
      const result = await draftVesting(network, project, { keyHash: signer, address }, input, payer);
      if (!result.ok) return { ok: false as const, error: result.refusal.message, refusal: result.refusal };
      return { ok: true as const, value: paymentView(result.payment) };
    });
  } catch (error) {
    return fail(shortfallWords(error) ?? "Couldn’t prepare the review. Refresh to check the saved draft and the current account rules.");
  } finally {
    building.delete(key);
  }
}
