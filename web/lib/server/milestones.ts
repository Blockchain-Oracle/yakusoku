import "server-only";
import { randomUUID } from "node:crypto";
import type { Grant, MilestoneTerms } from "yakusoku-off-chain";
import { type GrantPlan, type GrantInput, type Delivery, planOf, reviewKeys, cleanText } from "../business";
import { type Network } from "../networks";
import { getChain, buildFrom } from "./chain";
import { draftPaymentItem, listPayments, storeItem, type PaymentRow } from "./payments";
import { freshPayments } from "./project";
import { loadProject } from "./accounts";
import { asItem } from "./changes";
import { offchain } from "./offchain";
import { payerFor, type PayerInput } from "./opening";
import { actor, attachment, hashFile, protect, saveWork, available, findWork, decline, records, businessNotice } from "./work-requests";
import { readTx } from "../tx-read";

export async function fundGrant(
  network: Network,
  project: string,
  input: GrantInput,
  signers: string[],
  payer: PayerInput,
  form: FormData,
) {
  const { user } = await actor(network, project, payer);
  const contract = await attachment(form, true);
  return draftPaymentItem(network, project, user, { signers }, payer, async (loaded, view, from) => {
    const plan = planOf(input, view, from);
    const { takes, credentialOfAddress, assetOfUnit, milestonePayout, scheduleOutputMinimum, paymentEvidencePart } = await offchain();
    if (!takes(loaded, plan.unit)) throw Error("Choose an asset this account can take back.");
    const payee = credentialOfAddress(plan.address);
    if (payee.kind !== "key" || payee.hash !== plan.owner) throw Error("Choose a vendor with a payment key.");
    const terms: MilestoneTerms = {
      payee,
      payeeAddress: plan.address,
      reviewers: plan.reviewers,
      reviewersNeeded: plan.needed,
      arbiter: plan.arbiter,
      deadline: plan.deadline,
      reserve: BigInt(plan.reserve),
      tranches: plan.tranches.map((t) => ({
        amounts: [{ asset: assetOfUnit(plan.unit), total: BigInt(t.amount) }],
        release: t.start !== undefined ? { kind: "vested", start: t.start, end: t.end! } : { kind: "atOnce" },
      })),
    };
    const payout = milestonePayout(loaded, terms);
    const { params } = await (await getChain(network)).builder.chain();
    if (payout.assets.lovelace! < scheduleOutputMinimum(payout, params))
      throw Error("This grant needs more ADA for its contract. Use fewer tranches or reviewers.");
    const check = Object.entries(payout.assets).map(([unit, q]) => ({
      unit,
      address: payout.address,
      payee: plan.address,
      amount: String(q),
      label: "Milestone grant for " + plan.label,
    }));
    const id = randomUUID();
    if (contract) plan.contract = hashFile(contract);
    const document = contract
      ? {
          id,
          owner: plan.owner,
          fingerprint: plan.contract!,
          encrypted: protect(id, contract),
          payload: { reviewers: plan.reviewers, arbiter: plan.arbiter },
        }
      : undefined;
    return {
      check,
      payouts: [payout],
      parts: plan.contract ? [paymentEvidencePart({ kind: "file", sha256: plan.contract })] : [],
      spec: {
        kind: "grant",
        reason: plan.title,
        ask: "a milestone grant for " + plan.label,
        document,
        detail: { ...plan, contractId: document?.id },
      },
    };
  });
}

