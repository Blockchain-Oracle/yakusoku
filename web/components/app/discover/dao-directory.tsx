"use client";

import { ArrowUpRight } from "lucide-react";
import { useState } from "react";
import { searchDaos, type MainnetDao } from "@/lib/mainnet-daos";
import { Empty, Find } from "./tools";

function DaoCard({ dao }: { dao: MainnetDao }) {
  const label = dao.governanceLabel ?? "Governance";
  const policy = dao.unit.slice(0, 56);
  return (
    <article className="dao-card" aria-labelledby={"dao-" + dao.slug}>
      <header>
        <img alt="" src={"/art/dao/" + dao.ticker.toLowerCase() + ".png"} width={46} height={46} />
        <div>
          <h3 id={"dao-" + dao.slug}>{dao.name}</h3>
          <small>{dao.ticker} · {new URL(dao.governance).hostname}</small>
        </div>
      </header>
      <p>{dao.summary}</p>
      {dao.proposal && (
        <a className="dao-example" href={dao.proposal.url}>
          <small>Featured proposal</small>
          <span>{dao.proposal.title} <ArrowUpRight aria-hidden="true" size={15} /></span>
        </a>
      )}
      <footer>
        <a href={dao.governance} aria-label={dao.name + " " + label}>
          {label} <ArrowUpRight aria-hidden="true" size={15} />
        </a>
        <a href={dao.forum} aria-label={dao.name + " forum"}>
          Forum <ArrowUpRight aria-hidden="true" size={15} />
        </a>
        <details>
          <summary>{dao.ticker} policy &amp; sources</summary>
          <div>
            <small>Policy ID</small>
            <code>{policy}</code>
            <a href={dao.source} aria-label={dao.name + " governance guide"}>
              Governance guide <ArrowUpRight aria-hidden="true" size={14} />
            </a>
            {dao.tokenSource !== dao.source && (
              <a href={dao.tokenSource} aria-label={dao.ticker + " token documentation"}>
                Token docs <ArrowUpRight aria-hidden="true" size={14} />
              </a>
            )}
            <a href={"https://github.com/cardano-foundation/cardano-token-registry/blob/master/mappings/" + dao.unit + ".json"}>
              {dao.ticker} registry entry <ArrowUpRight aria-hidden="true" size={14} />
            </a>
          </div>
        </details>
      </footer>
    </article>
  );
}

export function DaoDirectory() {
  const [query, search] = useState("");
  const results = searchDaos(query);
  return (
    <section className="dao-directory" aria-label="DAO directory">
      <div className="browse-line">
        <h2><span role="status">{results.length} {results.length === 1 ? "DAO" : "DAOs"}</span></h2>
        <Find query={query} change={search} label="Search DAOs, tokens or policy IDs" />
      </div>
      <div className="dao-grid">
        {results.map((dao) => <DaoCard key={dao.slug} dao={dao} />)}
      </div>
      {!results.length && <Empty text="No DAOs match your search." reset={() => search("")} />}
    </section>
  );
}
