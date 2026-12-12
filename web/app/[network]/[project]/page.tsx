import { PaymentControl } from "@/components/app/account/payment-control";
import {SpendingCap} from "@/components/app/account/spending-cap";
import { accessFor } from "@/lib/server/access";
import { Areas } from "@/components/app/workspace";
import { Balance, LimitLine, Queue } from "@/components/app/treasury";
import { BalanceChart } from "@/components/app/account/balance-chart";
import { Art } from "@/components/app/art";
import { SET_ASIDE } from "@/lib/item-words";
import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { CheckBox } from "@/components/app/account/check-box";
import { ActivityList } from "@/components/app/account/activity-list";
import { LinkButton } from "@/components/app/ctas";
import { Named, peopleOf } from "@/components/yk/named";
import { PromiseRow } from "@/components/yk/promise-row";
import { balanceSeries } from "@/lib/balance";
import { moneyShort, money } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { headline, rulesOf, KEEP_LOVELACE } from "@/lib/rules";
import { needsYou } from "@/lib/server/home";
import { pricedBalances, adaPrice } from "@/lib/server/prices";
import {RewardAccount} from "@/components/app/account/reward-account";
import { OperatingMode } from "@/components/app/account/operating-mode";
import { projectContext, projectHistory, refusalsOf, slotsFor } from "@/lib/server/project";

