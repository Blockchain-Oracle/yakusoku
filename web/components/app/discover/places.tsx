import Link from "next/link";
import { Suspense } from "react";
import { Plus, Vote, LockKeyhole, ArrowUpRight } from "lucide-react";
import { Art, Cardano } from "../art";
import { NETWORK, type Network } from "@/lib/networks";
import { decisions, directory, issues, publicRecords } from "@/lib/server/discovery";
import { marketPools, council } from "@/lib/server/public-feeds";
import { Landscape, Terrain } from "./scenery";
import { ChooseProject, Issues, Pools } from "./market";
import { CheckReceipt, Receipt } from "./proof";
import { Motions, NetworkDecisions, Records } from "./forum";
import { Directory } from "./tools";

type Projects = Awaited<ReturnType<typeof directory>>;
function Loading({ text }: { text: string }) {
  return (
    <div className="browse-wait" role="status">
      <span>{text}</span>
      <i />
      <i />
      <i />
    </div>
  );
}
async function Prices() {
  return <Pools {...await marketPools()} />;
}
async function NetworkActions({ net }: { net: "preprod" | "mainnet" }) {
  return <NetworkDecisions data={await council(net)} />;
}
async function DaoActions({ network, projects }: { network: Network; projects: Projects }) {
  return <Motions network={network} {...await decisions(network, projects)} />;
}
async function Launch({ network, view, projects }: { network: Network; view: string; projects: Projects }) {
  const { issued, plans } = await issues(network, projects);
  const path = "/" + network + "/explore/launch";
  const mode = ["pools", "locks", "projects"].includes(view) ? view : "issued";
  const available = projects.accounts.filter((a) => !issued.some((i) => i.project.slug === a.slug));
  return (
    <main className="product-page market-page">
      <section className="launch-stage">
        <Terrain />
        <Art name="launch" />
        <small className="market-flag">Cardano native assets · {NETWORK[network].label}</small>
        <h1>Token launchpad</h1>
        <p>Set a fixed supply. Choose who receives it. Schedule your team’s unlocks.</p>
        <div className="issue-links">
          <Link className="connect-wallet" href={"/" + network + "/new?start=solo"}>
            <Plus size={17} />
            Start on your own
          </Link>
          <Link className="pill" href={path + "?view=projects#tokens"}>
            Use a project <ArrowUpRight size={16} />
          </Link>
        </div>
      </section>
      <div className="market-menu" id="tokens">
        <nav aria-label="Launchpad views">
          {[
            ["issued", "Tokens"],
            ["projects", "Projects"],
            ["pools", "Mainnet pools"],
            ["locks", "Vesting & locks"],
          ].map(([v, label]) => (
            <Link key={v} aria-current={v === mode ? "page" : undefined} href={path + "?view=" + v + "#tokens"} scroll={false}>
              {v === "locks" && <LockKeyhole size={15} />}
              {label}
              {v === "projects" && !!plans.length && " · " + plans.length}
            </Link>
          ))}
        </nav>
      </div>
      <section className="market-data" key={mode}>
        {mode === "issued" ? (
          <Issues network={network} issued={issued} />
        ) : mode === "pools" ? (
          <Suspense fallback={<Loading text="Checking ADA pools" />}>
            <Prices />
          </Suspense>
        ) : (
          <ChooseProject
            network={network}
            plans={plans}
            locks={mode === "locks"}
            accounts={mode === "locks" ? projects.accounts : available}
          />
        )}
      </section>
    </main>
  );
}
export async function Places({
  network,
  area,
  viewer,
  params,
}: {
  network: Network;
  area: string;
  viewer?: string;
  params: Record<string, string | string[] | undefined>;
}) {
  const view = typeof params.view === "string" ? params.view : "";
  if (area === "proof" && typeof params.receipt === "string") return <Receipt network={network} input={params.receipt} />;
  const projects = await directory(network, viewer);
  if (area === "launch") return <Launch network={network} view={view} projects={projects} />;
  const { accounts } = projects;
  if (area === "proof")
    return (
      <main className="product-page">
        <CheckReceipt network={network} />
        <div className="forum-body">
          <Records network={network} accounts={accounts} items={await publicRecords(network)} />
          <Directory accounts={accounts} title="Account rules" network={network} path="proof" />
        </div>
      </main>
    );
  const chain = view === "cardano";
  const net = network === "preprod" ? "preprod" : "mainnet";
  const path = "/" + network + "/explore/governance";
  const ordered = [...accounts].sort((a, b) => Number(b.dao) - Number(a.dao));
  return (
    <main className="product-page forum-page">
      <Landscape />
      <section className="forum-header">
        <div className="browse-line">
          <div className="forum-badge">{chain ? <Cardano /> : <Vote />}</div>
          <nav className="wallet-switch" aria-label="Governance views">
            <Link href={path} aria-current={!chain ? "page" : undefined} aria-pressed={!chain}>
              Projects
            </Link>
            <Link href={path + "?view=cardano"} aria-current={chain ? "page" : undefined} aria-pressed={chain}>
              Cardano
            </Link>
          </nav>
        </div>
        <div className="browse-line">
          <div>
            <h1>{chain ? "Cardano governance" : "Community governance"}</h1>
            <p>
              {chain
                ? (net === "preprod" ? "Preprod" : "Mainnet") + " · Recent network actions · Read only"
                : NETWORK[network].label + " · Decisions by project token holders"}
            </p>
          </div>
          {!chain && (
            <Link href={"/" + network + "/new"} className="connect-wallet">
              <Plus size={16} />
              Open an account
            </Link>
          )}
        </div>
      </section>
      <div className="forum-body" key={view}>
        <Suspense fallback={<Loading text="Reading proposals" />}>
          {chain ? <NetworkActions net={net} /> : <DaoActions network={network} projects={projects} />}
        </Suspense>
        <Directory accounts={ordered} title="Project governance" network={network} path="govern" />
      </div>
    </main>
  );
}
