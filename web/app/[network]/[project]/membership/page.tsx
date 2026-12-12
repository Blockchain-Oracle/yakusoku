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
import { listPayments } from "@/lib/server/payments";
import { NETWORK } from "@/lib/networks";
import { memberInterval, money, shortHash } from "@/lib/format";

export const metadata = { title: "Memberships" };
const ada = (q: string | number | bigint) => money("lovelace", q).text;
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
  const pending = operator
    ? (await listPayments(network, slug)).filter((p) => p.kind === "membership" && ["collecting", "ready", "sending"].includes(p.state))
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
              {ada(pass.terms.principal)} deposit · {pass.terms.amounts.length} {pass.terms.amounts.length === 1 ? "reward" : "rewards"}
            </p>
          ) : (
            <p>Collect rewards in steps and redeem your deposit at the end.</p>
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
              {operator ? "Create a season to set the deposit, rewards and term." : "There are no confirmed seasons for this account yet."}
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
                    ? "Approve this vault"
                    : "Another rule change is pending"}
                </h2>
                <p className="mb-5">{change.what}</p>
                <ChangeSteps network={network} slug={slug} change={change} you={viewer?.keyHash ?? null} overseer={role === "overseer"} />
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
                <h2>Season terms</h2>
                <div className="tx-item">
                  Deposit <strong>{ada(pass.terms.principal)}</strong>
                </div>
                <div className="tx-item">
                  Reward per step <strong>{ada(pass.terms.amounts[0])}</strong>
                </div>
                <div className="tx-item">
                  Step length <strong>{memberInterval(pass.terms.interval / 60000)}</strong>
                </div>
                <div className="tx-item">
                  Vault balance <strong>{ada(pass.vaults.reduce((sum, v) => sum + BigInt(v.balance), 0n))}</strong>
                </div>
                <div className="tx-item">
                  Policy <CopyText text={pass.terms.policy} label={shortHash(pass.terms.policy)} />
                </div>
                <p>Each reward and deposit voucher must be redeemed from a funded vault. The balance can change as other members redeem.</p>
                <Link href={"/" + network + "/sign/" + id} className="fund-link">
                  Opening receipt <ArrowUpRight size={16} />
                </Link>
              </>
            ) : (
              <>
                <Art name="safe" />
                <h2>Before members join</h2>
                <p>
                  Account signers approve the terms. Publish the rules, register the policy and fund the vault.{" "}
                  {view.ref.settings.payees
                    ? "This account also needs to approve the vault as a payee." +
                      (view.noticeMs ? " Allow " + memberInterval(view.noticeMs / 60000) + " for notice after the signing window closes." : "")
                    : ""}
                </p>
                <p>
                  The issuer’s wallet pays the setup fees and locks ADA with the reference scripts. The account funds the reward budget.
                </p>
              </>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