export default async function Overview({ params }: PageProps<"/[network]/[project]">) {
  const { network: n, project } = await params;
  const network = n as Network;
  const ctx = await projectContext(network, project);
  if (ctx.kind === "missing") return null;
  const base = `/${network}/${project}`;

  if (ctx.kind === "opening") {
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-16 sm:px-8">
        <h1 className="t-display-md text-balance">
          {ctx.row.name} is being opened. <span className="text-ink-2">Its rules apply once the last of its transactions is on chain.</span>
        </h1>
        {ctx.viewer && ctx.viewer.keyHash === ctx.row.leadKey && (
          <LinkButton href={`/${network}/home`} className="mt-8">
            Carry on from Home
          </LinkButton>
        )}
      </main>
    );
  }
  if (ctx.kind === "error") {
    return (
      <main className="mx-auto w-full max-w-[720px] flex-1 px-4 pb-24 pt-16 sm:px-8">
        <h1 className="t-display-sm text-balance">
          Couldn&apos;t read {ctx.row.name} from {NETWORK[network].label}.{" "}
          <span className="text-ink-2">The chain provider didn&apos;t answer; this page tries again with the next block.</span>
        </h1>
        <p className="mt-6 font-mono text-[12px] text-ink-3">{ctx.message.slice(0, 200)}</p>
      </main>
    );
  }

  const { view, role, viewer } = ctx;
  const [price, history, refusals] = await Promise.all([
    adaPrice(network).catch(() => null),
    projectHistory(view),
    refusalsOf(network, project),
  ]);
  const adaUsd = price?.adaUsd ?? null;
  const access=await accessFor(network,project,viewer?.keyHash);
  const assets=await pricedBalances(network,view.balances,price,view.tokens);
  const rules = rulesOf(view);
  const words = headline(view);
  const opened = ctx.row.openedAt?.getTime() ?? ctx.row.createdAt.getTime();
  const ada = BigInt(view.balances.find((b) => b.unit === "lovelace")?.quantity ?? "0");
  const empty = ada <= KEEP_LOVELACE;
  const mine =
    viewer && (role === "signer" || role === "overseer")
      ? (await needsYou(network, viewer.keyHash)).filter((x) => x.project === project)
      : [];
  const people = peopleOf(view, base);
  const purpose = (ctx.row.setup as { purpose?: string } | null)?.purpose;
  const paidTo: Record<string, { unit: string; quantity: string }[]> = {};
  for (const h of history) for (const p of h.paid) (paidTo[p.address] ??= []).push({ unit: p.unit, quantity: p.quantity });

  const held = view.setAside.filter((s) => s.count > 0);
  const hasMissing = view.setAside.some((s) => s.unavailable);
  const community = view.mode==="community";
  const aside = await pricedBalances(network,held.flatMap(h=>h.quantity),price,view.tokens);
  const allPrices = [...assets,...aside];
  const amounts = allPrices.flatMap(a=>a.amount===null?[]:[a.amount]);
  const displayTotal = amounts.length ? "≈ $"+amounts.reduce((s,a)=>s+a,0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}) : "No price yet";
  const who = community ? "Token holders vote on payments. Stewards execute approved decisions." :
    view.members.length===1 ? view.members[0].label+" is the only signer. Every payment needs their approval." :
    view.threshold+" of "+view.members.length+" signers must approve each payment. "+view.members.map(m=>m.label).join(", ")+" can sign.";
  const canReview = role === "signer" || role === "overseer";
  return (
    <main className="desk stack account-body">
      <h1 className="sr-only">{view.name} overview</h1>
      <section className="panel treasury-facts">
       <div>
        <small>{amounts.length!==allPrices.length||hasMissing?"Priced holdings only":"Total held"}{held.length?" · Includes funds set aside":""}</small>
        <h2>{displayTotal}</h2>
        {price&&<small>{NETWORK[network].test?"Test ADA at mainnet price · ":""}{price.source} · {new Date(price.at).toISOString().slice(11,16)} UTC</small>}
       </div>
       <div><strong>Who can move money?</strong><p>{who}</p>
        <div className="flex flex-wrap gap-4"><Link className="back-link" href={base+"/people"}>Signers and limits</Link>
        {role==="signer"&&<Link className="back-link" href={base+"/profile"}>Account settings</Link>}
        {(role==="signer"||access)&&<Link className="back-link" href={base+"/members"}>App members{access?" · "+access.role:""}</Link>}</div>
       </div>
       <div>
        {access?.role==="proposer"&&!view.closed&&!view.paused&&!community?
          <Link className="pill primary" href={base+"/members"}>Propose payment</Link>:
          <><strong>{view.closed?"Closed":view.paused?"Payments paused":"How to add money"}</strong>
          {!view.closed&&<p>Share the <Link className="underline" href={base+"/deposit"}>deposit address or QR code</Link> with the sender.</p>}</>}
       </div>
      </section>
      <div className="desk-pair">
        <section className="panel treasury-balance">
          <div className="desk-row">
            <strong>Treasury balance</strong>
            <small>
              {view.mode === "community"
                ? "Community"
                : ctx.row.template === "company"
                  ? "Company"
                  : ctx.row.template === "team"
                    ? "Team"
                    : "Custom"}
            </small>
          </div>
          <Balance amount={ada.toString()} network={network} price={adaUsd} />
          {price && <small>${price.adaUsd.toFixed(4)} per ADA</small>}
          {assets.filter(a=>a.unit!=="lovelace").map(a=>
            <div key={a.unit} className="desk-row mt-3" title={money(a.unit,a.quantity,a.token).text}>
              <span>{a.logo&&<img className="inline size-5 rounded-full mr-2" src={a.logo} alt=""/>}{moneyShort(a.unit,a.quantity,a.token).text}</span>
              <small>{a.amount===null?"No price yet":"≈ $"+a.amount.toFixed(2)}</small>
            </div>)}
          {view.limits.map((l) => (
            <LimitLine key={l.unit} {...l} />
          ))}
          {viewer && (role==="overseer" || role==="signer") && <PaymentControl key={String(view.paused)} view={view} you={viewer.keyHash}/>}
          {viewer&&role==="signer"&&!community&&!view.closed&&!view.paused&&<><SpendingCap view={view} you={viewer.keyHash}/><OperatingMode view={view} you={viewer.keyHash}/></>}
          {!view.limits.some((l) => l.cap !== null) && (
            <small className="balance-policy">
              {view.mode === "community"
                ? "Payments follow holder votes"
                : view.members.length===1?"One signature required":view.threshold + " of " + view.members.length + " signatures required"}{" "}
              · No period cap
            </small>
          )}
          <details>
            <summary>Balance history</summary>
            <BalanceChart series={balanceSeries(view.balances, history, opened)} opened={opened} adaUsd={adaUsd} className="mt-4" />
          </details>
          {!view.closed&&<RewardAccount row={ctx.row}/>}
        </section>
        {canReview ? (
          <Queue
            network={network}
            needs={mine} price={adaUsd}
            empty={
              <div className="clear-queue">
                <Art name={empty ? "safe" : "proof"} />
                <span>
                  {empty ? "Fund your account" : "No approvals waiting"}
                  <small>
                    {empty
                      ? "Reserve " + money("lovelace", KEEP_LOVELACE).text + " for this account before making payments."
                      : view.mode === "community"
                        ? "Review active proposals in Governance."
                        : view.members.length === 1
                          ? "You are the only signer."
                          : view.threshold + " of " + view.members.length + " signers approve a payment."}
                  </small>
                  <Link className="back-link mt-3" href={base + (empty ? "/deposit" : view.mode === "community" ? "/govern" : "/pay")}>
                    {empty ? "Deposit funds" : view.mode === "community" ? "View proposals" : "View payments"}
                    <ArrowUpRight size={15} />
                  </Link>
                </span>
              </div>
            }
          />
        ) : (
          <section className="panel">
            <CheckBox name={view.name} payees={view.payees} paidTo={paidTo} depositHref={base + "/deposit"} />
          </section>
        )}
      </div>
      <section className="panel">
        <div className="desk-row"><h2>How this account works</h2><Link className="back-link" href={base+"/proof"}>View public rules <ArrowUpRight size={15}/></Link></div>
        <p>{community?"A successful vote sets the payment destination.":view.payees.length+" approved recipient"+(view.payees.length===1?"":"s")+" can receive payments. App members cannot sign transactions."}
        {view.overseers.length>0?" "+view.overseerThreshold+" of "+view.overseers.length+" overseers must review rule changes.":""}</p>
        <p>Balances, transactions and spending limits are public. Invitation emails and pay agreements stay private.</p>
        <div className="flex flex-wrap gap-4 mt-3">
        <Link className="back-link" href={base+"/activity"}>Activity</Link>
        {(canReview||access?.role==="bookkeeper")&&<Link className="back-link" href={base+"/activity/statement"}>Account statement</Link>}
        {access?.role==="proposer"&&<Link className="back-link" href={base+"/members"}>Your proposals</Link>}
        </div>
      </section>
      <section className="panel">
        <div className="desk-row">
          <h2>Set aside</h2>
          <Link className="back-link" href={base + "/proof#addresses"}>
            Where funds are held <ArrowUpRight size={15} />
          </Link>
        </div>
        {hasMissing && <p role="status">Some balances are unavailable. Refresh to check the full amount.</p>}
        {held.length ? (
          <div className="desk-grid quick-grid mt-5">
            {held.map((s) => (
              <Link
                key={s.kind}
                href={base + ({ seasons: "/campaigns", vesting: "/vesting", streams: "/vesting" }[s.kind as string] ?? "/proof#addresses")}
              >
                <span>
                  {s.quantity.map((q) => money(q.unit, q.quantity).text).join(" + ")}
                  <small>
                    {SET_ASIDE[s.kind]} · {s.count} {s.count === 1 ? "hold" : "holds"}
                  </small>
                </span>
                <ArrowUpRight size={15} />
              </Link>
            ))}
          </div>
        ) : (
          !hasMissing && (
            <p>
              No funds set aside yet.{" "}
              <Link className="underline" href={base + "/vesting"}>
                Plan a release
              </Link>{" "}
              or{" "}
              <Link className="underline" href={base + "/campaigns"}>
                fund rewards
              </Link>
              .
            </p>
          )
        )}
      </section>
      <section className="manage">
        <h2>Manage {view.name}</h2>
        {purpose && <p>{purpose}</p>}
        <Areas base={base} dao={view.mode==="community"} />
      </section>
      <section className="panel">
        <div className="desk-row">
          <h2>Account rules</h2>
          <Link className="back-link" href={base + "/proof"}>
            View all {rules.length} <ArrowUpRight size={15} />
          </Link>
        </div>
        <p>
          <Named text={words.sentence} people={people} />
        </p>
        <details>
          <summary>Review checks and refusals ({refusals.length})</summary>
          {rules.slice(0, 4).map((r) => (
            <PromiseRow
              key={r.id}
              text={<Named text={r.text} people={people} />}
              now={r.now}
              slots={slotsFor(r.kind, opened, history, refusals)}
              verifyHref={base + "/proof#" + r.id}
              compact
            />
          ))}
        </details>
      </section>
      <section className="panel">
        <div className="desk-row mb-5">
          <h2>Latest activity</h2>
          <Link className="back-link" href={base + "/activity"}>
            All activity <ArrowUpRight size={15} />
          </Link>
        </div>
        <ActivityList items={history.slice(0, 6)} network={network} view={view} />
      </section>
    </main>
  );
}
