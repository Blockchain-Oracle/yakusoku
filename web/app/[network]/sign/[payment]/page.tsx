import {GrantReview} from "@/components/app/business/grant-review";
import type {GrantPlan} from "@/lib/business";
import {getPayment,reviewFeedback} from "@/lib/server/payments";
import {EmailUpdate} from "@/components/app/business/email-update";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProjectColour } from "@/components/app/shell";
import { ReadBack } from "@/components/app/pay/read-back";
import { NameTokens } from "@/components/app/name-tokens";
import { PaymentComplete, Receipt } from "@/components/app/pay/receipt";
import { SignPanel } from "@/components/app/pay/sign-panel";
import { ActionBox } from "@/components/yk/action";
import { SignatureDots } from "@/components/yk/decision";
import { Art } from "@/components/app/art";
import { NETWORK } from "@/lib/networks";
import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";
import { Chip, Label } from "@/components/yk/bits";
import { SignInButton } from "@/components/app/ctas";
import type { Network } from "@/lib/networks";
import { placeOfKind } from "@/lib/account-tabs";
import { landedFirstOf, listPayments, paymentView, refreshPayment, withFeeBy } from "@/lib/server/payments";
import { itemLine, itemTitle, movesMoney, landedHeadline } from "@/lib/item-words";
import { adaPrice } from "@/lib/server/prices";
import { projectContext } from "@/lib/server/project";
import { loadProject } from "@/lib/server/accounts";
import { termsOfTx, scheduleIdOfTx } from "@/lib/server/vesting";
import { getChain } from "@/lib/server/chain";
import { offchainServer } from "@/lib/server/offchain";
import { backfillCardNumbers, cardReadOf } from "@/lib/server/cards";
import { money, moment, moneyShort, possessive } from "@/lib/format";

export const metadata = { title: "Transaction" };

