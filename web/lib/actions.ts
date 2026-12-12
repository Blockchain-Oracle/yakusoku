"use server";

// Every change the browser asks for. Each returns a result instead of throwing: Next hides a thrown
// error's words in production, and a refusal's words are the point (PAY-04). Reads that need no
// change are server components; these are the writes, the checks and the wallet round trips.

import { decodeAddress } from "./address";
import type { Draft } from "./draft";
import { isNetwork, type Network } from "./networks";
import { viewer } from "./server/auth";
import { availability } from "./server/chain";
import { shortfallWords } from "./server/refusal-words";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string; refusal?: { label: string; message: string; fix: string | null } };

async function run<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/at least 5 ada.*collateral/i.test(message)) return {ok:false, error:"Your wallet needs at least 5 ADA in a separate output with no tokens. Use the collateral option in your wallet or send 5 ADA to your own address. Wait for confirmation, then try again."};
    const short = shortfallWords(e);
    if (short) {
      console.error("[action] short:", message);
      return { ok: false, error: short };
    }
    // A refusal is the account's own answer; anything else gets its stack (and Mesh's details) in the log.
    const refused = !!e && typeof e === "object" && "label" in e;
    if (refused) console.error("[action]", message);
    else console.error("[action]", e instanceof Error ? e.stack : message, (e as { details?: unknown })?.details ?? "");
    if (/script evaluation failed|error evaluated.*script:|spent budget:/i.test(message))
      return {ok:false,error:"The contract rejected this transaction during review. Nothing was submitted. Refresh the account and check the current rules before trying again."};
    return { ok: false, error: message.slice(0, 600) };
  }
}

function net(n: string): Network {
  if (!isNetwork(n) || !availability(n).open) throw new Error(`${n} isn't open on this server.`);
  return n;
}

async function signedIn() {
  const v = await viewer();
  if (!v) throw new Error("Sign in with your wallet first.");
  return v;
}

type PayerInput = { kind: "browser"; address: string; utxos: string[]; collateral?: string[] } | { kind: "devnet"; name: string };

// ---- devnet test wallets ------------------------------------------------------------------------

export async function devnetWalletsAction(only?:string) {
  return run(async () => {
    net("devnet");
    const { devnetWallets } = await import("./server/devnet-wallets");
    return devnetWallets(only);
  });
}

/** Test ada from the devnet's faucet into an address on it (the low-balance fix on the devnet). */
export async function devnetTopUpAction(address: string) {
  return run(async () => {
    net("devnet");
    const a = decodeAddress(address);
    if (!a || a.networkId !== 0) throw new Error("That isn't a devnet address.");
    const { devnetTopUp } = await import("./server/devnet-wallets");
    await devnetTopUp(address);
    return true;
  });
}

/** What a paying wallet holds in ada, from the coins it offers (all of them, across its addresses). */
export async function payerLovelaceAction(network: string, payer: PayerInput) {
  return run(async () => {
    const { payerFor } = await import("./server/opening");
    const w = await payerFor(net(network), payer);
    const utxos = await w.getUtxos();
    let lovelace = 0n;
    // Mesh 2 hands coins in either shape: its own Utxo (value by unit) or the older UTxO (amount list).
    for (const u of utxos) {
      if (typeof u === "string") continue;
      if ("output" in u) lovelace += BigInt(u.output.amount.find((x) => x.unit === "lovelace")?.quantity ?? "0");
      else lovelace += BigInt((u.value as Record<string, bigint | number | string>).lovelace ?? 0);
    }
    return lovelace.toString();
  });
}

export async function devnetSignTxAction(name: string, tx: string) {
  return run(async () => {
    net("devnet");
    const { devnetSignTx, isDevnetWallet } = await import("./server/devnet-wallets");
    if (!isDevnetWallet(name)) throw new Error("No such test wallet.");
    return devnetSignTx(name, tx);
  });
}

export async function devnetSignDataAction(name: string, payloadHex: string) {
  return run(async () => {
    net("devnet");
    const { devnetSignData, isDevnetWallet } = await import("./server/devnet-wallets");
    if (!isDevnetWallet(name)) throw new Error("No such test wallet.");
    return devnetSignData(name, payloadHex);
  });
}

