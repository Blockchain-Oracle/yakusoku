import {ReadAgain} from "@/components/app/account/read-again";
import {tokenImage} from "@/lib/token-image";
import {ProjectMark} from "@/components/app/shell";
import Link from "next/link";
import { categories } from "@/lib/launch-budget";
import { Suspense } from "react";
import { marketTerms, reserveQuote } from "@/lib/server/minswap";
import { PoolAccess, PoolForm } from "@/components/app/discover/pool-access";
import { TokenSnapshot } from "@/components/app/discover/token-snapshot";
import { TokenConsole } from "@/components/app/discover/token-console";
import { ArrowLeft, ArrowUpRight, ArrowRight } from "lucide-react";
import { projectContext, freshPayments } from "@/lib/server/project";
import { loadProject } from "@/lib/server/accounts";
import { lastFeeOf } from "@/lib/server/chain-actions";
import { governView } from "@/lib/server/govern";
import { listPayments } from "@/lib/server/payments";
import { openingContacts } from "@/lib/server/opening";
import { NETWORK, type Network } from "@/lib/networks";
import { quantity, shortHash } from "@/lib/format";
import { Allocation, LaunchPlan } from "@/components/app/discover/launch-plan";
import { TokenStep, HoldersStep } from "@/components/app/govern/setup";
import { CopyButton } from "@/components/app/copy-text";
import { Art } from "@/components/app/art";
import { SignInButton } from "@/components/app/ctas";
import { PoolChart, TradePanel } from "@/components/app/discover/trade";
import { poolHistory } from "@/lib/server/swap";
import { adaPrice } from "@/lib/server/prices";
export const metadata = { title: "Token launch" };

