import { RemoveDraft } from "./remove-draft";
import { ArrowUpRight, ChevronRight, FilePenLine } from "lucide-react";
import Link from "next/link";
import {usd as quoteAda, moneyShort as shortAmount} from "@/lib/format";
import { Suspense } from "react";
import { SignInButton } from "@/components/app/ctas";
import { ProjectMark } from "@/components/app/shell";
import { Art } from "@/components/app/art";
import { Balance, LimitLine, Queue } from "@/components/app/treasury";
import { NETWORK, type Network } from "@/lib/networks";
import { TestFunds } from "@/components/app/test-funds";
import { chosenName, viewer } from "@/lib/server/auth";
import { dripState } from "@/lib/server/drip";
import { accountCards, needsYou, switcherProjects } from "@/lib/server/home";
import { portfolio } from "@/lib/server/portfolio";
import { myDrafts } from "@/lib/server/opening";
import { adaPrice } from "@/lib/server/prices";
import type { Draft } from "@/lib/draft";

export const metadata = { title: "Your accounts" };
const template: Record<string, string> = { team: "Team", company: "Company", community: "Community", blank: "Custom" };

async function InboxSummary({ network, id, address }: { network: Network; id: string; address: string }) {
  const data = await portfolio(network, id, true, address, "rewards").catch(() => null);
  if (!data)
    return (
      <>
        Open my wallet<small>Claim totals unavailable</small>
      </>
    );
  return (
    <>
      {data.ready.length ? data.ready.length + " claim" + (data.ready.length === 1 ? "" : "s") + " ready" : "Open my wallet"}
      <small>
        {data.amounts.map(a=>a.value+" "+a.ticker).join(" + ") || "Claims, releases and receipts"}
        {data.missing.length ? " · Some balances unavailable" : ""}
      </small>
    </>
  );
}