// ---- opening ------------------------------------------------------------------------------------

/** Whether a draft's link is still free, checked as it's typed (the build checks again). */
export async function linkFreeAction(network: string, slug: string, draftId: string | null) {
  return run(async () => {
    await signedIn();
    const { getOpening, linkFree } = await import("./server/opening");
    const own = draftId ? ((await getOpening(draftId))?.slug ?? null) : null;
    return linkFree(net(network), slug, own);
  });
}

export async function saveDraftAction(network: string, id: string | null, draft: Draft) {
  return run(async () => {
    const v = await signedIn();
    const { saveDraft } = await import("./server/opening");
    return saveDraft(v, net(network), id, draft);
  });
}

async function openingView(id: string) {
  const { getOpening, refreshOpening, openingCost } = await import("./server/opening");
  const v = await signedIn();
  if ((await getOpening(id))?.userId !== v.userId) throw new Error("This opening belongs to another wallet.");
  const row = await refreshOpening(id);
  if (!row) throw new Error("No such opening.");
  const steps = ((row.steps as import("./server/opening").OpeningStep[] | null) ?? []).map((s) => ({ ...s }));
  return {
    id: row.id,
    network: row.network,
    state: row.state,
    slug: row.slug,
    draft: row.draft as Draft,
    leadAddress: row.leadAddress,
    practiceKeys: row.network === "preprod" && row.state === "done"
      ? [...await (await import("./server/practice")).practiceKeys((row.draft as Draft).signers.map(s => decodeAddress(s.address)?.paymentHash ?? ""))]
      : [],
    steps,
    validUntil: row.validUntil,
    error: row.error,
    cost: steps.length ? openingCost(steps, row.draft as Draft, row.leadAddress) : null,
  };
}
export type OpeningView = Awaited<ReturnType<typeof openingView>>;

export async function openingAction(id: string) {
  return run(() => openingView(id));
}

export async function buildOpeningAction(id: string, payer: PayerInput) {
  return run(async () => {
    const v = await signedIn();
    const { buildOpening } = await import("./server/opening");
    await buildOpening(v, id, payer);
    return openingView(id);
  });
}

export async function restartOpeningAction(id: string) {
  return run(async () => {
    const v = await signedIn();
    const { restartOpening } = await import("./server/opening");
    await restartOpening(v, id);
    return openingView(id);
  });
}

export async function signOpeningStepAction(id: string, name: string, witnesses: string) {
  return run(async () => {
    const v = await signedIn();
    const { signOpeningStep, getOpening } = await import("./server/opening");
    if ((await getOpening(id))?.userId !== v.userId) throw new Error("Connect the wallet that opened this account.");
    await signOpeningStep(id, name, witnesses);
    return openingView(id);
  });
}

export async function deleteDraftAction(id:string) {
  return run(async()=>{
    const v=await signedIn();
    const {getDb}=await import("./db");
    const {openings}=await import("./db/schema");
    const {and,eq,isNull}=await import("drizzle-orm");
    const {db}=await getDb();
    const removed=await db.delete(openings).where(and(eq(openings.id,id),eq(openings.userId,v.userId),
      eq(openings.network,v.network),eq(openings.state,"draft"),isNull(openings.steps),isNull(openings.ref),isNull(openings.slug))).returning({id:openings.id});
    if(!removed.length)throw Error("Only an undeployed draft can be deleted. Refresh your accounts.");
    return true;
  })
}

export async function abandonOpeningAction(id: string) {
  return run(async () => {
    const v = await signedIn();
    const { abandonOpening } = await import("./server/opening");
    await abandonOpening(v, id);
    return true;
  });
}

// ---- payments -----------------------------------------------------------------------------------

export async function checkPaymentAction(network: string, slug: string, payouts: { address: string; unit: string; amount: string }[], signers: string[], verb?: "Pay" | "Use") {
  return run(async () => {
    const { projectRow } = await import("./server/accounts");
    const row = await projectRow(net(network), slug);
    if (!row) throw new Error("No such account.");
    const { checkPayment } = await import("./server/payments");
    return checkPayment(row, payouts, signers, verb);
  });
}

