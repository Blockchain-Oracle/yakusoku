import { RemoveDraft } from "./remove-draft";
import { ArrowUpRight, ChevronRight, FilePenLine } from "lucide-react";
import Link from "next/link";
import {usd as quoteAda, moneyShort as shortAmount, day} from "@/lib/format";
import { Suspense } from "react";
import { SignInButton } from "@/components/app/ctas";
import { ProjectMark } from "@/components/app/shell";
import { Art } from "@/components/app/art";
import { Balance, LimitLine, Queue } from "@/components/app/treasury";
import { NETWORK, type Network } from "@/lib/networks";
import { roleLabel } from "@/lib/project-nav";
import { chosenName, viewer } from "@/lib/server/auth";
import { accountCards, needsYou, switcherProjects } from "@/lib/server/home";
import { myDrafts } from "@/lib/server/opening";
import { adaPrice } from "@/lib/server/prices";
import { projectDirectory, treasuryBalances } from "@/components/app/projects/data";
import { kindLabel } from "@/components/app/projects/words";
import type { Draft } from "@/lib/draft";

// The Treasury product's home (W02): your projects and what needs you, then every project's
// treasury on this network, and the way to start one. My wallet and test money live in My wallet.
export const metadata = { title: "Treasury" };
const template: Record<string, string> = { team: "Team", company: "Company", community: "Community", blank: "Custom" };
/** How many public treasuries the home lists before "Browse all projects". */
const LISTED = 6;

