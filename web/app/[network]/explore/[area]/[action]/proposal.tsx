"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Check, Clock3, Code2, FileText, MessagesSquare, Vote } from "lucide-react";
import { useWallet } from "@/components/app/wallet";
import { CopyButton } from "@/components/app/copy-text";
import { Find, Empty, Refresh } from "@/components/app/discover/tools";
import { useNow, countdown } from "@/components/app/discover/network-decisions";
import { moment, shortHash, quantity } from "@/lib/format";
import { isRefusal } from "@/lib/wallet/cip30";
import type { cardanoDetail } from "@/lib/server/cardano-actions";
import { prepareBallot, attachBallot } from "./vote";
import { actionLinks, references } from "./links";

type Data = NonNullable<Awaited<ReturnType<typeof cardanoDetail>>>;
type Choice = "yes" | "no" | "abstain";
const choices: Choice[] = ["yes", "no", "abstain"];
const labels = { yes: "Yes", no: "No", abstain: "Abstain" };
const when = (t: number) =>
  new Date(t).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }) + " UTC";

function Cast({ data, open, showVotes }: { data: Data; open: boolean; showVotes: () => void }) {
  const w = useWallet(),
    c = w.connected;
  const [choice, pick] = useState<Choice | null>(null),
    [busy, work] = useState(false),
    [error, fail] = useState("");
  const [built, set] = useState<Awaited<ReturnType<typeof prepareBallot>>["ballot"]>();
  const [sent, record] = useState(""),
    [uncertain, check] = useState("");
  useEffect(() => {
    set(undefined);
    fail("");
  }, [c?.keyHash, c?.id]);
  const name = data.net === "preprod" ? "Preprod" : "Mainnet";
  const prepared = built && built.choice === choice && built.payerKey === c?.keyHash ? built : undefined;
  const link = (id: string) => (
    <Link className="back-link" href={"/" + data.net + "/explore/transaction/" + id}>
      Check transaction <ArrowUpRight size={15} />
    </Link>
  );
  if (sent)
    return (
      <section className="chain-cast">
        <h2>Vote submitted</h2>
        <p>Check for confirmation before casting another vote.</p>
        <code>{sent}</code>
        {link(sent)}
      </section>
    );
  if (uncertain)
    return (
      <section className="chain-cast">
        <h2>Check submission</h2>
        <p>The wallet didn’t confirm submission. Check this transaction before trying again.</p>
        <code>{uncertain}</code>
        {link(uncertain)}
      </section>
    );
  if (!open)
    return (
      <section className="chain-cast">
        <h2>Voting ended</h2>
        <p>
          {data.row.state === "Enacted"
            ? "The network put this action into effect."
            : data.row.state === "Ratified"
              ? "The action passed and is awaiting enactment."
              : "No more votes can be submitted."}
        </p>
        <a href="#votes" className="pill" onClick={showVotes}>
          View recorded votes
        </a>
      </section>
    );
  if (w.network !== data.net)
    return (
      <section className="chain-cast">
        <h2>Vote on {name}</h2>
        <Link className="pill primary" href={"/" + data.net + "/explore/governance/" + data.row.id}>
          Open on {name}
        </Link>
      </section>
    );
  async function prepare() {
    if (!c) return w.openConnect("Connect your registered DRep wallet to review a Cardano vote.");
    if (c.kind !== "cip30" || !c.api.cip95?.getPubDRepKey)
      return w.openConnect("Choose a wallet with Cardano governance support (CIP-95).");
    if (!choice) return;
    work(true);
    fail("");
    set(undefined);
    try {
      const key = await c.api.cip95.getPubDRepKey();
      const r = await prepareBallot(data.net, data.row.id, choice, key, await w.payer());
      if (r.ballot) set(r.ballot);
      else fail(r.error || "Couldn’t check this wallet.");
    } catch (e) {
      fail(
        isRefusal(e)
          ? "Wallet request cancelled. Nothing was sent."
          : "Couldn’t read a DRep key. Check that governance is enabled in your wallet.",
      );
    } finally {
      work(false);
    }
  }
  async function submit() {
    if (!prepared || c?.kind !== "cip30" || Date.now() >= prepared.closes) return;
    work(true);
    fail("");
    try {
      const proof = await w.signTx(prepared.tx);
      const signed = await attachBallot(prepared.tx, proof, prepared.hash, prepared.payerKey);
      if (!signed) return fail("The wallet must sign with both the DRep and payment keys. Nothing was submitted.");
      if (Date.now() >= prepared.closes) return fail("Voting closed. Nothing was submitted.");
      try {
        const tx = await c.api.submitTx(signed);
        if (tx === prepared.txId) record(tx);
        else check(prepared.txId);
      } catch (e) {
        if (isRefusal(e)) fail("Submission cancelled in your wallet.");
        else check(prepared.txId);
      }
    } catch (e) {
      fail(isRefusal(e) ? "Signing cancelled. Nothing was sent." : "Couldn’t sign this vote. Check your wallet and network.");
    } finally {
      work(false);
    }
  }
  const previous = prepared && data.votes?.find((v) => v.voter_role === "DRep" && v.voter_hex === prepared.hash);
  const support = c?.kind === "cip30" && c.api.cip95?.getPubDRepKey;
  return (
    <section className="chain-cast">
      <h2>Cast your vote</h2>
      <p>Registered DReps can vote directly. ADA holders can delegate to a DRep in their wallet.</p>
      <div className="chain-choices" role="group" aria-label="Your vote">
        {choices.map((k) => (
          <button
            key={k}
            disabled={busy}
            aria-pressed={choice === k}
            onClick={() => {
              pick(k);
              fail("");
              set(undefined);
            }}
          >
            {choice === k && <Check size={14} />}
            {labels[k]}
          </button>
        ))}
      </div>
      {c && !support && <p>This wallet hasn’t shared a DRep key. Choose a wallet with CIP-95 support.</p>}
      {prepared && (
        <div className="chain-review">
          <b>
            {labels[prepared.choice]} · {name}
          </b>
          {previous && <p>Your recorded vote is {previous.vote}. Submitting again replaces it.</p>}
          <small>DRep</small>
          <code>{prepared.drep}</code>
          <small>Proposal</small>
          <code>{data.row.id}</code>
          <strong>
            Network fee · {prepared.fee} {data.net === "preprod" ? "tADA" : "ADA"}
          </strong>
          <details>
            <summary>Unsigned transaction</summary>
            <code>{prepared.tx}</code>
          </details>
        </div>
      )}
      <button className="pill primary" disabled={busy || !!(support && !choice)} onClick={prepared ? submit : prepare}>
        {busy
          ? prepared
            ? "Check your wallet…"
            : "Checking wallet…"
          : prepared
            ? "Sign and submit vote"
            : !c
              ? "Connect wallet"
              : !support
                ? "Switch wallet"
                : "Review vote"}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
function VoteLedger({ votes, totals, net }: Pick<Data, "votes" | "totals" | "net">) {
  const [role, filter] = useState("All"),
    [q, search] = useState(""),
    [limit, more] = useState(25);
  if (!votes)
    return (
      <div className="browse-empty">
        Couldn’t load the vote record. <Refresh />
      </div>
    );
  const rows = votes.filter((v) => role === "All" || v.voter_role === role);
  const visible = rows.filter((v) =>
    (v.voter_id + " " + v.vote + " " + v.voter_hex).toLowerCase().includes(q.trim().toLowerCase()),
  );
  return (
    <>
      <div className="chain-row">
        <h2>Recorded votes · {rows.length}</h2>
        <Refresh interval={60000} />
      </div>
      <div className="chain-tabs" role="group" aria-label="Voter group">
        {["All", ...new Set(votes.map((v) => v.voter_role))].map((v) => (
          <button
            aria-pressed={role === v}
            key={v}
            onClick={() => {
              filter(v);
              more(25);
            }}
          >
            {v === "SPO" ? "Stake pools" : v === "DRep" ? "DReps" : v === "ConstitutionalCommittee" ? "Committee" : v}
          </button>
        ))}
      </div>
      <div className="chain-tally">
        {choices.map((ch) => {
          const n = rows.filter((v) => v.vote.toLowerCase() === ch).length;
          return (
            <div key={ch}>
              <span>{labels[ch]}</span>
              <strong>{n}</strong>
              <div>
                <i data-choice={ch} style={{ width: (rows.length ? (100 * n) / rows.length : 0) + "%" }} />
              </div>
            </div>
          );
        })}
      </div>
      {!!rows.length && (
        <>
          <p className="chain-caption">Each ballot counts once here. Voting power depends on the stake behind it.</p>
          {totals &&
            [
              ["DRep", "drep", "DReps"],
              ["SPO", "pool", "Stake pools"],
            ].map(([key, id, label]) => {
              if (!rows.some((v) => v.voter_role === key)) return null;
              const values = choices.map((k) => totals[id + "_active_" + k + "_vote_power"]);
              if (values.every((v) => v == null)) return null;
              return (
                <section className="chain-weight" key={id}>
                  <h3>{label} · voting power cast</h3>
                  {choices.map((ch, i) => (
                    <div key={ch} className="chain-row">
                      <span>{labels[ch]}</span>
                      <strong>
                        {values[i] != null && /^\d+$/.test(String(values[i]))
                          ? quantity(String(values[i]), 6) + (net === "preprod" ? " tADA" : " ADA")
                          : "Unavailable"}
                      </strong>
                    </div>
                  ))}
                </section>
              );
            })}
          <Find query={q} change={search} label="Search votes or voter ID" />
        </>
      )}
      {visible.slice(0, limit).map((v) => (
        <details key={v.voter_id + v.block_time + v.vote} className="chain-ballot">
          <summary>
            <span>
              <b>{v.voter_role}</b> · {shortHash(v.voter_id)}
              <small>{when(v.block_time * 1000)}</small>
            </span>
            <b data-choice={v.vote.toLowerCase()}>{v.vote}</b>
          </summary>
          <code>{v.voter_id}</code>
          <CopyButton text={v.voter_id} what="voter ID" />
          {v.meta_url && (
            <>
              <small>Rationale</small>
              <code>{v.meta_url}</code>
            </>
          )}
          {v.meta_hash && <code>{v.meta_hash}</code>}
        </details>
      ))}
      {!visible.length && (
        <Empty text={rows.length ? "No matching votes." : "No votes recorded."} reset={q ? () => search("") : undefined} />
      )}
      {visible.length > limit && (
        <button className="pill mt-3" onClick={() => more(limit + 25)}>
          Show more votes
        </button>
      )}
    </>
  );
}
function Raw({ content, label }: { content: string; label: string }) {
  return (
    <div className="chain-code">
      <div className="chain-row">
        <h3>{label}</h3>
        <CopyButton text={content} what={label} />
      </div>
      <pre tabIndex={0}>{content}</pre>
    </div>
  );
}
export function Proposal({ data, network }: { data: Data; network: string }) {
  const { row: r, raw, asOf } = data,
    now = useNow(asOf);
  const [tab, choose] = useState("Overview");
  const open = r.state === "Voting" && now < r.closes;
  const body = raw.meta_json?.body;
  const sections = ["abstract", "motivation", "rationale", "comment", "references"].filter((k) => body && body[k]);
  const refs = references(body);
  const out = actionLinks(data.net, r, (raw as { meta_url?: unknown }).meta_url, body);
  const net = data.net === "preprod" ? "Preprod" : "Mainnet";
  const root = "/" + network + "/explore/governance";
  const filters = useSearchParams();
  const back = new URLSearchParams();
  for (const k of ["q", "status", "sort", "kind", "limit"]) {
    const v = filters.get(k);
    if (v) back.set(k, v);
  }
  const returnPath = root + (back.size ? "?" + back.toString() : "");
  return (
    <main className="product-page network-proposal">
      <nav className="chain-row">
        <Link className="back-link" href={returnPath}>
          <ArrowLeft size={16} />
          Cardano governance
        </Link>
        <CopyButton
          what="proposal link"
          label="Copy proposal link"
          text={typeof window === "undefined" ? root + "/" + r.id : location.origin + root + "/" + r.id}
        />
      </nav>
      <header className="chain-hero">
        <div className="chain-row">
          <div className="chain-meta">
            <span className="decision-state" data-state={open ? "Voting" : r.state === "Voting" ? "Closed" : r.state}>
              {open ? "Voting open" : r.state === "Voting" ? "Closed" : r.state}
            </span>
            {net} · {r.kind} · {r.hash.slice(0, 8)}#{r.index}
          </div>
          <div className="chain-time" data-live={open}>
            <Clock3 size={17} />
            {open
              ? countdown(r.closes, now, true)
              : (r.state === "Enacted" ? "Enacted " : r.state === "Ratified" ? "Ratified " : "Voting ended ") + when(r.end)}
          </div>
        </div>
        <h1>{r.title}</h1>
        <nav className="chain-links" aria-label="This action outside Yakusoku">
          {out.document && (
            <a href={out.document} target="_blank" rel="noreferrer">
              <FileText size={14} /> Proposal document <ArrowUpRight size={13} />
            </a>
          )}
          {out.discussion && (
            <a href={out.discussion} target="_blank" rel="noreferrer">
              <MessagesSquare size={14} /> Discussion <ArrowUpRight size={13} />
            </a>
          )}
          {out.govtool && (
            <a href={out.govtool} target="_blank" rel="noreferrer">
              GovTool <ArrowUpRight size={13} />
            </a>
          )}
          <a href={out.cardanoscan} target="_blank" rel="noreferrer">
            Cardanoscan <ArrowUpRight size={13} />
          </a>
        </nav>
        <div className="chain-row chain-caption">
          Proposed {when(r.at)}
          {open ? " · Closes " + when(r.closes) : ""}
          {r.value && <b>{r.value}</b>}
        </div>
      </header>
      <div className="chain-layout">
        <div className="chain-main">
          <div className="chain-tabs" role="group" aria-label="Proposal information">
            {["Overview", "Votes", "Raw data"].map((t, i) => {
              const Icon = [FileText, Vote, Code2][i]!;
              return (
                <button key={t} aria-pressed={tab === t} onClick={() => choose(t)}>
                  <Icon size={15} />
                  {t}
                  {i === 1 && data.votes ? " · " + data.votes.length : ""}
                </button>
              );
            })}
          </div>
          {tab === "Overview" && (
            <div className="chain-overview">
              {sections.length === 0 && (
                <>
                  <h2>{r.kind}</h2>
                  <p>No description was published with this action. The full ledger record is available under Raw data.</p>
                </>
              )}
              {sections.map((k) => (
                <section key={k}>
                  <h2>{k === "abstract" ? "Summary" : k[0]!.toUpperCase() + k.slice(1)}</h2>
                  {k === "references" && refs.length ? (
                    <ul className="chain-refs">
                      {refs.map((x, i) => (
                        <li key={i}>
                          <a href={x.href} target="_blank" rel="noreferrer">
                            {x.label} ↗
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p>{typeof body![k] === "string" ? String(body![k]) : JSON.stringify(body![k], null, 2)}</p>
                  )}
                </section>
              ))}
              {raw.withdrawal?.length ? (
                <Raw label="Treasury withdrawals" content={JSON.stringify(raw.withdrawal, null, 2)} />
              ) : null}
              {network === data.net && <section>
                <h2>Organise a project</h2>
                <p>Start with the proposal’s name and link. A new account cannot redirect an existing treasury withdrawal.</p>
                <Link className="pill mt-3" href={"/"+data.net+"/new?proposal="+encodeURIComponent(r.id)}>Start account from proposal <ArrowUpRight size={15}/></Link>
              </section>}
              <section>
                <h2>Action ID</h2>
                <code>{r.id}</code>
                <CopyButton text={r.id} what="action ID" />
              </section>
            </div>
          )}
          {tab === "Raw data" && (
            <>
              <a className="back-link mt-4" href={r.href} target="_blank" rel="noreferrer">
                View transaction <ArrowUpRight size={15} />
              </a>
              <Raw label="Full proposal JSON" content={JSON.stringify(raw, null, 2)} />
              {data.cbor ? (
                <Raw label="Original transaction · CBOR" content={data.cbor} />
              ) : (
                <p>
                  Original transaction bytes unavailable. <Refresh />
                </p>
              )}
              {data.totals && <Raw label="Voting power by group" content={JSON.stringify(data.totals, null, 2)} />}
              {data.votes && <Raw label="Vote records" content={JSON.stringify(data.votes, null, 2)} />}
            </>
          )}
          {tab !== "Raw data" && (
            <section id="votes" className="chain-ledger">
              <VoteLedger votes={data.votes} totals={data.totals} net={data.net} />
            </section>
          )}
        </div>
        <aside>
          <Cast
            data={data}
            open={open}
            showVotes={() => {
              choose("Votes");
              requestAnimationFrame(() => document.getElementById("votes")?.scrollIntoView());
            }}
          />
          <section className="chain-source">
            {data.votes && (
              <div>
                <h3 className="font-medium">Votes cast · {data.votes.length}</h3>
                <div className="chain-tally">
                  {choices.map((k) => {
                    const n = data.votes!.filter((v) => v.vote.toLowerCase() === k).length;
                    return (
                      <div key={k}>
                        <span>{labels[k]}</span>
                        <strong>{n}</strong>
                        <div>
                          <i data-choice={k} style={{ width: (100 * n) / Math.max(data.votes!.length, 1) + "%" }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <small>Cardano · {net}</small>
            <a className="back-link" href={r.href} target="_blank" rel="noreferrer">
              View transaction <ArrowUpRight size={15} />
            </a>
            <small>Koios · {moment(asOf)}</small>
          </section>
        </aside>
      </div>
    </main>
  );
}