export async function draftPaymentAction(
  network: string,
  slug: string,
  input: import("./server/payments").DraftInput,
  payer: PayerInput,
  contract?: FormData,
) {
  const r = await run(async () => {
    const v = await signedIn();
    const n = net(network);
    let address = v.address;
    if (payer.kind === "browser") address = payer.address;
    else {
      const { devnetWallets } = await import("./server/devnet-wallets");
      address = (await devnetWallets()).find((w) => w.name === payer.name)?.address ?? "";
    }
    if (decodeAddress(address)?.paymentHash !== v.keyHash) throw new Error("The connected wallet isn't the one you signed in with. Sign in again.");
    const { draftPayment, paymentView } = await import("./server/payments");
    const res = await draftPayment(n, slug, { keyHash: v.keyHash, address }, input, payer, undefined, undefined, contract);
    return res.ok ? { ok: true as const, payment: paymentView(res.payment) } : res;
  });
  if (r.ok && !r.value.ok) return { ok: false as const, error: r.value.refusal.message, refusal: r.value.refusal };
  return r.ok ? { ok: true as const, value: (r.value as { payment: import("./server/payments").PaymentView }).payment } : r;
}

export async function paymentAction(network: string, id: string) {
  return run(async () => {
    const { refreshPayment, paymentView } = await import("./server/payments");
    const p = await refreshPayment(net(network), id);
    if (!p) throw new Error("No such payment.");
    return paymentView(p);
  });
}

export async function practiceSignerAction(){
  return run(async()=>{
    const me=await signedIn()
    if(me.network!=="preprod")throw Error("Practice signing is available only on Preprod.")
    net("preprod")
    return (await import("./server/practice")).practiceFor(me.keyHash)
  })
}

export async function signPaymentAction(network: string, id: string, witnesses: string) {
  return run(async () => {
    const { signPayment, paymentView } = await import("./server/payments");
    let row=await signPayment(net(network),id,witnesses);
    if(network==="preprod"&&row.state==="collecting"){
      const v=await viewer()
      if(v?.network===network)row=await (await import("./server/practice")).withPractice(row,v.keyHash)
    }
    return paymentView(row);
  });
}

export async function sendPaymentAction(network: string, id: string) {
  return run(async () => {
    const { sendPayment, paymentView } = await import("./server/payments");
    return paymentView(await sendPayment(net(network), id));
  });
}

export async function discardPaymentAction(network: string, id: string, reason?: string) {
  return run(async () => {
    const v = await signedIn();
    const { discardPayment, paymentView } = await import("./server/payments");
    if (v.network!==network)throw Error("Sign in on the payment network.");
    return paymentView(await discardPayment(net(network), id, v.keyHash, reason));
  });
}

// ---- deposits -----------------------------------------------------------------------------------

export async function buildDepositAction(network: string, slug: string, value: { unit: string; amount: string }[], payer: PayerInput) {
  const r = await run(async () => {
    const { buildDepositTx } = await import("./server/deposit");
    return buildDepositTx(net(network), slug, value, payer);
  });
  if (r.ok && !r.value.ok) return { ok: false as const, error: r.value.refusal.message, refusal: r.value.refusal };
  return r.ok ? { ok: true as const, value: r.value as { tx: string; txHash: string; fee: string } } : r;
}

export async function submitDepositAction(network: string, slug: string, tx: string, witnesses: string) {
  return run(async () => {
    const { submitDeposit } = await import("./server/deposit");
    return submitDeposit(net(network), slug, tx, witnesses);
  });
}

// ---- the bell and the profile --------------------------------------------------------------------

// ---- preprod test funds (NET-04) ------------------------------------------------------------------

export async function dripStateAction(network: string) {
  return run(async () => {
    const v = await signedIn();
    const { dripState } = await import("./server/drip");
    return dripState(net(network), v.keyHash);
  });
}

export async function dripAction(network: string) {
  return run(async () => {
    const v = await signedIn();
    const { sendDrip } = await import("./server/drip");
    return sendDrip(net(network), { keyHash: v.keyHash, address: v.address });
  });
}