export default async function Home({ params }: PageProps<"/[network]/home">) {
  const network = (await params).network as Network,
    base = "/" + network;
  const session = await viewer(),
    v = session?.network === network ? session : null;
  const [all, needs, drafts, price] = await Promise.all([
    switcherProjects(network, v?.keyHash ?? null).catch(() => null),
    v ? needsYou(network, v.keyHash).catch(() => null) : [],
    v ? myDrafts(v, network).catch(() => null) : [],
    adaPrice(network).catch(() => null),
  ]);
  const opening = new Set(drafts?.map((d) => (d.draft as Draft).slug));
  const mine = all?.filter((p) => p.role && !(p.state === "opening" && opening.has(p.slug))) ?? [];
  const cards = mine.length && v ? await accountCards(network, mine, v.keyHash).catch(() => null) : [];
  const accessible = cards?.filter(c=>c.lovelace!==null)??[];
  const totalAda=accessible.reduce((sum,c)=>sum+BigInt(c.lovelace!),0n);
  const groups=mine.reduce((m,p)=>{const k=p.brandOf??p.slug;m.set(k,[...(m.get(k)??[]),p]);return m},new Map<string,typeof mine>());
  return (
    <main className="desk desk-start stack">
      <div className="desk-row">
        <div>
          <span className="network-tag">
            {v ? (chosenName(v) ?? v.wallet ?? "Connected") + " · " : ""}
            {NETWORK[network].label}
          </span>
          <h1>Your accounts</h1>
          {!!accessible.length&&<p className="mt-2 text-ink-2">{shortAmount("lovelace",totalAda).text} across {accessible.length} {accessible.length===1?"account":"accounts"} {quoteAda("lovelace",totalAda,price?.adaUsd??null)??""} · ADA only{NETWORK[network].test?" · Test balances":""}</p>}
        </div>
        <div className="desk-actions">
          <Link href={base + "/explore/wallet"}>Inbox</Link>
          <Link className="pill" href={base + "/explore"}>
            Explore
          </Link>
          <Link className="pill primary" href={base + "/new"}>
            New account <ArrowUpRight size={16} />
          </Link>
        </div>
      </div>
      <div className="desk-pair home-pair">
        {v ? (
          <Queue network={network} needs={needs} price={price?.adaUsd??null}>
            {drafts
              ?.filter((d) => d.state === "deploying" || d.state === "lapsed")
              .map((d) => (
                <Link className="work-row" key={d.id} href={base + "/new?d=" + d.id}>
                  <FilePenLine size={20} />
                  <span>
                    {(d.draft as Draft).name}
                    <small>{d.state === "lapsed" ? "Check expired opening" : "Continue opening"}</small>
                  </span>
                  <ChevronRight size={15} />
                </Link>
              ))
              .reduce<React.ReactNode>(
                (list, row) => (
                  <>
                    {list}
                    {row}
                  </>
                ),
                null,
              )}
          </Queue>
        ) : (
          <section className="panel welcome-panel">
            <Art name="safe" />
            <div>
              <h2>Bring your accounts together</h2>
              <p>Connect your wallet to see balances, approve payments and pick up where you left off.</p>
              <SignInButton label="Connect wallet" />
            </div>
          </section>
        )}
        <Link className="wallet-door" href={base + "/explore/wallet"}>
          <Art name="wallet" />
          <span>My wallet</span>
          <div className="desk-row">
            <h2>
              {v ? (
                <Suspense fallback="Checking claims…">
                  <InboxSummary network={network} id={v.keyHash} address={v.address} />
                </Suspense>
              ) : (
                <>
                  Check an address<small>Find claims and upcoming releases</small>
                </>
              )}
            </h2>
            <ArrowUpRight size={22} />
          </div>
        </Link>
      </div>
      {(!all || !cards) && <p role="status">Account data is incomplete. Refresh to check balances.</p>}
      {mine.length > 0 ? (
        <div className="stack">
        {[...groups.entries()].map(([group,accounts])=>{
          const balances=accessible.filter(c=>accounts.some(p=>p.slug===c.slug));
          return <section key={group}>
          {(accounts.length>1||accounts[0]?.brandName!==accounts[0]?.name)&&<div className="desk-row mb-3"><h2 className="text-xl">{accounts[0]?.brandName}</h2>
          {balances.length===accounts.length&&<small>{shortAmount("lovelace",balances.reduce((n,c)=>n+BigInt(c.lovelace!),0n)).text} · {accounts.length===1?"1 account":accounts.length+" accounts"}</small>}</div>}
          <div className="desk-grid">
          {accounts.map((p) => {
            const c = cards?.find((c) => c.slug === p.slug);
            return (
              <Link className="panel account-card" href={base + "/" + p.slug} key={p.slug}>
                <div className="account-id">
                  <ProjectMark size={46} slug={p.slug} name={p.name} color={p.color} />
                  <span>
                    {p.name}
                    <small>
                      {p.label || template[p.template] || p.template} · {p.role}
                      {c?.paused ? " · Paused" : ""}
                    </small>
                  </span>
                  <ChevronRight size={17} />
                </div>
                {p.state === "opening" ? (
                  <p>Opening in progress</p>
                ) : (
                  <Balance network={network} amount={c?.lovelace ?? null} price={price?.adaUsd ?? null} />
                )}
                {c && (
                  <>
                    <LimitLine {...c} />
                    <small>
                      {[
                        c.members ? c.threshold + " of " + c.members + " sign" : null,
                        c.toSign ? c.toSign + " to sign" : null,
                        c.waiting ? c.waiting + " pending" : null,
                        c.cardCount ? c.cardCount + " cards" : null,
                        c.change ? "Rule change · " + c.change.step : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </>
                )}
              </Link>
            );
          })}
          </div></section>})}
        </div>
      ) : v && all ? (
        <Link href={base + "/new"} className="panel work-row">
          <Art name="safe" />
          <span>
            Open your first account<small>Set the rules for approvals, payments and spending limits.</small>
          </span>
          <ArrowUpRight size={18} />
        </Link>
      ) : null}
      {v && (
        <section className="panel" id="drafts">
          <div className="desk-row">
            <h2>Unfinished accounts</h2>
            <Link href={base + "/new"}>Start an account ↗</Link>
          </div>
          {!drafts ? (
            <p>Couldn’t read drafts. Refresh before starting another opening.</p>
          ) : !drafts.length ? (
            <p>Accounts you start with this wallet will appear here.</p>
          ) : (
            drafts.map((d) => {
              const draft = d.draft as Draft,
                steps = (d.steps as { landedAt: number | null }[] | null) ?? [];
              const landed = steps.filter((s) => s.landedAt).length;
              return (
                <div className="flex flex-wrap items-center gap-3" key={d.id}>
                <Link className="work-row min-w-0 flex-1" href={base + "/new?d=" + d.id}>
                  <ProjectMark name={draft.name || "?"} color={draft.color} size={34} />
                  <span className="grow">
                    {draft.name || "Untitled account"}
                    <small>
                      {d.state === "draft" ? "Draft" : d.state === "lapsed" ? "Expired" : landed + " of " + steps.length + " on chain"}
                    </small>
                  </span>
                  Resume
                  <ChevronRight size={15} />
                </Link>
                {d.state==="draft"&&!d.steps&&!d.ref&&!d.slug&&<RemoveDraft id={d.id} name={draft.name||"Untitled account"}/>}
                </div>
              );
            })
          )}
        </section>
      )}
      {!v && (
        <section id="drafts" className="panel">
          <h2>Account drafts</h2>
          <p>Sign in with the wallet you used to start an account to resume it.</p>
          <SignInButton />
        </section>
      )}
      {network === "preprod" && v && (
        <TestFunds network={network} initial={await dripState(network, v.keyHash).catch(() => ({ kind: "off" as const }))} />
      )}
      <div className="desk-grid quick-grid">
        {[
          [base + "/settings", "Settings", "Profile and notifications"],
          ["/status", "Data status", "Availability and connection"],
          [base + "/explore/proof", "Public proof", "Verify a record"],
        ].map(([href, label, info]) => (
          <Link key={href} href={href}>
            <span>
              {label}
              <small>{info}</small>
            </span>
            <ArrowUpRight size={16} />
          </Link>
        ))}
      </div>
    </main>
  );
}
