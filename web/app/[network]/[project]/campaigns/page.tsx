import {governOf} from "@/lib/server/govern";
import { openingContacts } from "@/lib/server/opening";
import Link from "next/link";
import { ArrowLeft, Plus, ArrowUpRight } from "lucide-react";
import { addressProblem, shortAddress } from "@/lib/address";
import { projectContext } from "@/lib/server/project";
import { campaignView } from "@/lib/server/campaigns";
import { CampaignBuilder, ClaimList } from "@/components/app/campaigns";
import { ProjectMark } from "@/components/app/shell";
import { AddressLookup } from "@/components/app/rewards";
import { Art } from "@/components/app/art";
import { SignInButton } from "@/components/app/ctas";
import { NETWORK } from "@/lib/networks";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { payments } from "@/lib/db/schema";
import type { Campaign } from "@/lib/server/campaigns";
import type { Network } from "@/lib/networks";
import type { CampaignFunding } from "@/components/app/campaigns";
export const metadata = { title: "Reward campaigns" };

/** Each funded campaign's transaction and the list it published, for its receipt panel (W09). */
async function fundingOf(network: Network, slug: string): Promise<Record<string, CampaignFunding>> {
  const { db } = await getDb();
  const rows = await db
    .select({ id: payments.id, hash: payments.txHash, detail: payments.detail })
    .from(payments)
    .where(and(eq(payments.network, network), eq(payments.project, slug), eq(payments.kind, "campaign"), eq(payments.state, "confirmed")));
  return Object.fromEntries(
    rows.flatMap((row) => {
      const c = (row.detail as { campaign?: Campaign } | null)?.campaign;
      return c ? [[row.id, { hash: row.hash || null, root: c.root, entries: c.entries }] as const] : [];
    }),
  );
}

export default async function Campaigns({ params, searchParams }: PageProps<"/[network]/[project]/campaigns">) {
  const { network: n, project: slug } = await params;
  const ctx = await projectContext(n, slug);
  if (ctx.kind !== "open")
    return (
      <main className="product-page">
        <section className="ledger-box">
          <h1>Campaigns unavailable</h1>
          <p>{ctx.kind === "error" ? ctx.message : "The account needs to finish opening before it can fund rewards."}</p>
          <Link className="pill mt-4" href={"/" + n + "/" + slug}>
            View account
          </Link>
        </section>
      </main>
    );
  const { view, viewer, role } = ctx;
  const network = view.network;
  const base = "/" + network + "/" + slug + "/campaigns";
  const search = await searchParams;
  const address = typeof search.address === "string" ? search.address.trim() : (viewer?.address ?? "");
  const problem = address ? addressProblem(address, network, { key: true }) : null;
  const operator = role === "signer" && !!viewer;
  const token=governOf(ctx.row).token;
  const budget=token?.budgets?.find(b=>(b.category==="airdrop"||b.category==="campaign")&&b.category===search.allocation);
  const planned=token?.unit&&budget?{unit:token.unit,label:budget.category==="airdrop"?"Airdrop":"Campaign",amount:budget.amount}:undefined;
  const create = search.new === "1" && operator;
  const data = await campaignView(
    network,
    slug,
    problem ? "" : address,
    typeof search.address !== "string" && viewer?.address === address,
  ).catch((e) => ({
    error:
      e instanceof Error && e.message.startsWith("This account uses")
        ? e.message
        : "Couldn’t verify campaign balances. Try the network again in a moment.",
  }));
  const watch = typeof search.address === "string";
  const all = "/" + network + "/explore/rewards";
  return (
    <main className="product-page benefits">
      <div className="reward-line trail">
        <Link href={create ? base : all + (watch && !problem ? "?address=" + encodeURIComponent(address) : "")}>
          <ArrowLeft size={16} />
          {create ? "Campaigns" : "All rewards"}
        </Link>
        <Link href={"/" + network + "/" + slug}>
          <ProjectMark slug={view.slug} name={view.name} color={ctx.row.color} size={26} />
          {view.name} <ArrowUpRight size={14} />
        </Link>
      </div>
      <section className="reward-stage project-rewards">
        <div>
          <div className="reward-label">
            <span className="network-tag">{NETWORK[network].label}</span>
            {create
              ? "· Signer"
              : watch && !problem
                ? "· Read only · " + shortAddress(address)
                : viewer
                  ? "· " + shortAddress(viewer.address)
                  : "· Public view"}
          </div>
          <h1>{create ? "Fund a campaign" : "Reward campaigns"}</h1>{!create && <p>See what you can earn from campaigns, airdrops and <Link className="underline" href={"/"+network+"/"+slug+"/membership"}>membership</Link>.</p>}
          {create ? (
            <p>Set the budget, publish the recipient list and choose when claims close.</p>
          ) : (
            <div className="reward-tools">
              {!viewer && <SignInButton label="Check my wallet" />}
              {viewer && watch && (
                <Link className="pill primary" href={base}>
                  My rewards
                </Link>
              )}
              {!watch && operator && !("error" in data) && (
                <Link href={base + "?new=1"} className="pill primary">
                  <Plus size={16} />
                  New campaign
                </Link>
              )}
              <Link className="pill" href={"/" + network + "/" + slug + "/membership"}>
                Memberships
              </Link>
              <AddressLookup path={base} {...{ network, address, watch, problem }} />
            </div>
          )}
        </div>
        <Art name={create ? "medal" : "gift"} />
      </section>
      {problem && !create && (
        <div className="ledger-box" role="alert">
          {problem}{" "}
          <Link href={base} className="underline">
            Clear address
          </Link>
        </div>
      )}
      {search.new === "1" && !operator && (
        <div role="status" className="ledger-box">
          Sign in with an account signer’s wallet to fund a campaign.
        </div>
      )}
      {"error" in data ? (
        <div className="ledger-box" role="alert">
          {data.error}{" "}
          <Link href={base + (create ? "?new=1" : watch ? "?address=" + encodeURIComponent(address) : "")} className="underline">
            Reload
          </Link>
        </div>
      ) : create ? (
        <CampaignBuilder
          key={network + slug + viewer.keyHash+String(search.allocation)} planned={planned}
          contacts={await openingContacts(viewer, network).catch(() => [])}
          network={network}
          slug={slug}
          ready={data.ready}
          me={viewer.keyHash}
          members={view.members}
          overseers={view.overseers}
          threshold={view.threshold}
          balances={view.balances}
          tokens={view.tokens}
        />
      ) : (
        <ClaimList
          key={address}
          funding={await fundingOf(network, slug).catch(() => ({}))}
          network={network}
          slug={slug}
          address={problem ? "" : address}
          mine={!watch && !!viewer && viewer.address === address}
          campaigns={data.campaigns}
        />
      )}
    </main>
  );
}