export async function bellAction() {
  return run(async () => {
    const v = await viewer();
    if (!v) return [];
    const { bell } = await import("./server/notifications");
    return bell(net(v.network), v.keyHash);
  });
}

export async function markReadAction(id?: number) {
  return run(async () => {
    const v = await signedIn();
    const { markRead } = await import("./server/notifications");
    await markRead(net(v.network), v.keyHash, id);
    return true;
  });
}

export async function saveProfileAction(input: { name: string; notifyEmail: string }) {
  return run(async () => {
    const v = await signedIn();
    const { clean } = await import("./format");
    const { placeholderName } = await import("./server/auth");
    const { EMAIL, EMAIL_HINT } = await import("./profile");
    // A cleared name goes back to the wallet's short address: the one shown before a name was chosen.
    const name = clean(input.name, 40) || placeholderName(v.address);
    const email = input.notifyEmail.trim();
    if (email && !EMAIL.test(email)) throw new Error(EMAIL_HINT);
    const { getDb } = await import("./db");
    const { user, profiles } = await import("./db/schema");
    const { eq } = await import("drizzle-orm");
    const { db } = await getDb();
    await db.update(user).set({ name, updatedAt: new Date() }).where(eq(user.id, v.userId));
    await db.update(profiles).set({ notifyEmail: email || null, updatedAt: new Date() }).where(eq(profiles.userId, v.userId));
    return true;
  });
}

// ---- the chain ------------------------------------------------------------------------------------

/** Whether a transaction is on chain yet (a deposit, a sent payment): one request. */
export async function txOnChainAction(network: string, txHash: string) {
  return run(async () => {
    if (!/^[0-9a-f]{64}$/.test(txHash)) throw new Error("Not a transaction id.");
    const { reconcile }=await import("./server/operations");
    return reconcile(net(network),txHash);
  });
}

// ---- people -------------------------------------------------------------------------------------

export async function createInviteAction(network: string, slug: string, keyHash: string, email: string) {
  return run(async () => {
    const v = await signedIn();
    const e = email.trim();
    if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) throw new Error("That email doesn't look right.");
    const { createInvite } = await import("./server/people");
    const i = await createInvite(net(network), slug, v.keyHash, keyHash, e || null);
    return { id: i.id, email: i.email };
  });
}

export async function cancelInviteAction(network: string, id: string) {
  return run(async () => {
    const v = await signedIn();
    const { cancelInvite } = await import("./server/people");
    await cancelInvite(net(network), id, v.keyHash);
    return true;
  });
}

export async function acceptInviteAction(network: string, id: string) {
  return run(async () => {
    const v = await signedIn();
    const { acceptInvite } = await import("./server/people");
    const i = await acceptInvite(net(network), id, v.keyHash);
    return { project: i.project };
  });
}

// ---- S03: one-wallet chain actions, vesting, cards, govern -----------------------------------------

/** The signed-in person, checked to be the wallet that pays: drafting names them as the drafter. */
async function drafterOf(payer: PayerInput) {
  const v = await signedIn();
  let address = v.address;
  if (payer.kind === "browser") address = payer.address;
  else {
    const { devnetWallets } = await import("./server/devnet-wallets");
    address = (await devnetWallets()).find((w) => w.name === payer.name)?.address ?? "";
  }
  if (decodeAddress(address)?.paymentHash !== v.keyHash) throw new Error("The connected wallet isn't the one you signed in with. Sign in again.");
  return { keyHash: v.keyHash, address };
}

type Refused = { ok: false; refusal: { label: string; message: string; fix: string | null } };
type ItemResult = { ok: true; payment: import("./server/payments").PaymentRow } | Refused;

/** An item drafted on the server, as the browser sees it: its view, or the refusal in words. */
async function item(fn: () => Promise<ItemResult | import("./server/payments").PaymentRow>) {
  const r = await run(async () => {
    const { paymentView } = await import("./server/payments");
    const res = await fn();
    if ("ok" in res) return res.ok ? { ok: true as const, payment: paymentView(res.payment) } : res;
    return { ok: true as const, payment: paymentView(res) };
  });
  if (r.ok && !r.value.ok) return { ok: false as const, error: r.value.refusal.message, refusal: r.value.refusal };
  return r.ok ? { ok: true as const, value: (r.value as { payment: import("./server/payments").PaymentView }).payment } : r;
}

