import Link from "next/link";
import { ArrowLeft, ArrowUpRight, ChevronRight, Plus } from "lucide-react";
import { ProjectMark } from "@/components/app/shell";
import { Art } from "@/components/app/art";
import { IssueMembership, MemberWallet } from "@/components/app/membership";
import { ChangeSteps } from "@/components/app/change-steps";
import { CopyText } from "@/components/app/copy-text";
import { projectContext } from "@/lib/server/project";
import { membershipIndex, membershipView } from "@/lib/server/memberships";
import { changeView, openChange } from "@/lib/server/changes";
import { getPayment, listPayments } from "@/lib/server/payments";
import { proofPath } from "@/lib/wallet-report";
import { NETWORK } from "@/lib/networks";
import { memberInterval, moneyShort, shortHash } from "@/lib/format";

export const metadata = { title: "Memberships" };
const ada = (q: string | number | bigint) => moneyShort("lovelace", q).text;
export default async function Membership({ params, searchParams }: PageProps<"/[network]/[project]/membership">) {
  const { network: n, project: slug } = await params;
  const ctx = await projectContext(n, slug);
  const base = "/" + n + "/" + slug;
  const path = base + "/membership";
  if (ctx.kind !== "open")
    return (
      <main className="product-page">
        <section className="ledger-box">
          <h1>Memberships unavailable</h1>
          <p>{ctx.kind === "error" ? ctx.message : "This account hasn’t opened yet."}</p>
          <Link href={base} className="pill mt-4">
            View account
          </Link>
        </section>
      </main>
    );
  const { viewer, role, view } = ctx;
  const network = view.network;
  const search = await searchParams;
  const operator = role === "signer" && !!viewer;
  const create = operator && search.new === "1";
  const id = typeof search.season === "string" && !create ? search.season : "";
  const all = await membershipIndex(network, slug);
  const selected = all.find((s) => s.id === id);
  const pass = selected ? await membershipView(network, slug, id, viewer?.address ?? "").catch(() => null) : null;
  const change = pass?.stage === "allow" ? changeView(await openChange(network, slug), view) : null;
  // The season's opening receipt: its signing page for a season made here, else its transaction's
  // receipt in the Explorer (a season indexed from the chain has no signing page).
  const opened = pass && !/^[0-9a-f]{12}$/.test(id) ? await getPayment(network, id).catch(() => null) : null;
  const receiptHref = !pass ? null : /^[0-9a-f]{12}$/.test(id) ? "/" + network + "/sign/" + id : opened?.txHash ? proofPath(network, opened.txHash) : null;
  const pending = operator
    ? (await listPayments(network, slug)).filter(
        (p) => p.kind === "membership" && ["collecting", "ready", "sending"].includes(p.state),
      )
    : [];

  return (
    <main className="product-page benefits">
      <div className="reward-line trail">
        <Link href={id || create ? path : base + "/campaigns"}>
          <ArrowLeft size={16} />
          {id || create ? "Memberships" : "Campaigns"}
        </Link>
        <Link href={base}>
          <ProjectMark slug={view.slug} name={view.name} color={ctx.row.color} size={26} />
          {view.name} <ArrowUpRight size={14} />
        </Link>
      </div>
      <section className="reward-stage project-rewards">
        <div>
          <div className="reward-label">
            <span className="network-tag">{NETWORK[network].label}</span> · Membership
          </div>
          <h1>{create ? "New season" : (selected?.name ?? "Memberships")}</h1>
          {pass ? (
            <p>
              Deposit {ada(pass.terms.principal)} to earn up to {ada(pass.metrics.benefits)} over{" "}
              {memberInterval((pass.terms.interval * pass.terms.amounts.length) / 60000)}. Collect each reward, then request your
              deposit back. Payouts depend on available funds.
            </p>
          ) : (
            <p>Choose a season to see what you can earn, when it pays and how to get your deposit back.</p>
          )}
          {!create && !id && operator && (
            <div className="reward-tools">
              <Link className="pill primary" href={path + "?new=1"}>
                <Plus size={16} />
                New season
              </Link>
            </div>
          )}
        </div>
        <Art name="medal" />
      </section>
      {pending.map((item) => (
        <Link key={item.id} href={"/" + network + "/sign/" + item.id} className="ledger-box reward-line">
          <span>Awaiting approval · {item.reason}</span>
          <ChevronRight size={16} />
        </Link>
      ))}
      {!create && !id && (
        <section className="ledger-box">
          <h2>Membership seasons</h2>
          {all.map((s) => (
            <Link key={s.id} className="money-line" href={path + "?season=" + s.id}>
              <Art name="medal" className="size-11" />
              <span className="flex-1">
                {s.name}
                <small>
                  {s.steps} {s.steps === 1 ? "reward" : "rewards"}
                </small>
              </span>
              <strong>{ada(s.principal)} deposit</strong>
              <ChevronRight size={15} />
            </Link>
          ))}
          {!all.length && (
            <p>
              {operator
                ? "Create a season to set the deposit, rewards and term."
                : "There are no confirmed seasons for this account yet."}
            </p>
          )}
        </section>
      )}
      {id && !pass && (
        <section role="alert" className="ledger-box">
          <h2>Couldn’t verify this membership</h2>
          <p>
            Check the season and the network before signing.{" "}
            <Link href={path} className="underline">
              See all seasons
            </Link>
          </p>
        </section>
      )}
      {(pass || create) && (
        <div className="campaign-layout">
          <div className="inbox-stack">
            {change && change.s !== "in-force" && (operator || role === "overseer") ? (
              <section className="ledger-box">
                <h2>
                  {change.purpose?.kind === "membership" && change.purpose.season === id
                    ? "Approve this reward fund"
                    : "Another rule change is pending"}
                </h2>
                <p className="mb-5">{change.what}</p>
                <ChangeSteps
                  network={network}
                  slug={slug}
                  change={change}
                  you={viewer?.keyHash ?? null}
                  overseer={role === "overseer"}
                />
              </section>
            ) : operator && (!pass || pass.stage !== "live") ? (
              <IssueMembership
                key={id + (pass?.stage ?? "new")}
                {...{ network, slug, pass }}
                me={viewer.keyHash}
                members={view.members}
                noticeMs={view.noticeMs}
                threshold={view.threshold}
              />
            ) : pass ? (
              <MemberWallet {...{ network, slug, pass }} signedIn={!!viewer} />
            ) : null}
          </div>
          <aside className="ledger-box review-claim">
            {pass ? (
              <>
                <h2>How it works</h2>
                <div className="tx-item">
                  Deposit <strong>{ada(pass.terms.principal)}</strong>
                </div>
                <div className="tx-item">
                  Reward per {memberInterval(pass.terms.interval / 60000).replace(/^1 /, "")}{" "}
                  <strong>{ada(pass.terms.amounts[0])}</strong>
                </div>
                <div className="tx-item">
                  Rewards <strong>{pass.terms.amounts.length}</strong>
                </div>
                <div className="tx-item">
                  Joined through Yakusoku <strong>{pass.metrics.members}</strong>
                </div>
                <h3 className="mt-6 font-medium">Funds for members</h3>
                <p>
                  {ada(pass.metrics.available)} available now
                  {pass.metrics.outstanding && pass.metrics.outstanding !== "0"
                    ? " against " + ada(pass.metrics.outstanding) + " in deposits and promised rewards."
                    : "."}
                </p>
                {pass.metrics.percent !== null && (
                  <>
                    <progress
                      aria-label="Estimated coverage"
                      className="member-progress"
                      value={Math.min(100, pass.metrics.percent)}
                      max={100}
                    />
                    <p>{pass.metrics.percent}% estimated coverage</p>
                  </>
                )}
                <p>
                  Based on joins and redemptions confirmed here. Activity elsewhere may change the amount owed. Other members can
                  redeem first. Network fees apply.
                </p>
                {!!pass.metrics.leaders.length && (
                  <>
                    <h3 className="mt-6 font-medium">Most rewards collected</h3>
                    {pass.metrics.leaders.map((leader, i) => (
                      <div className="tx-item" key={i}>
                        {i + 1}. {leader.label}
                        <strong>{ada(leader.value)}</strong>
                      </div>
                    ))}
                  </>
                )}
                <details className="mt-5">
                  <summary className="cursor-pointer text-sm">Verify membership policy</summary>
                  <CopyText text={pass.terms.policy} label={shortHash(pass.terms.policy)} />
                </details>
                {receiptHref && (
                  <Link href={receiptHref} prefetch={false} className="fund-link">
                    Opening receipt <ArrowUpRight size={16} />
                  </Link>
                )}
              </>
            ) : (
              <>
                <Art name="safe" />
                <h2>Before members join</h2>
                <p>
                  Account signers approve the terms. Publish the rules, register the policy and add reward funds.{" "}
                  {view.ref.settings.payees
                    ? "This account also needs to approve the reward fund as a payee." +
                      (view.noticeMs
                        ? " Allow " + memberInterval(view.noticeMs / 60000) + " for notice after the signing window closes."
                        : "")
                    : ""}
                </p>
                <p>
                  The issuer’s wallet pays the setup fees and locks ADA with the reference scripts. The account funds the reward
                  budget.
                </p>
              </>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