/** Every public project's treasury, most recently active first: its balance, who signs, when it last paid. */
async function EveryTreasury({ network, keyHash, price }: { network: Network; keyHash: string | null; price: number | null }) {
  const base = "/" + network;
  const entries = await projectDirectory(network, keyHash).catch(() => null);
  if (!entries)
    return (
      <section className="panel">
        <h2>Every project treasury</h2>
        <p role="status">Couldn’t read the projects just now. Refresh to try again.</p>
      </section>
    );
  const listed = [...entries]
    .sort((a, b) => (b.lastPaid ?? 0) - (a.lastPaid ?? 0) || b.activity - a.activity || b.openedAt - a.openedAt)
    .slice(0, LISTED);
  const balances = await treasuryBalances(
    network,
    listed.map((e) => e.slug),
  ).catch(() => new Map<string, string | null>());
  return (
    <section className="panel every-treasury">
      <div className="desk-row">
        <div>
          <h2>Every project treasury</h2>
          <p>Balances, signers and payments are public. Open one to check its rules and receipts.</p>
        </div>
        <Link className="pill" href={base + "/projects"}>
          Browse all {entries.length === 1 ? "" : entries.length + " "}projects <ArrowUpRight size={16} />
        </Link>
      </div>
      {!listed.length ? (
        <p>No projects have opened on {NETWORK[network].label} yet. Start the first one.</p>
      ) : (
        <div className="treasury-rows">
          {listed.map((e) => {
            const ada = balances.get(e.slug);
            return (
              <Link key={e.slug} className="treasury-row" href={base + "/" + e.slug}>
                <ProjectMark slug={e.slug} name={e.name} color={e.color} logo={e.logo} size={38} />
                <span className="treasury-row-name">
                  {e.name}
                  <small>
                    {kindLabel(e)} ·{" "}
                    {e.kind === "community" && e.dao ? "Holders vote" : e.signers === 1 ? "1 signer" : e.signers + " signers"}
                    {e.role ? " · You’re " + roleLabel(e.role).toLowerCase() : ""}
                  </small>
                </span>
                <span className="treasury-row-figure">
                  {ada ? shortAmount("lovelace", ada).text : "—"}
                  <small>{ada ? (quoteAda("lovelace", ada, price) ?? "Balance") : "Unavailable"}</small>
                </span>
                <span className="treasury-row-last">
                  {e.lastPaid ? "Paid " + day(e.lastPaid) : "No payments yet"}
                  <small>{e.activity === 1 ? "1 transaction" : e.activity + " transactions"}</small>
                </span>
                <ChevronRight size={16} aria-hidden />
              </Link>
            );
          })}
        </div>
      )}
    </section>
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
  // What waits on you, per project: signatures, rule changes to apply, invoices and pay steps.
  const waiting = new Map<string, number>();
  for (const n of needs ?? []) waiting.set(n.project, (waiting.get(n.project) ?? 0) + 1);
  const hasDrafts = !!drafts?.length;
  return (
    <main className="desk desk-start stack treasury-home">
      <div className="desk-row">
        <div>
          <span className="network-tag">
            {v ? (chosenName(v) ?? v.wallet ?? "Connected") + " · " : ""}
            {NETWORK[network].label}
          </span>
          <h1>Treasury</h1>
          <p className="mt-2 max-w-[62ch] text-ink-2">
            {accessible.length
              ? shortAmount("lovelace", totalAda).text + " across your " + (accessible.length === 1 ? "project" : accessible.length + " projects") + " " +
                (quoteAda("lovelace", totalAda, price?.adaUsd ?? null) ?? "") + " · ADA only" + (NETWORK[network].test ? " · Test balances" : "")
              : "Every project on Yakusoku runs from a treasury: a shared account whose rules say who signs, how much can leave and to whom."}
          </p>
        </div>
        <div className="desk-actions">
          <Link className="pill" href={base + "/projects"}>
            Browse all projects
          </Link>
          <Link className="pill primary" href={base + "/new"}>
            Start a project <ArrowUpRight size={16} />
          </Link>
        </div>
      </div>

      {!v ? (
        <section className="panel welcome-panel" id={hasDrafts ? undefined : "drafts"}>
          <Art name="safe" />
          <div>
            <h2>Your projects</h2>
            <p>Connect your wallet to see the projects you sign for, approve payments and pick up projects you started.</p>
            <SignInButton label="Connect wallet" />
          </div>
        </section>
      ) : mine.length > 0 ? (
        <section className="stack your-projects" id={hasDrafts ? undefined : "drafts"} aria-labelledby="your-projects">
          <div className="desk-row">
            <h2 id="your-projects" className="home-heading">Your projects</h2>
            <small>{mine.length === 1 ? "1 project" : mine.length + " projects"}</small>
          </div>
          {[...groups.entries()].map(([group,accounts])=>{
            const balances=accessible.filter(c=>accounts.some(p=>p.slug===c.slug));
            return <section key={group}>
            {(accounts.length>1||accounts[0]?.brandName!==accounts[0]?.name)&&<div className="desk-row mb-3"><h3 className="text-xl">{accounts[0]?.brandName}</h3>
            {balances.length===accounts.length&&<small>{shortAmount("lovelace",balances.reduce((n,c)=>n+BigInt(c.lovelace!),0n)).text} · {accounts.length===1?"1 treasury":accounts.length+" treasuries"}</small>}</div>}
            <div className="desk-grid">
            {accounts.map((p) => {
              const c = cards?.find((c) => c.slug === p.slug);
              const due = waiting.get(p.slug) ?? c?.toSign ?? 0;
              return (
                <Link className="panel account-card" href={base + "/" + p.slug} key={p.slug}>
                  <div className="account-id">
                    <ProjectMark size={46} slug={p.slug} name={p.name} color={p.color} />
                    <span>
                      {p.name}
                      <small>
                        {p.label || template[p.template] || p.template} · {p.role ? roleLabel(p.role) : ""}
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
                  {due > 0 && <b className="needs-badge">{due === 1 ? "1 needs you" : due + " need you"}</b>}
                  {c && (
                    <>
                      <LimitLine {...c} />
                      <small>
                        {[
                          c.members ? c.threshold + " of " + c.members + " sign" : null,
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
        </section>
      ) : all ? (
        <section className="panel welcome-panel first-project" id={hasDrafts ? undefined : "drafts"}>
          <Art name="safe" />
          <div>
            <h2>Your projects</h2>
            <p>A project is your team on Yakusoku. Its treasury is the shared account your rules protect: who signs, how much can leave and to whom.</p>
            <Link className="pill primary" href={base + "/new"}>
              Start your first project <ArrowUpRight size={16} />
            </Link>
          </div>
        </section>
      ) : null}

      {v && mine.length > 0 && (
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
      )}
      {v && (!all || !cards) && <p role="status">Some project data is missing. Refresh to check balances.</p>}

      <Suspense
        fallback={
          <section className="panel every-treasury">
            <h2>Every project treasury</h2>
            <p role="status">Reading treasuries…</p>
          </section>
        }
      >
        <EveryTreasury network={network} keyHash={v?.keyHash ?? null} price={price?.adaUsd ?? null} />
      </Suspense>

      {v && !drafts && <p role="status">Couldn’t read your unfinished projects. Refresh before starting another one.</p>}
      {v && hasDrafts && (
        <section className="panel" id="drafts">
          <div className="desk-row">
            <h2>Unfinished projects</h2>
            <Link className="back-link" href={base + "/new"}>Start a project <ArrowUpRight size={14} /></Link>
          </div>
          {drafts!.map((d) => {
              const draft = d.draft as Draft,
                steps = (d.steps as { landedAt: number | null }[] | null) ?? [];
              const landed = steps.filter((s) => s.landedAt).length;
              return (
                <div className="flex flex-wrap items-center gap-3" key={d.id}>
                <Link className="work-row min-w-0 flex-1" href={base + "/new?d=" + d.id}>
                  <ProjectMark name={draft.name || "?"} color={draft.color} size={34} />
                  <span className="grow">
                    {draft.name || "Untitled project"}
                    <small>
                      {d.state === "draft" ? "Draft" : d.state === "lapsed" ? "Expired" : landed + " of " + steps.length + " on chain"}
                    </small>
                  </span>
                  Resume
                  <ChevronRight size={15} />
                </Link>
                {d.state==="draft"&&!d.steps&&!d.ref&&!d.slug&&<RemoveDraft id={d.id} name={draft.name||"Untitled project"}/>}
                </div>
              );
            })}
        </section>
      )}
      <div className="desk-grid quick-grid">
        {[
          [base + "/explore/proof", "Public proof", "Verify a payment, rule or receipt"],
          [base + "/explore/launch", "Launch a token", "Mint and share a token from a treasury"],
          [base + "/settings", "Settings", "Profile and notifications"],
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