export async function buildActionAction(network: string, slug: string, action: import("./server/chain-actions").ChainAction, payer: PayerInput) {
  const r = await run(async () => {
    const v = await viewer();
    const { buildChainAction } = await import("./server/chain-actions");
    return buildChainAction(net(network), slug, action, payer, v?.network===network ? { keyHash: v.keyHash, address: v.address } : null);
  });
  if (r.ok && !r.value.ok) return { ok: false as const, error: r.value.refusal.message, refusal: r.value.refusal };
  return r.ok ? { ok: true as const, value: (r.value as { built: import("./server/chain-actions").Built }).built } : r;
}

export async function submitActionAction(network: string, slug: string, tx: string, witnesses: string) {
  return run(async () => {
    const { submitChainAction } = await import("./server/chain-actions");
    return submitChainAction(net(network), slug, tx, witnesses);
  });
}

export async function draftVestingAction(network: string, slug: string, input: import("./server/vesting").VestingInput, payer: PayerInput, contract?: FormData) {
  return item(async () => {
    // Batch rows can only be attached after the list's ordered progress check.
    if (Object.hasOwn(input, "scheduleBatch")) throw new Error("Resume the schedule list to review a batch agreement.");
    const { draftVesting } = await import("./server/vesting");
    return draftVesting(net(network), slug, await drafterOf(payer), input, payer, contract);
  });
}

export async function draftStopAction(network: string, slug: string, id: string | import("./stream-stop").StopSelection[], signers: string[], payer: PayerInput) {
  return item(async () => {
    const { draftStop } = await import("./server/vesting");
    return draftStop(net(network), slug, await drafterOf(payer), id, signers, payer);
  });
}

export async function proposeRecipientsAction(network:string,slug:string,rows:import("./draft").DraftPayee[],signers:string[],payer:PayerInput){
  return item(async()=>{
    const {draftChange}=await import("./server/changes");
    if ((await signedIn()).network !== network) throw new Error("Sign in on the account’s network first.");
    return draftChange(net(network),slug,await drafterOf(payer),{
      purpose:{kind:"recipients"},what:"Approve recipients",settings:{},recipients:rows
    },signers,payer);
  });
}

export async function controlPayments(network:string,slug:string,which:"pause"|"resume",picked:string[],payer:PayerInput) {
  return item(async()=>{
    const {draftControl}=await import("./server/changes");
    return draftControl(net(network),slug,await drafterOf(payer),which,picked,payer);
  });
}

export async function draftApplyAction(network: string, slug: string, overseers: string[], payer: PayerInput) {
  return item(async () => {
    const { draftApply } = await import("./server/changes");
    return draftApply(net(network), slug, await drafterOf(payer), overseers, payer);
  });
}

export async function planCardAction(network: string, slug: string, input: import("./server/cards").CardInput, payer: PayerInput) {
  return run(async () => {
    const { planCardIssue } = await import("./server/cards");
    const c = await planCardIssue(net(network), slug, await drafterOf(payer), input, payer);
    return { id: c.id };
  });
}

export async function proposeCardPayeeAction(network: string, slug: string, id: string, signers: string[], payer: PayerInput) {
  return item(async () => {
    const { proposeCardPayee } = await import("./server/cards");
    return proposeCardPayee(net(network), slug, await drafterOf(payer), id, signers, payer);
  });
}

export async function fundCardAction(network: string, slug: string, id: string, lovelace: string, signers: string[], payer: PayerInput) {
  return item(async () => {
    const { draftCardFund } = await import("./server/cards");
    return draftCardFund(net(network), slug, await drafterOf(payer), id, lovelace, signers, payer);
  });
}

export async function askTopUpAction(network: string, slug: string, id: string, note: string) {
  return run(async () => {
    const v = await signedIn();
    const { askTopUp } = await import("./server/cards");
    await askTopUp(net(network), slug, { keyHash: v.keyHash }, id, note);
    return true;
  });
}