export function trail(rows: PaymentRow[], grant: string) {
  const origin = rows.find((p) => p.kind === "grant" && p.id === grant && p.state === "confirmed");
  if (!origin) throw Error("This grant is not funded.");
  const plan = origin.detail as GrantPlan;
  const actions = rows.filter((p) => (p.kind === "release" || p.kind === "recovery") && (p.detail as { grant: string }).grant === grant);
  const releases = actions.filter((p) => p.kind === "release" && p.state === "confirmed").sort((a, b) => a.number - b.number);
  const recovery = actions.find((p) => p.kind === "recovery" && p.state === "confirmed");
  const pending = actions.find((p) => ["collecting", "ready", "sending"].includes(p.state));
  const index = releases.length;
  const prev = releases.at(-1) ?? origin;
  return { origin, plan, releases, index, recovery, pending, prev, finished: !!recovery || index === plan.tranches.length };
}
async function live(network: Network, project: string, id: string, payer?: PayerInput) {
  const ctx = await actor(network, project, payer);
  await freshPayments(network, project);
  const info = trail(await listPayments(network, project), id);
  if (info.finished || info.pending) throw Error("Check the latest grant transaction before continuing.");
  const { loaded, view } = await loadProject(ctx.row, { fresh: true });
  const chain = await getChain(network);
  const { loadGrants } = await offchain();
  const outs = readTx(info.prev.tx).outputs.filter((o) => o.address === loaded.scripts.addresses.milestone);
  const grant = (await loadGrants(chain.provider, loaded)).find(
    (g) => g.utxo.input.txHash === info.prev.txHash && g.utxo.input.outputIndex === outs[0]?.index,
  );
  if (!grant || outs.length !== 1 || grant.utxo.output.plutusData !== outs[0].inlineDatum)
    throw Error("The grant output changed. Refresh to check its release history.");
  verifyTerms(grant, info.plan, info.index);
  return { ...info, grant, loaded, view, chain, user: ctx.user, from: await buildFrom(network) };
}
function verifyTerms(g: Grant, p: GrantPlan, index: number) {
  const t = g.terms;
  const matches =
    t.payee.hash === p.owner &&
    t.payeeAddress === p.address &&
    t.deadline === p.deadline &&
    String(t.reserve) === p.reserve &&
    t.arbiter === p.arbiter &&
    t.reviewersNeeded === p.needed &&
    t.reviewers.length === p.reviewers.length &&
    t.reviewers.every((k, i) => k === p.reviewers[i]) &&
    t.tranches.length === p.tranches.length - index &&
    t.tranches.every((leg, i) => {
      const x = p.tranches[i + index],
        a = leg.amounts[0];
      return (
        leg.amounts.length === 1 &&
        String(a.total) === x.amount &&
        (a.asset.policy + a.asset.name || "lovelace") === p.unit &&
        (leg.release.kind === "atOnce" ? x.start === undefined : leg.release.start === x.start && leg.release.end === x.end)
      );
    });
  if (!matches) throw Error("The recorded plan and the funded grant disagree.");
}
export async function deliver(network: Network, project: string, id: string, index: number, form: FormData) {
  const state = await live(network, project, id);
  const { plan, user } = state;
  if (index !== state.index || user.keyHash !== plan.owner || state.from >= plan.deadline)
    throw Error("Only the vendor can submit evidence for the current tranche before its deadline.");
  const subject = id + "/" + index;
  const previous = (await records(network, project, "delivery")).find((r) => r.subject === subject);
  if (previous && previous.phase !== "declined") throw Error("Evidence is already under review.");
  const b = await attachment(form);
  if (!b) throw Error("Attach evidence of the completed work.");
  const note = cleanText(form.get("note"), "a delivery note", 300);
  const record = randomUUID(),
    delivery: Delivery = { grant: id, index, deadline: plan.deadline, note, reviewers: plan.reviewers, arbiter: plan.arbiter };
  await saveWork(
    {
      id: record,
      kind: "delivery",
      network,
      project,
      subject,
      owner: user.keyHash,
      parent: previous?.id ?? null,
      payload: delivery,
      fingerprint: hashFile(b),
    },
    b,
  );
  await businessNotice(
    network,
    project,
    plan.reviewers,
    record,
    "delivery",
    "New evidence · " + plan.title,
    "/" + network + "/" + project + "/pay/milestones?id=" + id,
  );
}
export async function declineDelivery(network: Network, project: string, id: string, record: string, revision: number, reason: string) {
  const { plan, index, user, from } = await live(network, project, id);
  const row = await findWork(network, project, record);
  if (
    row.kind !== "delivery" ||
    row.revision !== revision ||
    row.subject !== id + "/" + index ||
    from >= plan.deadline ||
    !plan.reviewers.includes(user.keyHash) ||
    !(await available(row))
  )
    throw Error("Review the current submission with a named reviewer wallet.");
  await decline(row, user.keyHash, reason);
  if (plan.arbiter)
    await businessNotice(
      network,
      project,
      [plan.arbiter],
      row.id,
      "dispute",
      "Milestone decision · " + plan.title,
      "/" + network + "/" + project + "/pay/milestones?id=" + id,
    );
}
export type ReleaseRequest = { kind: "review" | "rule" | "return"; record?: string; revision?: number; selected: string[]; index: number };
export async function resolveGrant(network: Network, project: string, id: string, choice: ReleaseRequest, payer: PayerInput) {
  const { user, grant, index, plan, loaded, view, from, chain } = await live(network, project, id, payer);
  if (index !== choice.index) throw Error("This tranche has changed.");
  const { buildMilestoneRelease, buildMilestoneReturn } = await offchain();
  const wallet = await payerFor(network, payer);
  const returning = choice.kind === "return",
    ruling = choice.kind === "rule";
  const tranche = plan.tranches[index];
  const input = grant.utxo.input;
  const source = input.txHash + "#" + input.outputIndex;
  let built, request, evidence;
  if (returning) {
    if (from <= plan.deadline) throw Error("The grant cannot return before its deadline.");
    built = await buildMilestoneReturn(chain.builder, loaded, [grant], wallet, from);
  } else {
    const signers = reviewKeys(plan, user.keyHash, choice.selected, ruling);
    const row = await findWork(network, project, choice.record ?? "");
    const override = ruling && row.phase === "declined";
    if (
      row.kind !== "delivery" ||
      row.subject !== id + "/" + index ||
      row.owner !== plan.owner ||
      row.revision !== choice.revision ||
      (!override && !(await available(row)))
    )
      throw Error("Open the current evidence before reviewing this tranche.");
    if (override && (await records(network, project, "delivery")).some((r) => r.parent === row.id))
      throw Error("The vendor submitted a revision. Review the latest file.");
    request = { id: row.id, revision: row.revision, override };
    evidence = row.fingerprint;
    built = await buildMilestoneRelease(chain.builder, loaded, grant, evidence, signers, wallet, from);
  }
  const item = asItem(built, from),
    tx = readTx(item.tx.tx);
  if (tx.validUntil === null || !tx.inputs.some((i) => i.txHash === input.txHash && i.index === input.outputIndex))
    throw Error("Cannot verify the grant input or expiry.");
  item.until = chain.builder.timeAt(tx.validUntil);
  if (!returning && item.until > plan.deadline) throw Error("A release cannot land after the grant deadline.");
  const who = [...view.members, ...view.payees, ...view.overseers].find((m) => m.key === user.keyHash)?.label ?? "Returning wallet";
  const label = returning ? "Return unreleased grant" : (ruling ? "Arbiter ruling" : "Approve tranche") + " " + (index + 1);
  return storeItem(
    network,
    project,
    user,
    {
      kind: returning ? "recovery" : "release",
      request,
      reason: returning ? label : label + " · " + plan.label,
      ask: label + " · " + plan.title,
      detail: {
        grant: id,
        index,
        source,
        evidence,
        ruling,
        feeBy: who,
        amount: tranche.amount,
        unit: plan.unit,
        label: plan.label,
        vested: tranche.start !== undefined,
      },
      reads: returning || index === plan.tranches.length - 1 ? ["wallet", "control", "terms"] : ["control", "terms"],
      extra: [{ ref: source, address: grant.utxo.output.address }],
      payouts: [],
    },
    item,
    loaded,
    view,
  );
}