export default async function TokenPage({ params, searchParams }: PageProps<"/[network]/[project]/launch">) {
  const { network: n, project: slug } = await params;
  const network = n as Network;
  const path = "/" + network + "/explore/launch",
    base = "/" + network + "/" + slug;
  const ctx = await projectContext(n, slug);
  const back = (
    <div className="browse-line mb-8">
      <Link className="back-link" href={path}>
        <ArrowLeft size={15} />
        Launchpad
      </Link>
      <Link className="back-link" href={base}>
        {ctx.kind === "missing" ? "Account" : ctx.row.name} <ArrowUpRight size={15} />
      </Link>
    </div>
  );
  if(ctx.kind==="error")return <ReadAgain name={ctx.row.name} network={network}/>;
  if (ctx.kind !== "open")
    return (
      <main className="product-page market-page launch-editor">
        {back}
        <h1>Token setup unavailable</h1>
        <p>This project must be open to issue a token.</p>
      </main>
    );
  const { view, row, viewer, role } = ctx;
  await freshPayments(network, slug);
  const [items, { loaded }] = await Promise.all([listPayments(network, slug), loadProject(row)]);
  const g = await governView(network, row, loaded, view, items, { tokenOnly: true });
  const signer = role === "signer",
    token = g.token;
  const published = g.tokenStep === "done";
  const pool = published && token?.unit && signer && view.mode !== "community" ? await marketTerms(view, token.unit) : null;
  const active = published && token?.unit ? await reserveQuote(network, token.unit, token.decimals).catch(() => undefined) : null;
  const draft = items.find((x) => x.kind === "pool" && ["collecting", "ready", "sending", "confirmed"].includes(x.state));
  const tradable = published && !!token?.unit && !!active && network !== "devnet";
  const ada = tradable ? await adaPrice(network).catch(() => null) : null;
  const canAct = signer || (role === "overseer" && !!g.allowChange && g.tokenStep === "allow");
  const canEdit = signer && (!token || !token.seeded);
  const edit = canEdit && (!token || (await searchParams).edit === "1");
  const props = {
    network,
    slug,
    g,
    you: viewer?.keyHash ?? null,
    signer,
    overseer: role === "overseer",
    members: view.members,
    threshold: view.threshold,
    account: view.name,
    base,
    fees: { seed: lastFeeOf(network, "launch-seed", ""), open: null, store: null },
  };
  const assigned = token?.holders.reduce((sum, h) => sum + BigInt(h.amount), 0n) ?? 0n;
  const title = edit ? (token ? "Edit token plan" : "Create a token") : published ? token?.name : "Token launch";
  const contacts = edit && viewer ? await openingContacts(viewer, network) : [];
  const done = g.steps.holders === "done";
  const manage = published && !edit && !!token?.unit && (signer || role === "overseer");
  const step = published
    ? done
      ? "Supply issued"
      : "Distribute tokens"
    : g.tokenStep === "mint"
      ? "Issue the supply"
      : g.tokenStep === "allow"
        ? "Update project rules"
        : "Reserve the token";
  return (
    <main className="product-page market-page launch-editor">
      {back}
      <div className="launch-title">
        <div>
          <small className="market-flag">
            {NETWORK[network].label} · {view.name}
          </small>
          <div className="flex items-center gap-3">
            {published&&token&&<ProjectMark name={token.name} logo={tokenImage(token.logo)} size={56}/>}
            <h1>{title}</h1>
          </div>
          <p>
            Manage the supply, see who holds it and track{" "}
            <Link className="underline" href={base + "/vesting"}>
              vesting and locks
            </Link>
            .
          </p>
          <p>
            {edit
              ? "Set the supply and initial allocation. You can introduce voting later."
              : published
                ? "Issued once · " + quantity(token!.inWallet, token!.decimals) + " " + token!.ticker + " in the project account"
                : "The account’s rules apply to every step."}
          </p>
          {manage && (
            <a className="manage-jump" href="#manage">
              Manage this token <ArrowRight size={15} />
            </a>
          )}
        </div>
        <Art name="launch" />
      </div>
      {tradable && !edit && active && token?.unit && (
        <div className="trade-layout">
          <Suspense fallback={<section className="trade-chart" role="status"><h2>Price</h2><p className="trade-fine">Reading the pool&apos;s history…</p></section>}>
            <PoolHistory network={network} unit={token.unit} ticker={token.ticker} decimals={token.decimals} />
          </Suspense>
          <TradePanel
            network={network}
            slug={slug}
            unit={token.unit}
            ticker={token.ticker}
            decimals={token.decimals}
            ada={String(active.ada)}
            tokens={String(active.tokens)}
            feeA={String(active.feeA)}
            feeB={String(active.feeB)}
            adaUsd={ada?.adaUsd ?? null}
          />
        </div>
      )}
      {published && token?.unit && !edit && !active && network !== "devnet" && (
        <section className="ledger-box mb-6">
          <h2>Not tradable yet</h2>
          <p>
            {token.ticker} has no Minswap pool yet, so nobody can buy or sell it here.{" "}
            {signer ? "Open the pool below to let people trade it." : "The project's signers open the pool from this page."}
          </p>
        </section>
      )}
      {published && token?.unit && !edit && (
        <Suspense
          fallback={
            <div className="ledger-box mb-6" role="status">
              Checking current token balances and unlocks…
            </div>
          }
        >
          <TokenSnapshot {...{ view, token, row, active }} />
        </Suspense>
      )}
      {manage && token?.unit && (
        <Suspense
          fallback={
            <div id="manage" className="ledger-box mb-6" role="status">
              Reading what holders check…
            </div>
          }
        >
          <TokenConsole network={network} view={view} row={row} token={{ ...token, unit: token.unit }} active={active} g={g} signer={signer} />
        </Suspense>
      )}
      {edit ? (
        <LaunchPlan {...{ network, slug, contacts }} initial={token} />
      ) : (!canAct && !published) || !token ? (
        <section className="ledger-box">
          <h2>Signer access</h2>
          <p>This account has no public token issue. Sign in with a project signer’s wallet to manage the launch.</p>
          <SignInButton className="mt-4" />
        </section>
      ) : (
        <div className="launch-layout">
          <div className="launch-main">
            {!!token.budgets?.length && (
              <section className="ledger-box stack">
                <h2>Allocation plan</h2>
                <p>Planned amounts at launch. Check current distribution and schedules before funding an allocation.</p>
                {token.budgets.map((b) => {
                  const vest = b.category === "team" || b.category === "investor";
                  const href = vest
                    ? base + "/vesting/new?asset=" + token.unit + "&allocation=" + b.category
                    : b.category === "pool"
                      ? "#pool"
                      : base + "/campaigns?new=1&allocation=" + b.category;
                  return (
                    <div className="browse-line" key={b.category}>
                      <div>
                        <strong>
                          {categories[b.category]} · {quantity(b.amount, token.decimals)} {token.ticker}
                        </strong>
                        {vest && (
                          <p>
                            {b.share}% at {b.cliff}, then linear to {b.end} · UTC
                          </p>
                        )}
                      </div>
                      {published && signer && view.mode !== "community" && (
                        <Link className="back-link" href={href}>
                          {vest ? "Review schedule" : b.category === "pool" ? "View pool" : "Review campaign"}
                        </Link>
                      )}
                    </div>
                  );
                })}
              </section>
            )}
            {!active && pool && viewer && token.unit && (
              <section id="pool" className="ledger-box stack">
                <h2>Minswap V2 · ADA / {token.ticker}</h2>
                {active === undefined ? (
                  <p>Pool data is unavailable. Refresh before creating a pair.</p>
                ) : draft ? (
                  <Link href={`/${network}/sign/${draft.id}`} className="back-link">
                    Check pool transaction
                  </Link>
                ) : !pool.ready ? (
                  <>
                    <p>
                      Allow this account to pay the factory and pool contracts and receive this pair’s LP tokens. This changes the list
                      of permitted destinations. Creating a pool requires a separate payment.
                    </p>
                    <details>
                      <summary>Check contract addresses</summary>
                      <p className="break-all">Factory · {pool.factoryAddress}</p>
                      <p className="break-all">Pool · {pool.poolAddress}</p>
                      <p className="break-all">LP · {pool.lpUnit}</p>
                    </details>
                    {view.pending.terms ? (
                      <Link className="back-link" href={base + "/people"}>
                        Check pending change
                      </Link>
                    ) : (
                      <PoolAccess view={view} you={viewer.keyHash} unit={token.unit} />
                    )}
                  </>
                ) : (
                  <PoolForm
                    planned={token.budgets?.find((b) => b.category === "pool")?.amount}
                    view={view}
                    you={viewer.keyHash}
                    unit={token.unit}
                    ticker={token.ticker}
                    decimals={token.decimals}
                    available={token.inWallet}
                  />
                )}
              </section>
            )}
            <section id="launch-step" className="ledger-box">
              <div className="browse-line">
                <h2>{step}</h2>
                {canEdit && (
                  <Link className="underline" href={base + "/launch?edit=1"}>
                    Edit plan
                  </Link>
                )}
              </div>
              <p>
                {token.name} · {token.ticker} · {token.decimals} decimal places
              </p>
              {token.description && <p>{token.description}</p>}
              {token.url && <p>Website · {token.url}</p>}
              {tokenImage(token.logo)&&<a className="text-blue" href={tokenImage(token.logo)!} target="_blank" rel="noreferrer">Token artwork ↗</a>}
              {token.unit && (
                <div className="token-ref">
                  <span>
                    Policy <code>{shortHash(token.unit.slice(0, 56))}</code>
                  </span>
                  <CopyButton text={token.unit.slice(0, 56)} what="policy ID" label="Copy policy" />
                </div>
              )}
              {published && g.mintItem && (
                <Link className="browse-account" href={"/" + network + "/sign/" + g.mintItem.id}>
                  Issuance receipt <ArrowUpRight size={16} />
                </Link>
              )}
              {(canAct || g.handoutItem?.state === "confirmed") && token.holders.length > 0 && (
                <details className="launch-recipients">
                  <summary>Initial recipients ({token.holders.length})</summary>
                  <ul>
                    {token.holders.map((h) => (
                      <li key={h.address}>
                        <div className="browse-line">
                          <span>{h.label || shortHash(h.address)}</span>
                          <strong>
                            {quantity(h.amount, token.decimals)} {token.ticker}
                          </strong>
                        </div>
                        <code>{h.address}</code>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {canAct && !published && (
                <div className="mt-6">
                  <TokenStep {...props} />
                </div>
              )}
              {published &&
                !done &&
                (signer ? (
                  <div className="mt-6">
                    <HoldersStep {...props} />
                  </div>
                ) : (
                  <p>The first distribution is awaiting approval.</p>
                ))}
              {published && done && g.handoutItem && (
                <Link className="browse-account" href={"/" + network + "/sign/" + g.handoutItem.id}>
                  Distribution receipt <ArrowUpRight size={16} />
                </Link>
              )}
            </section>
            {published && !manage && (
              <section className="ledger-box">
                <h2>More about {token.ticker}</h2>
                {[
                  ["/vesting", "Vesting & locks"],
                  ["/campaigns", "Reward campaigns"],
                  ...(view.mode === "community" ? [["/govern", "Governance"]] : []),
                  ["/proof", "Public proof"],
                ].map(([route, label]) => (
                  <Link key={route} className="browse-account" href={base + route}>
                    {label} <ArrowRight size={16} />
                  </Link>
                ))}
              </section>
            )}
          </div>
          <Allocation
            budgets={token.budgets}
            ticker={token.ticker}
            total={BigInt(token.supply)}
            decimals={token.decimals}
            assigned={assigned}
          />
        </div>
      )}
    </main>
  );
}

async function PoolHistory({ network, unit, ticker, decimals }: { network: Network; unit: string; ticker: string; decimals: number }) {
  const history = await poolHistory(network, unit);
  return <PoolChart network={network} points={history?.points ?? []} trades={history?.trades ?? []} ticker={ticker} decimals={decimals} />;
}
