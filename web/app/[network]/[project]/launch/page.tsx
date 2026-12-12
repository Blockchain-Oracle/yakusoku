import Link from "next/link";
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
  if (ctx.kind !== "open")
    return (
      <main className="product-page market-page launch-editor">
        {back}
        <h1>Token setup unavailable</h1>
        <p>{ctx.kind === "error" ? ctx.message : "This project must be open to issue a token."}</p>
      </main>
    );
  const { view, row, viewer, role } = ctx;
  await freshPayments(network, slug);
  const [items, { loaded }] = await Promise.all([listPayments(network, slug), loadProject(row)]);
  const g = await governView(network, row, loaded, view, items);
  const signer = role === "signer",
    token = g.token;
  const published = g.tokenStep === "done";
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
          <h1>{title}</h1><p>Manage the supply, see who holds it and track <Link className="underline" href={base+"/vesting"}>vesting and locks</Link>.</p>
          <p>
            {edit
              ? "Set the supply and initial allocation. You can introduce voting later."
              : published
                ? "Issued once · " + quantity(token!.inWallet, token!.decimals) + " " + token!.ticker + " in the project account"
                : "The account’s rules apply to every step."}
          </p>
        </div>
        <Art name="launch" />
      </div>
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
            <section className="ledger-box">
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
              {token.logo && <p>Logo · {token.logo}</p>}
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
                          <span>{shortHash(h.address)}</span>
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
            {published && (
              <section className="ledger-box">
                <h2>Project tools</h2>
                {signer && view.mode !== "community" && token.unit && BigInt(token.inWallet) > 0n && (
                  <><Link className="browse-account" href={base + "/pay/new?asset=" + encodeURIComponent(token.unit)}>
                    Send {token.ticker} <ArrowRight size={16} />
                  </Link>
                  <Link className="browse-account" href={base+"/vesting/new?asset="+encodeURIComponent(token.unit)}>
                    Schedule {token.ticker} <ArrowRight size={16} />
                  </Link></>
                )}
                {[
                  ["/vesting", "Vesting & locks"],
                  ["/campaigns", "Reward campaigns"],
                  ["/govern", "Governance"],
                  ["/proof", "Public proof"],
                ].map(([route, label]) => (
                  <Link key={route} className="browse-account" href={base + route}>
                    {label} <ArrowRight size={16} />
                  </Link>
                ))}
              </section>
            )}
          </div>
          <Allocation ticker={token.ticker} total={BigInt(token.supply)} decimals={token.decimals} assigned={assigned} />
        </div>
      )}
    </main>
  );
}