/** Where a co-signer lands from the bell or a shared link (PAY-02). */
export default async function SignPage({ params }: PageProps<"/[network]/sign/[payment]">) {
  const { network: n, payment } = await params;
  const network = n as Network;
  if (!/^(?:[0-9a-f]{12}|preprod-[0-9a-f]{24})$/.test(payment)) notFound();
  await backfillCardNumbers();
  const row = await refreshPayment(network, payment).catch(() => null);
  if (!row) notFound();
  const ctx = await projectContext(network, row.project);
  if (ctx.kind !== "open") notFound();
  const { view, role, viewer } = ctx;
  const p = withFeeBy(paymentView(row), view);
  const feedback=await reviewFeedback(row,viewer?.keyHash);
  const grantId = p.kind==="grant" ? p.id : (p.kind==="release"||p.kind==="recovery") ? String(p.detail.grant) : null;
  const grant = grantId ? grantId===p.id ? row : await getPayment(network,grantId) : null;
  const plan = grant?.project===row.project&&grant.kind==="grant" ? grant.detail as GrantPlan : null;
  const runDownload = role === "signer" && typeof p.detail.payRun === "string" && (
    <a className="pill" href={`/${network}/${row.project}/payroll/run/${p.id}`}>Download pay run · JSON</a>
  );
  const onAccount = role === "signer" || role === "overseer" || (!!plan&&!!viewer&&p.signers.includes(viewer.keyHash));
  if (p.state === "confirmed" && p.kind === "payment") {
    const price = onAccount ? await adaPrice(network).catch(() => null) : null;
    return (
      <ProjectColour color={view.color} slug={row.project}>
        <NameTokens tokens={view.tokens} />
        <PaymentComplete p={p} view={view} network={network} viewer={viewer?.keyHash} onAccount={onAccount}>
          {onAccount && <ReadBack p={p} view={view} adaUsd={price?.adaUsd ?? null} you={viewer?.keyHash ?? null} peopleHref={`/${network}/${row.project}/people`} />}
          {runDownload}
        </PaymentComplete>
      </ProjectColour>
    );
  }
  const [price, rows] = await Promise.all([adaPrice(network).catch(() => null), p.state === "stale" ? listPayments(network, row.project) : Promise.resolve([])]);
  const base = `/${network}/${row.project}`;
  const landedFirst = p.state === "stale" ? landedFirstOf(rows, p.createdAt) : null;
  // A vesting's terms come from its outputs' own data, so the co-signer reads what the bytes lock.
  const terms = p.kind === "vesting" && p.tx ? await termsOfTx((await loadProject(ctx.row)).loaded, p.tx).catch(() => null) : null;
  // A step that builds on another waits only while that one is really still on its way.
  const beforeOnItsWay =
    !!p.waitsFor && p.state === "collecting"
      ? !(await (async () => {
          const { isOnChain } = await offchainServer();
          return isOnChain(await getChain(network), p.waitsFor!);
        })().catch(() => true))
      : false;
  // A card's items read back the card's own terms, from its record.
  const card = p.kind === "card-wallet" || p.kind === "card-fund" ? await cardReadOf(network, row.project, String(p.detail.card ?? ""), view).catch(() => null) : null;
  const createdSchedule = p.kind === "vesting" && p.state === "confirmed" && p.tx
    ? await scheduleIdOfTx((await loadProject(ctx.row)).loaded, p.tx).catch(() => null) : null;
  const scheduleHref = createdSchedule ? base+"/vesting/"+createdSchedule : p.kind === "stop" && typeof p.detail.schedule === "string" ? `${base}/vesting/${p.detail.schedule}` : undefined;
  // Where an item that isn't a plain payment is drafted again: the page it was started from.
  const purpose = (p.detail.purpose ?? (p.detail.target as { purpose?: unknown } | undefined)?.purpose) as { kind?: string; card?: string; season?:string;name?:string } | undefined;
  const campaign=p.kind==="campaign" ? p.detail.campaign as import("@/lib/server/campaigns").Campaign : null;
  const membership=p.kind==="membership"||purpose?.kind==="membership";
  const reward=membership||p.kind==="campaign";
  const place=placeOfKind(p.kind,p.detail);
  const launch=p.kind==="pool"||purpose?.kind==="minswap"||p.kind==="launch"||purpose?.kind==="govern-token"||p.detail.govern==="handout";
  const product=reward?"rewards":launch?"launch":place==="govern"?"governance":undefined;
  const issued=p.detail.membership as import("@/lib/server/memberships").Terms | undefined;
  const memberHref=base+"/membership"+(purpose?.season?"?season="+purpose.season:typeof p.detail.seasonId==="string"?"?season="+p.detail.seasonId:p.state==="confirmed"?"?season="+p.id:"");
  const headline=purpose?.kind==="membership"?{title:p.kind==="change"?"Approve the vault":"Apply the rule change",sub:purpose.name??view.name}:p.kind==="membership"?{
    title:p.detail.stage==="fund"?"Fund the vault":p.detail.stage==="register"?"Register the policy":"Approve the terms",
    sub:issued?.name??String(p.detail.seasonName??view.name)
  }:null;
  const origin = typeof p.detail.proposal==="string" ? {href:base+"/members#"+p.detail.proposal,cta:"Review proposal",line:"Check the latest request before drafting it again."} : p.detail.payRun ? {href:base+"/payroll/run",cta:"Review pay run",line:"Review the unpaid dates before preparing a new run."} : plan?{href:base+"/pay/milestones"+(p.kind==="grant"&&p.state!=="confirmed"?"":"?id="+grantId),cta:"Milestones",line:"Check the latest release and approval status before continuing."}:typeof p.detail.invoice==="string"?{href:base+"/pay/invoices?id="+p.detail.invoice,cta:"Open invoice",line:"Return to the invoice to check its payment status before drafting again."}:purpose?.kind==="recipients"?{href:base+"/people#payees",cta:"View recipients",line:"Check the current list and any pending approval before proposing a change."}:launch?{href:base+"/launch",cta:"Return to Launchpad",line:"Check the token’s current state before preparing a new transaction."}:membership?{href:issued?base+"/membership?new=1":memberHref,cta:"Review membership",line:"Check the season and its current status before requesting new signatures."}:campaign?{href:base+"/campaigns?new=1",cta:"Return to campaign funding",line:"Review the campaign before asking for new signatures."}:
    card && p.kind === "card-wallet"
      ? card.neverIssued
        ? { href: card.issueAgainHref, cta: "Issue the card again", line: "Issue the card again with the same terms; the signers sign the new card's wallet." }
        : { href: card.href, cta: `Open card ${card.number}`, line: `Card ${card.number} shows where its issuing stands.` }
      : card && p.kind === "card-fund"
        ? { href: card.href, back: `Card ${card.number}`, cta: `Fund card ${card.number} again`, line: `Fund card ${card.number} again from its page; everyone signs the new one.` }
        : p.kind==="stop"&&Array.isArray(p.detail.stops)?{href:base+"/vesting",cta:"Review streams",line:"Check which streams are still active before drafting a new stop."}
        : scheduleHref
          ? { href: scheduleHref, cta: "Release schedule", line: "Open the agreement to check its current balance and history." }
          : p.kind === "execute" && typeof p.detail.proposal === "string"
            ? { href: `${base}/govern/${p.detail.proposal}`, back: "The proposal", cta: "Carry it out again", line: "Carry it out again from the proposal; it still pays only what the holders voted for." }
            : p.kind === "change" && purpose?.kind === "card" && purpose.card
              ? { href: `${base}/cards/${purpose.card}`, cta: "Open the card", line: "Propose it again from the card's page; everyone signs the new one." }
              : null;
  // One word per state, the same as Pay's: "paid" for the end, neutral for what moved no money.
  const chip: { tone: "kept" | "waiting" | "refused" | "ink"; text: string } =
    p.state === "confirmed"
      ? { tone: "kept", text: p.kind==="recovery"?"returned":p.kind==="release"?"released":movesMoney(p.kind) ? (p.kind === "grant" || p.kind === "campaign" ? "funded" : p.kind === "vesting" ? "locked" : p.kind === "stop" ? "stopped" : "paid") : "on chain" }
      : p.state === "collecting"
        ? { tone: "waiting", text: `signing · ${p.signed.length} of ${p.signers.length}` }
        : p.state === "ready" || p.state === "sending"
          ? { tone: "waiting", text: p.state === "sending" ? "checking confirmation" : "ready" }
          : p.state === "failed" || p.state === "refused"
            ? { tone: "refused", text: p.state }
            : { tone: "ink", text: p.state === "stale" ? "out of date" : p.state };

  return (
    <ProjectColour color={view.color} slug={row.project} product={product}>
      <NameTokens tokens={view.tokens} />
      <main className={"product-page signing-page flex-1"+(launch?" market-page":"")}>
      {!launch&&!reward&&<>
        <div className="reward-line trail mb-6">
          <Link href={origin?.href??base+(place==="vesting"?"/vesting":"/pay")}><ArrowLeft size={16}/>{(origin && "back" in origin ? origin.back : origin?.cta)??(place==="vesting"?"Vesting & locks":"Payments")}</Link>
          <Link href={base}>{view.name}</Link>
        </div>
      </>}
      {launch&&<div className="reward-line trail mb-6"><Link href={base+"/launch"}><ArrowLeft size={16}/>Token launch</Link><Link href={base}>{view.name}</Link></div>}
      {reward&&<div className="reward-line trail mb-6">
        <Link href={campaign?base+"/campaigns":memberHref}><ArrowLeft size={16}/>{campaign?"Campaigns":"Memberships"}</Link>
        <Link href={base}>{view.name}</Link>
      </div>}
      <div className="flex flex-wrap items-center gap-2">
        <Label>{itemTitle(p.kind, p.number, p.detail)}</Label>
        <Chip tone={chip.tone}>{chip.text}</Chip>
      </div>
      {feedback&&<section className="ledger-box mt-4"><h2>Payment declined</h2><p className="whitespace-pre-wrap break-words">{feedback}</p></section>}
      {typeof p.detail.contractId === "string" && (onAccount || (viewer && p.state==="confirmed" && p.kind==="vesting" && (await import("@/lib/address")).decodeAddress(String(p.detail.recipient))?.paymentHash===viewer.keyHash)) &&
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <a href={base+"/pay/files/"+p.detail.contractId} className="pill">Contract PDF</a>
          {typeof p.detail.contract === "string" && <code className="break-all text-xs">SHA-256 · {p.detail.contract}</code>}
        </div>}
      {onAccount&&viewer&&p.kind==="payment"&&p.state==="collecting"&&p.signers.includes(viewer.keyHash)&&!p.signed.includes(viewer.keyHash)&&
        <EmailUpdate network={network} project={row.project} id={p.id} kind="review"/>}
      {onAccount&&typeof p.detail.invoice==="string"&&<Link className="pill mt-4" href={base+"/pay/invoices?id="+p.detail.invoice}>Review private invoice</Link>}
      {!launch&&!reward&&onAccount&&<header className="approval-heading">
        <Art name={place==="govern"?"vote":card?"wallet":p.kind==="payment"?"payroll":"safe"}/>
        <div><h1>{p.kind==="payment"?(p.state==="collecting"?"Review payment":"Payment "+p.number):itemTitle(p.kind,p.number,p.detail)}</h1>
        <p>{NETWORK[network].label} · {view.name}</p></div>
      </header>}
      {p.kind==="vesting" && !!p.detail.scheduleBatch && viewer?.keyHash===p.drafterKey && <Link className="pill my-3 mr-3" href={base+"/vesting/new"}>Resume schedule list <ArrowRight size={16}/></Link>}
      {scheduleHref && p.state==="confirmed" && <Link className="pill primary my-3" href={scheduleHref}>View release schedule <ArrowRight size={16}/></Link>}
      {launch&&(onAccount||p.state==="confirmed")&&<header className="approval-heading">
        <Art name="launch"/>
        <div><h1>{p.kind==="pool"?(p.state==="confirmed"?"Pool created":"Create pool and lock LP"):purpose?.kind==="minswap"?"Approve pool permissions":p.kind==="change"?"Accept the token policy":p.kind==="apply"?"Apply the token policy":p.kind==="launch"?(p.state==="confirmed"?"Issued ":"Issue ")+String(p.detail.ticker):"Initial distribution"}</h1>
        <p>{NETWORK[network].label} · {p.state==="confirmed"?"Transaction receipt":view.name}</p></div>
        {p.state==="confirmed"&&<Link href={base+"/launch"} className="pill primary">Continue to token <ArrowRight size={16}/></Link>}
      </header>}
      {reward&&(onAccount||p.state==="confirmed")&&<header className="approval-heading">
        <Art name={campaign?"gift":"medal"}/>
        <div><h1>{campaign?.title??headline?.sub}</h1>
        <p>{NETWORK[network].label} · {p.state==="confirmed"?"Transaction receipt":campaign?"Campaign funding":headline?.title}</p></div>
        {membership&&p.state==="confirmed"&&<Link href={memberHref} className="pill primary">Continue to membership <ArrowRight size={16}/></Link>}
      </header>}
      {campaign&&(onAccount||p.state==="confirmed")&&<section className="ledger-box my-6">
        <h2 className="text-xl">Campaign distribution</h2>
        <p>Claims open {moment(campaign.opens)} and end {moment(campaign.ends)}.</p>
        <details className="mt-4" open={onAccount&&p.state==="collecting"}>
          <summary className="cursor-pointer">Public list · {campaign.entries.length} {campaign.entries.length===1?"recipient":"recipients"}</summary>
          <div className="mt-2 max-h-80 overflow-y-auto">
          {campaign.entries.map(entry=><div className="money-line" key={entry.address}>
            <code className="min-w-0 break-all text-xs">{entry.address}</code>
            <strong className="ml-auto whitespace-nowrap">{money(campaign.unit,entry.amount,view.tokens.find(t=>t.unit===campaign.unit)).text}</strong>
          </div>)}
          </div>
          <p>Entitlement root</p><code className="break-all text-xs">{campaign.root}</code>
        </details>
        {p.state==="confirmed"&&<Link href={base+"/campaigns"} className="inline-block mt-4 underline">Check a reward</Link>}
      </section>}
      {plan && p.state === "confirmed" ? (
        <div className="mt-6 max-w-3xl">
          <GrantReview p={p} plan={plan} view={view} viewer={viewer?.keyHash} />
        </div>
      ) : !onAccount && p.state === "confirmed" ? (
        <div className="mt-6 max-w-[560px]">
          {!launch&&!reward&&<h1 className="t-display-sm text-balance">{p.kind==="stop"&&Array.isArray(p.detail.stops)?p.detail.stops.length+" streams stopped":landedHeadline(p.kind, view.name)}</h1>}
          <p className="mt-2 text-pretty text-[15px] leading-[22px] text-ink-2">
            Check the account rules and transaction history on the{" "}
            <Link href={`/${network}/${row.project}/proof`} className="text-blue underline-offset-[3px] hover:underline">
              Proof page
            </Link>
            .
          </p>
          <div className="mt-8">
            <Receipt start p={p} view={view} network={network} scheduleHref={scheduleHref} />
          </div>
        </div>
      ) : !onAccount ? (
        <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12">
          <div>
            <h1 className="t-display-sm text-balance">{p.kind === "payment" ? `A payment from ${view.name}.` : `${itemTitle(p.kind, p.number, p.detail)} on ${view.name}.`}</h1>
            <p className="mt-2 text-pretty text-[15px] leading-[22px] text-ink-2">
              {p.signed.length} of {p.signers.length} signed. Signers connect to read it back.
            </p>
          </div>
          <ActionBox>
            <div className="space-y-4">
              <SignatureDots have={p.signed.length} need={p.signers.length} of={p.signers.length} words />
              {viewer ? (
                <p className="text-[14px] leading-5 text-ink-2">The wallet you signed in with isn&apos;t one of {possessive(view.name)} signers or overseers.</p>
              ) : (
                <SignInButton />
              )}
              <p className="text-pretty text-[12px] leading-[17px] text-ink-3">Who it pays and how much stay with its signers until it is sent.</p>
            </div>
          </ActionBox>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-12">
          {p.state === "confirmed" ? (
            // Landed: the receipt first; what everyone read back and signed stays one click away.
            <div className="min-w-0 space-y-6">
              <div className="rounded-[22px] bg-raised px-4 pb-6 pt-7 sm:px-7">
                <Receipt p={p} view={view} network={network} scheduleHref={scheduleHref} />
              </div>
              <details className="group/signed rounded-[22px] bg-raised p-2 min-[400px]:p-5 sm:p-7">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3 py-3 text-[14px] text-ink min-[400px]:p-0">
                  What was signed
                  <ChevronDown className="size-4 text-ink-3 transition-transform group-open/signed:rotate-180" />
                </summary>
                <div className="mt-2 min-[400px]:mt-5">
                  <ReadBack p={p} view={view} adaUsd={price?.adaUsd ?? null} you={viewer?.keyHash ?? null} peopleHref={`/${network}/${row.project}/people`} terms={terms} card={card} scheduleHref={scheduleHref} />
                </div>
              </details>
            </div>
          ) : (
            <div className="min-w-0 rounded-[22px] bg-raised p-2 min-[400px]:p-5 sm:p-7">
              {!reward && !launch && p.kind !== "payment" && <p className="mb-5 px-3 pt-3 text-pretty text-[15px] leading-[22px] text-ink min-[400px]:p-0">{itemLine(p.kind, p.reason, p.detail)}</p>}
              {beforeOnItsWay && (
                <p className="mb-5 px-3 text-pretty text-[13px] leading-[19px] text-waiting-text min-[400px]:px-0">It builds on a step that is still on its way to the chain; signing opens once that step lands.</p>
              )}
              {plan?<GrantReview p={p} plan={plan} view={view} viewer={viewer?.keyHash}/>: <ReadBack p={p} view={view} adaUsd={price?.adaUsd ?? null} you={viewer?.keyHash ?? null} peopleHref={`/${network}/${row.project}/people`} terms={terms} card={card} scheduleHref={scheduleHref} />}
            </div>
          )}
          <div className="lg:sticky lg:top-[88px] lg:self-start">
            <ActionBox>
              {runDownload}
              <SignPanel p={p} view={view} network={network} you={viewer?.keyHash ?? null} cardAddress={card?.address ?? null} landedFirst={landedFirst} beforeOnItsWay={beforeOnItsWay} origin={origin} headline={headline??(card && p.kind === "card-wallet" ? { title: `Card ${card.number} · ${card.label}`, sub: `up to ${moneyShort("lovelace", card.cap).text} ${card.periodLabel}${card.payees ? `, paying ${card.payees.length === 1 ? card.payees[0]!.label : `${card.payees.length} payees`}` : ""}` } : null)} />
            </ActionBox>
          </div>
        </div>
      )}
      </main>
    </ProjectColour>
  );
}