export async function saveTokenAction(network: string, slug: string, input: import("./server/govern").TokenInput) {
  return run(async () => {
    const v = await signedIn();
    if(v.network!==network)throw new Error("Sign in on the network where this project lives.");
    const { saveToken } = await import("./server/govern");
    await saveToken(net(network), slug, { keyHash: v.keyHash }, input);
    return true;
  });
}

export async function governItemAction(network: string, slug: string, which: "token-change" | "mint" | "handout" | "switch", signers: string[], payer: PayerInput) {
  return item(async () => {
    const g = await import("./server/govern");
    const n = net(network);
    const d = await drafterOf(payer);
    if (which === "token-change") return g.proposeTokenChange(n, slug, d, signers, payer);
    if (which === "mint") return g.draftMint(n, slug, d, signers, payer);
    if (which === "handout") return g.draftHandout(n, slug, d, signers, payer);
    return g.proposeSwitch(n, slug, d, signers, payer);
  });
}

export async function draftExecuteAction(network: string, slug: string, id: string, signers: string[], payer: PayerInput) {
  return item(async () => {
    const { draftExecute } = await import("./server/govern");
    return draftExecute(net(network), slug, await drafterOf(payer), id, signers, payer);
  });
}

export async function draftCampaignAction(network:string,slug:string,input:import("./server/campaigns").CampaignInput,payer:PayerInput) {
  return item(async()=>{
    const {draftCampaign}=await import("./server/campaigns");
    if((await signedIn()).network!==network)throw new Error("Sign in on this account’s network.");
    return draftCampaign(net(network),slug,await drafterOf(payer),input,payer);
  });
}

export async function draftMembershipAction(network:string,slug:string,input:import("./server/memberships").MemberDraft,payer:PayerInput) {
  return item(async()=>{
    const {draftMembership}=await import("./server/memberships");
    if((await signedIn()).network!==network)throw new Error("Sign in on this account’s network.");
    return draftMembership(net(network),slug,await drafterOf(payer),input,payer);
  });
}

export async function payInvoiceAction(network:string,slug:string,id:string,revision:number,payer:PayerInput,signers:string[]){
  return item(async()=> (await import("./server/work-requests")).invoicePayment(net(network),slug,id,revision,payer,signers));
}
export async function fundGrantAction(network:string,slug:string,input:import("./business").GrantInput,signers:string[],payer:PayerInput,form:FormData){
 return item(async()=> (await import("./server/milestones")).fundGrant(net(network),slug,input,signers,payer,form));
}
export async function releaseGrantAction(network:string,slug:string,id:string,choice:import("./server/milestones").ReleaseRequest,payer:PayerInput){
 return item(async()=> (await import("./server/milestones")).resolveGrant(net(network),slug,id,choice,payer));
}

export async function schedulePlanAction(network:string,project:string,id:string,recipient:string,cadence:string,revision:string|null){
  return run(async()=>{
    const me=await signedIn();
    if(me.network!==network)throw Error("Sign in on this schedule’s network.");
    const {changePlan}=await import("./server/schedule-plans");
    return changePlan(net(network),project,id,me.keyHash,recipient,cadence,revision);
  });
}

