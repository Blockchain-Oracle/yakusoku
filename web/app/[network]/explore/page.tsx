import Link from "next/link";
import { ArrowUpRight, ChevronRight } from "lucide-react";
import { sections, placePath } from "@/lib/product-nav";
import { NETWORK, type Network } from "@/lib/networks";
import { switcherProjects } from "@/lib/server/home";
import { Art } from "@/components/app/art";
import { ProjectMark } from "@/components/app/shell";

export const metadata = { title: "Explore" };
export default async function Explore({ params, searchParams }: PageProps<"/[network]/explore">) {
  const network = (await params).network as Network;
  const q = (await searchParams).q;
  const term = typeof q === "string" ? q.trim() : "";
  const projects = await switcherProjects(network, null);
  const shown = projects.filter((p) => [p.name, p.purpose, p.slug].join(" ").toLowerCase().includes(term.toLowerCase()));
  return (
    <main className="desk desk-start stack">
      <div>
        <span className="network-tag">{NETWORK[network].label}</span>
        <h1 className="mt-3">Explore</h1>
      </div>
      <div className="area-list">
        {sections.map((s) => (
          <Link key={s.key} href={placePath(network, s.key)}>
            <Art name={s.art} />
            <span>
              {s.name}
              <small>{s.description}</small>
            </span>
            <ArrowUpRight size={18} />
          </Link>
        ))}
      </div>
      <section className="panel">
        <div className="desk-row">
          <h2>Public accounts</h2>
          <form className="desk-actions" method="get">
            <input
              type="search"
              name="q"
              aria-label="Search public accounts"
              defaultValue={term}
              placeholder="Name or purpose"
              className="rounded-full border px-4 py-2"
            />
            <button className="pill">Search</button>
          </form>
        </div>
        {!shown.length && <p>{term ? "No accounts match this search." : "No accounts have opened on this network."}</p>}
        {shown.map((p) => (
          <Link key={p.slug} className="work-row" href={"/" + network + "/" + p.slug}>
            <ProjectMark slug={p.slug} name={p.name} color={p.color} size={38} />
            <span className="grow">
              {p.name}
              <small>{p.purpose || p.slug}</small>
            </span>
            <ChevronRight size={16} />
          </Link>
        ))}
      </section>
    </main>
  );
}
