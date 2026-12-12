import Link from "next/link";
import { notFound } from "next/navigation";
import { cardanoDetail } from "@/lib/server/cardano-actions";
import { isNetwork } from "@/lib/networks";
import { Refresh } from "@/components/app/discover/tools";
import { Proposal } from "./proposal";

export const metadata = { title: "Cardano proposal" };
export default async function Action({ params }: PageProps<"/[network]/explore/[area]/[action]">) {
  const { area, network, action } = await params;
  if (area !== "governance" || !isNetwork(network) || !/^gov_action1[a-z0-9]{55,65}$/.test(action)) notFound();
  const data = await cardanoDetail(network === "mainnet" ? "mainnet" : "preprod", action).catch(() => null);
  if (!data)
    return (
      <main className="product-page">
        <Link href={"/" + network + "/explore/governance"} className="back-link">
          All proposals
        </Link>
        <div className="browse-empty">
          This action couldn’t be loaded on this network. <Refresh />
        </div>
      </main>
    );
  return <Proposal data={data} network={network} key={action} />;
}