export async function proposeSignersAction(network:string,slug:string,keep:string[],add:{address:string;label:string}[],threshold:number,approvals:string[],payer:PayerInput){
  return item(async()=>{
    const n=net(network)
    const v=await signedIn()
    if(v.network!==network)throw Error("Sign in on the project network.")
    const {loadProject,projectRow}=await import("./server/accounts")
    const {addressProblem}=await import("./address")
    const {draftChange}=await import("./server/changes")
    const row=await projectRow(n,slug)
    if(!row)throw Error("Project not found.")
    const {view}=await loadProject(row,{fresh:true})
    if(!view.members.some(m=>m.key===v.keyHash))throw Error("A current signer must propose the change.")
    const addresses:Record<string,string>={},people:Record<string,{label:string;role:string}>={}
    const members=[...keep]
    const previous=view.members.map(m=>m.key)
    if(!keep.every(k=>previous.includes(k)))throw Error("Refresh the current list of signers.")
    for(const person of add){
      const address=person.address.trim(),label=person.label.trim()
      if(!label||label.length>52||/[\u0000-\u001f]/.test(label))throw Error("Enter a short name for the new signer.")
      const issue=addressProblem(address,n,{key:true})
      if(issue)throw Error(issue)
      const key=decodeAddress(address)!.paymentHash
      if(previous.includes(key))throw Error("That wallet is already a signer.")
      members.push(key);addresses[key]=address;people[key]={label,role:"signer"}
    }
    const next=members.map(k=>people[k]?.label??view.members.find(m=>m.key===k)!.label)
    const removed=view.members.filter(m=>!members.includes(m.key)).map(m=>m.label)
    const what="Require "+threshold+" of "+members.length+" signatures from "+next.join(", ")+(removed.length?". Remove "+removed.join(", "):"")
    return draftChange(n,slug,await drafterOf(payer),{settings:{},purpose:{kind:"signers"},what,people,signerSet:{members,threshold,addresses,previous}},approvals,payer)
  })
}

export async function leaveSignerAction(network:string,project:string,retract:boolean){
 return run(async()=>{
   const v=await signedIn()
   if(v.network!==network)throw Error("Sign in on the project network.")
   const n=net(network)
   const {projectRow,loadProject}=await import("./server/accounts")
   const row=await projectRow(n,project)
   if(!row)throw Error("Project not found.")
   const {view}=await loadProject(row,{fresh:true})
   if(!view.members.some(m=>m.key===v.keyHash)||view.closed||view.mode==="community")throw Error("Only an active signer can request removal here.")
   const {getDb}=await import("./db")
   const {departures}=await import("./db/schema")
   const {eq}=await import("drizzle-orm")
   const {db}=await getDb()
   const id=[network,project,v.keyHash].join("/")
   if(retract)await db.update(departures).set({endedAt:new Date()}).where(eq(departures.id,id))
   else{
     const [saved]=await db.insert(departures).values({id,network,project,keyHash:v.keyHash}).onConflictDoUpdate({target:departures.id,set:{requestedAt:new Date(),endedAt:null},setWhere:(await import("drizzle-orm")).isNotNull(departures.endedAt)}).returning()
     if(saved){
       const {notify}=await import("./server/notifications")
       for(const m of view.members)if(m.key!==v.keyHash)await notify({network:n,project,recipientKey:m.key,kind:"change",title:"A signer asked to leave "+view.name,href:"/"+network+"/"+project+"/people"})
     }
   }
   return !retract
 })
}

export async function changeSpendingCap(network:string,project:string,before:string|null,amount:string,signers:string[],payer:PayerInput){
  return item(async()=>{
    const n=net(network);
    const user=await signedIn();
    if(user.network!==n)throw Error("Sign in on the account network.");
    const {parseAmount,quantity}=await import("./format");
    const cap=parseAmount(amount,6);
    if(cap===null||cap<=0n)throw Error("Enter a positive ADA amount with at most six decimal places.");
    const {draftChange}=await import("./server/changes");
    const what="Change the ADA spending limit per period from "+(before===null?"unlimited":quantity(before,6)+" ADA")+" to "+quantity(cap,6)+" ADA. Keep the same period and approval requirements";
    return draftChange(n,project,await drafterOf(payer),{what,settings:{},purpose:{kind:"spending-limit"},adaCap:{before,after:String(cap)}},signers,payer);
  })
}

export async function changeMode(network:string,project:string,mode:"team"|"company",signers:string[],payer:PayerInput){
  return item(async()=>{
    const n=net(network);
    if((await signedIn()).network!==n||!["team","company"].includes(mode))throw Error("Choose Team or Company on this network.");
    const {draftChange}=await import("./server/changes");
    const what="Switch to "+(mode==="team"?"Team":"Company")+" after notice. Keep the current approvals, spending rules and recipients";
    return draftChange(n,project,await drafterOf(payer),{what,settings:{},purpose:{kind:"operating-mode"},terms:{mode:{kind:mode}}},signers,payer);
  });
}
