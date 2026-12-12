import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { cardanoDetail } from "@/lib/server/cardano-actions";
import type { Network } from "@/lib/networks";
import { Left } from "../live-time";

export async function ProposalCard({ id, network }: { id?: string; network: Network }) {
  if (!id || !/^gov_action1[a-z0-9]{55,65}$/.test(id) || (network !== "mainnet" && network !== "preprod")) return null;
  const data = await cardanoDetail(network, id).catch(() => null);
  const r = data?.row;
  const votes = data?.votes;
  return (
    <section className="ledger-box mt-8" id="related-proposal">
      <div className="desk-row">
        <div>
          <small>Related Cardano proposal</small>
          <h2>{r?.title ?? "Proposal data unavailable"}</h2>
        </div>
        {r && (
          <span className="pay-status">
            {r.state === "Voting" ? <Left to={r.closes} prefix="Voting · " done="Voting ended" /> : r.state}
          </span>
        )}
      </div>
      {votes && votes.length > 0 ? (
        <div className="my-4">
          <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {["Yes", "No", "Abstain"].map((option) => (
              <span key={option}>
                {option} · {votes.filter((v) => v.vote.toLowerCase() === option.toLowerCase()).length}
              </span>
            ))}
          </div>
          <div className="my-2 flex h-2 w-full overflow-hidden rounded-full bg-sunken" aria-hidden>
            {["Yes", "No", "Abstain"].map((option, i) => (
              <span
                key={option}
                style={{
                  background: ["var(--brand)", "var(--ink)", "var(--hairline)"][i],
                  width: (votes.filter((v) => v.vote.toLowerCase() === option.toLowerCase()).length * 100) / votes.length + "%",
                }}
              />
            ))}
          </div>
          <small>Recorded ballots. Open the proposal for voting power by group.</small>
        </div>
      ) : (
        <p>{votes ? "No recorded votes yet." : "Votes are unavailable right now."}</p>
      )}
      <p>This link was added by the project. It doesn’t prove a grant or a payment.</p>
      <Link className="back-link mt-3" href={"/" + network + "/explore/governance/" + id}>
        {r?.state === "Voting" ? "Review proposal and vote" : "Open proposal and votes"} <ArrowUpRight size={15} />
      </Link>
    </section>
  );
}
