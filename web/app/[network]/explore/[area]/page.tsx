import {earn} from "@/lib/server/earn";
import { RewardDirectory } from "@/components/app/rewards";
import { and, eq, count } from "drizzle-orm";
import { Places } from "@/components/app/discover/places";
import { notFound } from "next/navigation";
import { InboxPage } from "@/components/app/inbox";
import { addressProblem, decodeAddress } from "@/lib/address";
import { getDb } from "@/lib/db";
import { payments } from "@/lib/db/schema";
import { isNetwork } from "@/lib/networks";
import { sections } from "@/lib/product-nav";
import { allProjects } from "@/lib/server/accounts";
import { chosenName, viewer } from "@/lib/server/auth";
import { availability } from "@/lib/server/chain";
import { publishedSeasons } from "@/lib/server/memberships";
import { portfolio } from "@/lib/server/portfolio";

type Props = PageProps<"/[network]/explore/[area]">;
export async function generateMetadata({ params }: Props) {
  const { network, area } = await params;
  return {
    title: sections.find((s) => s.key === area)?.name ?? "Explore",
    ...(area === "wallet" && isNetwork(network) ? {
      manifest: "/" + network + "/explore/wallet/manifest.webmanifest",
      icons: { apple: "/wallet-192.png" },
    } : {}),
  };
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
    // Started now, awaited where it's needed: Rewards reads its offers alongside it.
    const dataP = key ? portfolio(network, key, !watch && me?.keyHash === key, address, area) : Promise.resolve(null);
    dataP.catch(() => {});
    if (area === "wallet") {
      const data = await dataP;
      return (
        <InboxPage
          key={address + String(watch)}
          documents={!watch && !!me && (await searchParams).view === "documents"}
          {...{ network, address, watch, data, problem }}
          name={me ? (chosenName(me) ?? me.wallet ?? "") : ""}
        />
      );
    }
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
        logo: row.logo,
        slug: row.slug,
        color: row.color,
        count: funding.get(row.slug) ?? 0,
        signer: !!me && (row.people as Record<string, { role: string }>)?.[me.keyHash]?.role === "signer",
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    const seasons = published.flatMap(({ slug, id, name }) => {
      const account = projects.find((p) => p.slug === slug);
      return account ? [{ slug, id, name, account: account.name }] : [];
    });
    const [offers, data] = await Promise.all([earn(network,accounts,funding,seasons,watch&&!problem?address:"",key&&!watch?address:""), dataP]);
    return <RewardDirectory offers={offers} seasons={seasons} key={address} signedIn={!!me} {...{ network, address, watch, problem, data, projects }} />;
  }
  return <Places network={network} area={area} viewer={me?.keyHash} params={await searchParams} />;
}
