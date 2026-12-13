import Link from "next/link";
import { Suspense } from "react";
import { Plus, Vote, LockKeyhole, ArrowUpRight, UsersRound } from "lucide-react";
import { Art, Cardano } from "../art";
import { NETWORK, type Network } from "@/lib/networks";
import { decisions, directory, issues, publicRecords } from "@/lib/server/discovery";
import { marketPools } from "@/lib/server/public-feeds";
import { council } from "@/lib/server/cardano-actions";
import { NetworkDecisions } from "./network-decisions";
import { Landscape, Terrain } from "./scenery";
import { ChooseProject, Issues, Pools } from "./market";
import { CheckReceipt, Receipt } from "./proof";
import { Motions, Records } from "./forum";
import { Directory } from "./tools";
import { DaoDirectory } from "./dao-directory";
import { governanceView } from "@/lib/mainnet-daos";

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
async function NetworkActions({ network }: { network: Network }) {
  const net=network==="devnet"?"preprod":network;
  return <NetworkDecisions network={network} data={await council(net)} />;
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
  if (area === "launch") return <Launch network={network} view={view} projects={await directory(network, viewer)} />;
  if (area === "proof") {
    const projects = await directory(network, viewer);
    const { accounts } = projects;
    return (
      <main className="product-page">
        <CheckReceipt network={network} />
        <div className="forum-body">
          <Records network={network} accounts={accounts} items={await publicRecords(network,projects)} />
          <Directory accounts={accounts} title="Account rules" network={network} path="proof" />
        </div>
      </main>
    );
  }
  const mode = governanceView(network, view);
  const projects = mode === "projects" ? await directory(network, viewer) : null;
  const net = network === "mainnet" ? "mainnet" : "preprod";
  const path = "/" + network + "/explore/governance";
  return (
    <main className="product-page forum-page">
      <Landscape />
      <section className="forum-header">
        <div className="browse-line">
          <div className="forum-badge" aria-hidden="true">{mode === "daos" ? <UsersRound /> : projects ? <Vote /> : <Cardano />}</div>
          <nav className="wallet-switch" aria-label="Governance views">
            <Link href={path} aria-current={mode === "cardano" ? "page" : undefined}>Cardano</Link>
            <Link href={path + "?view=projects"} aria-current={mode === "projects" ? "page" : undefined}>Projects</Link>
            {network === "mainnet" && (
              <Link href={path + "?view=daos"} aria-current={mode === "daos" ? "page" : undefined}>DAOs</Link>
            )}
          </nav>
        </div>
        <div className="browse-line">
          <div>
            <h1>{mode === "daos" ? "Cardano DAOs" : projects ? "Community governance" : "Cardano governance"}</h1>
            <p>
              {mode === "daos"
                ? "Mainnet · Each DAO hosts its own discussions and voting. Links open on external sites."
                : projects
                  ? NETWORK[network].label + " · Decisions by Yakusoku project token holders"
                  : (net === "preprod" ? "Preprod" : "Mainnet") + " · Network proposals and votes"}
            </p>
          </div>
          {projects && (
            <Link href={"/" + network + "/new"} className="connect-wallet">
              <Plus size={16} />
              Open an account
            </Link>
          )}
        </div>
      </section>
      <div className={projects ? "forum-body" : "forum-body chain-board"} key={mode}>
        {mode === "daos" ? <DaoDirectory /> : (
          <Suspense fallback={<Loading text="Reading proposals" />}>
            {projects ? <DaoActions network={network} projects={projects} /> : <NetworkActions network={network} />}
          </Suspense>
        )}
        {projects && <Directory accounts={projects.accounts.filter(a => a.dao)} title="Project governance" network={network} path="govern" />}
      </div>
    </main>
  );
}
