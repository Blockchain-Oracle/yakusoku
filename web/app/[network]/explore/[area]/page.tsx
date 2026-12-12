import { RewardDirectory } from "@/components/app/rewards";
import { and, eq, desc, count } from "drizzle-orm";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Art } from "@/components/app/art";
import { InboxPage } from "@/components/app/inbox";
import { addressProblem, decodeAddress } from "@/lib/address";
import { getDb } from "@/lib/db";
import { payments } from "@/lib/db/schema";
import { day, quantity, shortHash } from "@/lib/format";
import { isNetwork, NETWORK } from "@/lib/networks";
import { sections } from "@/lib/product-nav";
import { allProjects } from "@/lib/server/accounts";
import { chosenName, viewer } from "@/lib/server/auth";
import { availability } from "@/lib/server/chain";
import { governOf } from "@/lib/server/govern";
import { publishedSeasons } from "@/lib/server/memberships";
import { portfolio } from "@/lib/server/portfolio";

type Props = PageProps<"/[network]/explore/[area]">;
export async function generateMetadata({ params }: Props) {
  const { area } = await params;
  return { title: sections.find((s) => s.key === area)?.name ?? "Explore" };
}
export default async function Explore({ params, searchParams }: Props) {
  const { network, area } = await params;
  const section = sections.find((s) => s.key === area);
  if (!section || !isNetwork(network) || !availability(network).open || area === "treasury") notFound();
  const v = await viewer();
  const me = v?.network === network ? v : null;
  const base = "/" + network;
  if (area === "wallet" || area === "rewards") {
    const raw = (await searchParams).address;
    const watch = typeof raw === "string";
    const address = watch ? raw.trim() : (me?.address ?? "");
    const problem = watch ? addressProblem(address, network, { key: true }) : null;
    const key = problem ? null : decodeAddress(address)?.paymentHash;
    const data = key ? await portfolio(network, key, !watch && me?.keyHash === key, address) : null;
    if (area === "wallet")
      return (
        <InboxPage
          key={address + String(watch)}
          {...{ network, address, watch, data, problem }}
          name={me ? (chosenName(me) ?? me.wallet ?? "") : ""}
        />
      );
    const { db } = await getDb();
    const [accounts, counts, published] = await Promise.all([

      allProjects(network),
      db
        .select({ slug: payments.project, total: count() })
        .from(payments)
        .where(and(eq(payments.network, network), eq(payments.kind, "campaign"), eq(payments.state, "confirmed")))
        .groupBy(payments.project),
      publishedSeasons(network),
    ]);
    const funding = new Map(counts.map((p) => [p.slug, p.total]));
    const projects = accounts
      .filter((p) => p.state === "open")
      .map((row) => ({
        name: row.name,
        slug: row.slug,
        color: row.color,
        count: funding.get(row.slug) ?? 0,
        signer: !!me && (row.people as Record<string, { role: string }>)?.[me.keyHash]?.role === "signer",
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const seasons=published.flatMap(({slug,id,name})=>{
      const account=projects.find(p=>p.slug===slug);
      return account?[{slug,id,name,account:account.name}]:[];
    });
    return <RewardDirectory seasons={seasons} key={address} signedIn={!!me} {...{ network, address, watch, problem, data, projects }} />;
  }
  const { db } = await getDb();
  const projects = (await allProjects(network)).filter((row) => row.state === "open");
  const settled = await db
    .select({
      id: payments.id,
      slug: payments.project,
      kind: payments.kind,
      number: payments.number,
      hash: payments.txHash,
      at: payments.confirmedAt,
    })
    .from(payments)
    .where(and(eq(payments.network, network), eq(payments.state, "confirmed")))
    .orderBy(desc(payments.confirmedAt));
  const launch = area === "launch",
    proof = area === "proof";
  const text = launch
    ? "Create a fixed supply, review the policy and follow the tokens into the project account."
    : proof
      ? "Trace confirmed payments and verify the rules behind each account."
      : "Read proposals, follow the count and see what each vote put into effect.";
  return (
    <main className={"product-page" + (launch ? " market-page" : "")}>
      <div className="place-intro">
        <div>
          <h1>{section.name}</h1>
          <p>{text}</p>
          <Link href={base + (proof ? "/home" : launch ? "/new?start=solo" : "/new")} className="connect-wallet">
            {proof ? "Open accounts" : launch ? "Start on your own" : "Open an account"} <ArrowUpRight size={16} />
          </Link>
        </div>
        <Art name={section.art} />
      </div>
      <section className="ledger-box">
        <h2>{launch ? "Project tokens" : proof ? "Public accounts" : "Project decisions"}</h2>
        {!projects.length && <p>No accounts have opened on this {NETWORK[network].label} server yet.</p>}
        {projects.map((row) => {
          const { token, proposals, dao } = governOf(row);
          const minted = settled.find((r) => r.slug === row.slug && r.kind === "launch");
          const isSigner = !!me && (row.people as Record<string, { role: string }>)?.[me.keyHash]?.role === "signer";
          const target = base + "/" + row.slug;
          return (
            <div key={row.slug} className="project-entry">
              <Link className="money-line" href={target + (proof ? "/proof" : "/govern")}>
                <span className="min-w-0 flex-1">
                  <b>{row.name}</b>
                  <small>
                    {proof
                      ? "/" + row.slug
                      : launch
                        ? minted && token
                          ? token.terms.name + " · " + token.terms.ticker
                          : isSigner
                            ? "Set up a token"
                            : "No confirmed issue"
                        : dao
                          ? "Community governance"
                          : "Account rules"}
                  </small>
                </span>
                <strong>
                  {proof
                    ? "Check rules"
                    : launch
                      ? minted && token
                        ? quantity(token.terms.supply, token.terms.decimals) + " " + token.terms.ticker
                        : "View project"
                      : "Open governance"}
                </strong>
                <ChevronRight size={16} />
              </Link>
              {launch && minted && token && (
                <Link className="block break-all pb-4 font-mono text-xs underline" href={base + "/sign/" + minted.id}>
                  Issuance · {minted.hash}
                </Link>
              )}
              {area === "governance" &&
                Object.entries(proposals ?? {}).map(([id, p]) => (
                  <Link key={id} href={target + "/govern/" + id} className="money-line">
                    <Art name="vote" className="size-10" />
                    <b className="flex-1">{p.title}</b>
                    <span>{p.ended?.how ?? "View proposal"}</span>
                    <ArrowUpRight size={15} />
                  </Link>
                ))}
            </div>
          );
        })}
      </section>
      {proof && (
        <section className="ledger-box">
          <h2>Confirmed transactions</h2>
          {!settled.length && <p>No confirmed account transactions recorded here yet.</p>}
          {settled.map((r) => (
            <Link key={r.id} className="money-line" href={base + "/sign/" + r.id}>
              <span className="flex-1">
                <b>
                  {r.slug} · {r.kind} #{r.number}
                </b>
                <small>{r.at && day(r.at, { year: true })}</small>
              </span>
              <code>{shortHash(r.hash)}</code>
              <ChevronRight size={15} />
            </Link>
          ))}
        </section>
      )}
    </main>
  );
}
