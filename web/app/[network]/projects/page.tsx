import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { NETWORK, type Network } from "@/lib/networks";
import { viewer } from "@/lib/server/auth";
import { projectDirectory } from "@/components/app/projects/data";
import { ProjectDirectory, type KindFilter, type SortOrder } from "@/components/app/projects/directory";

export const metadata = { title: "Projects" };

const KINDS: KindFilter[] = ["all", "yours", "team", "company", "community", "token"];
const SORTS: SortOrder[] = ["newest", "active", "az"];
const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function Projects({ params, searchParams }: PageProps<"/[network]/projects">) {
  const network = (await params).network as Network,
    base = "/" + network;
  const [sp, session] = await Promise.all([searchParams, viewer()]);
  const v = session?.network === network ? session : null;
  const entries = await projectDirectory(network, v?.keyHash ?? null).catch(() => null);
  const kind = one(sp.kind) as KindFilter,
    sort = one(sp.sort) as SortOrder;
  return (
    <main className="desk desk-start stack">
      <div className="desk-row">
        <div>
          <span className="network-tag">{NETWORK[network].label}</span>
          <h1>Projects</h1>
          <p className="mt-2 max-w-[60ch] text-ink-2">
            Every project on Yakusoku: teams, companies, DAOs and token communities. Each one runs from a treasury whose rules anyone can check.
          </p>
        </div>
        <div className="desk-actions">
          <Link className="pill" href={base + "/home"}>
            Treasury
          </Link>
          <Link className="pill primary" href={base + "/new"}>
            Start a project <ArrowUpRight size={16} />
          </Link>
        </div>
      </div>
      {entries ? (
        <ProjectDirectory
          entries={entries}
          network={network}
          initial={{ q: one(sp.q), kind: KINDS.includes(kind) ? kind : "all", sort: SORTS.includes(sort) ? sort : "newest" }}
        />
      ) : (
        <p role="status" className="panel">
          Couldn’t read the projects just now. Refresh to try again.
        </p>
      )}
    </main>
  );
}
