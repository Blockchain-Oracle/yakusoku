import Link from "next/link";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { projectContext } from "@/lib/server/project";
import { agentDirectory, agentCards } from "@/lib/server/agents";
import { switcherProjects } from "@/lib/server/home";
import { agentOrigin } from "@/lib/server/agent-oauth";
import { Art } from "@/components/app/art";
import { CopyText } from "@/components/app/copy-text";
import { ConnectConfig } from "@/components/app/agents/connect-config";
import { NewAgentForm } from "@/components/app/agents/new-agent-form";
import { moment, moneyShort } from "@/lib/format";
import { shortAddress } from "@/lib/address";
import { isNetwork, NETWORK } from "@/lib/networks";
import { editAgent } from "./actions";
export const metadata = { title: "Agents" };
const ada = (q: string) => moneyShort("lovelace", q).text;

/** The app origin the MCP launcher must be given: the same one the server checks the grant against. */
async function launcherTarget() {
  const origin = await agentOrigin()
    .then((o) => o.replace(/^http:\/\/localhost:/, "http://127.0.0.1:"))
    .catch(() => null);
  // On a local app the launcher sits in this checkout; elsewhere it's in your copy of the repository.
  const local = join(process.cwd(), "..", "mcp", "launch.mjs");
  const launcher = origin?.startsWith("http://127.0.0.1:") && existsSync(local) ? local : "/path/to/yakusoku/mcp/launch.mjs";
  return { origin: origin ?? "https://your-yakusoku-address", launcher };
}

export default async function Agents({ params, searchParams }: PageProps<"/[network]/[project]/agents">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  const base = "/" + network + "/" + project;
  if (!isNetwork(network) || ctx.kind !== "open")
    return (
      <main className="product-page benefits">
        <section className="ledger-box">
          <h2>Agents</h2>
          <p>
            {ctx.kind === "opening"
              ? "Agents are ready once " + ctx.row.name + " opens."
              : "This project couldn’t be read just now. Try again in a moment."}
          </p>
        </section>
      </main>
    );
  const name = ctx.view.name;
  const label = (
    <div className="reward-label">
      {NETWORK[network].label} · {name}
    </div>
  );

  // Visitors: agents work for the team, so nothing here to set up or copy. Explain how an agent pays and what stops
  // it, then send them to a project of their own, where they're a signer and can connect one.
  const team = ctx.role === "signer" || ctx.role === "overseer" || ctx.role === "payee";
  if (!team) {
    const own = ctx.viewer
      ? ((await switcherProjects(network, ctx.viewer.keyHash).catch(() => [])) ?? []).find(
          (p) => p.role === "signer" && p.state === "open" && !p.dao,
        )
      : undefined;
    const possessive = name.endsWith("s") ? name + "’" : name + "’s";
    return (
      <main className="product-page benefits">
        <section className="reward-stage agents-stage">
          <div>
            {label}
            <h1>Agents work for {possessive} team</h1>
            <p>
              An agent is an AI assistant, such as Claude, that a signer connects to the project over MCP. It reads who the project
              pays and proposes payments for the signers to approve. It can’t sign for the treasury: it pays on its own only from
              an allowance card the signers fund, and Cardano checks that card’s rules on every payment.
            </p>
            <div className="reward-tools">
              {own ? (
                <Link className="pill primary" href={"/" + network + "/" + own.slug + "/agents"}>
                  Set one up in {own.name}
                </Link>
              ) : network === "preprod" ? (
                <Link className="pill primary" href={ctx.viewer ? "/preprod/new" : "/preprod/try"}>
                  {ctx.viewer ? "Start a project to try one" : "Try it with a test wallet"}
                </Link>
              ) : null}
              <a className="pill" href="https://docs.yakusoku.ink/docs/agents">
                Read the agents guide
              </a>
              <Link className="pill" href={base}>
                Back to {name}
              </Link>
            </div>
          </div>
          <Art name="agent" />
        </section>
        <section className="ledger-box">
          <h2>How an agent pays</h2>
          <ol className="agent-steps">
            <li>
              <span className="agent-step-n">1</span>
              <div>
                <h3>A signer adds it</h3>
                <p>
                  The agent gets a wallet of its own. It can read the project and propose payments straight away; each proposal
                  waits for the signers like any other payment.
                </p>
              </div>
            </li>
            <li>
              <span className="agent-step-n">2</span>
              <div>
                <h3>The signers fund an allowance card</h3>
                <p>
                  The card names who the agent may pay, a limit per day, week or 30 days, and an end date. It is its own smart
                  wallet on Cardano, filled from the treasury.
                </p>
              </div>
            </li>
            <li>
              <span className="agent-step-n">3</span>
              <div>
                <h3>The agent pays inside the card</h3>
                <p>
                  Asked to pay, it signs from the card. A payment over the limit, to anyone not on the card or after the end date is
                  refused, by the app first and then by the chain.
                </p>
              </div>
            </li>
          </ol>
        </section>
        <section className="ledger-box">
          <h2>What stops an agent</h2>
          <ul className="agent-limits">
            <li>The card’s limit per period, its named recipients and its end date, checked on chain on every payment.</li>
            <li>Pausing the project stops every card at once.</li>
            <li>Any one signer can revoke a card; whatever it holds goes back to the treasury.</li>
            <li>A connection lasts one hour, approved by a signer in the browser, and can be ended at any time.</li>
            <li>Agents run on test networks only.</li>
          </ul>
          {!ctx.viewer && <p className="agents-aside">On {possessive} team? Connect your wallet to see its agents.</p>}
        </section>
      </main>
    );
  }

  const canManage = ctx.role === "signer" && !!ctx.viewer && network !== "mainnet" && ctx.view.mode !== "community";
  const act = editAgent.bind(null, network, project);
  const { error } = await searchParams;
  const list = canManage ? await agentDirectory(network, project) : [];
  const cards = list.length ? (await agentCards(network, project)).cards : [];
  const active = list.filter((a) => !a.revoked);
  const target = canManage ? await launcherTarget() : null;
  const payee = ctx.view.payees.find((p) => p.label !== "Payee" && !list.some((a) => a.key === p.key))?.label;
  const prompts = [
    "Using Yakusoku, who can " + name + " pay, and how much allowance do you have left?",
    "Propose 5 ADA to " + (payee ?? "one of our recipients") + " for transport.",
  ];
  const tryIt = (
    <>
      <ul className="agent-prompts">
        {prompts.map((p) => (
          <li key={p}>“{p}”</li>
        ))}
      </ul>
      <p>Each proposal waits in Needs you for your signers. Every request the agent makes is listed under it here.</p>
    </>
  );

  return (
    <main className="product-page benefits">
      <section className="reward-stage agents-stage">
        <div>
          {label}
          <h1>Agents</h1>
          <p>
            Connect an AI assistant, such as Claude, to {name} over MCP. It reads who the project pays and proposes payments for
            your signers to approve. It can’t sign for the treasury: it pays on its own only from an allowance card you fund.
          </p>
          {active.length > 0 && (
            <div className="reward-tools">
              <a className="pill primary" href="#new-agent">
                Add agent
              </a>
              <Link className="pill" href={base + "/cards"}>
                Allowance cards
              </Link>
            </div>
          )}
        </div>
        <Art name="agent" />
      </section>
      {typeof error === "string" && <p role="alert">{error.slice(0, 130)}</p>}

      {!canManage ? (
        <section className="ledger-box">
          <h2>{network === "mainnet" ? "Test networks only" : ctx.view.mode === "community" ? "For teams and companies" : "Signers set up agents"}</h2>
          <p>
            {network === "mainnet"
              ? "Agents run on Preprod for now. Switch networks from the footer to set one up there."
              : ctx.view.mode === "community"
                ? name + " moves money by holder vote, so it has no agents."
                : "Ask a signer of " + name + " to add an agent. Its proposals will reach the signers for approval."}
          </p>
        </section>
      ) : (
        <>
          {list.map((a) => {
            const owned = cards.filter((c) => c.holder.key === a.key && c.state !== "revoked" && c.state !== "abandoned");
            const live = a.grants.filter((g) => !g.revoked && g.expires.getTime() > Date.now());
            const payNote = !a.hosted
              ? "Pay needs a test wallet kept by Yakusoku; this agent uses its own."
              : owned.some((c) => c.state === "active")
                ? null
                : "Pay needs an active allowance card.";
            return (
              <section className="ledger-box scroll-mt-28" id={a.id} key={a.id}>
                <div className="reward-line flex-wrap">
                  <h2>{a.name}</h2>
                  <span>{a.revoked ? "Stopped" : a.hosted ? "Test wallet kept by Yakusoku" : "Its own wallet"}</span>
                </div>
                <CopyText text={a.address} label={shortAddress(a.address)} />
                {!a.revoked && (
                  <>
                    <h3 className="agent-sub">Allowance</h3>
                    {!owned.length && (
                      <p>
                        {a.hosted
                          ? "None yet: it can read and propose. To let it pay on its own, issue it a card with who it can pay, a limit and an end date. Its wallet also needs a few test ADA of its own to sign."
                          : "It uses its own wallet, so it can read and propose. Paying needs a test wallet kept by Yakusoku."}
                      </p>
                    )}
                    {owned.map((c) => (
                      <Link className="money-line" key={c.id} href={base + "/cards/" + c.id}>
                        <span className="flex-1">
                          <strong>
                            Card {c.number} ·{" "}
                            {c.state === "granting" ? "Awaiting recipient approval" : c.state === "planned" ? "Being issued" : c.state}
                          </strong>
                          <small>
                            {ada(c.spent)} used of {ada(c.cap)} {c.interval === 2592000000 ? "every 30 days" : c.periodLabel} ·{" "}
                            {c.payees?.map((t) => t.label).join(", ") ?? "Any recipient"} ·{" "}
                            {c.until ? "Until " + moment(c.until) : "No end date"}
                          </small>
                        </span>
                        <strong>{ada(c.spendable)} available</strong>
                      </Link>
                    ))}
                    {!owned.length && a.hosted && (
                      <div className="reward-tools">
                        <Link className="pill" href={base + "/cards/new?agent=" + a.id}>
                          Issue allowance card
                        </Link>
                      </div>
                    )}
                    <details className="agent-connect" open={!live.length && !a.log.length}>
                      <summary>Connect your assistant</summary>
                      <p>
                        Add this to your MCP client, such as Claude Desktop’s <code>claude_desktop_config.json</code>. It needs Node 22
                        or newer. When the assistant starts, your browser opens and a signer approves it for one hour.
                      </p>
                      <ConnectConfig launcher={target!.launcher} origin={target!.origin} agent={a.id} payNote={payNote} />
                      <h3 className="agent-sub">Try a first prompt</h3>
                      {tryIt}
                    </details>
                    <h3 className="agent-sub">Connected assistants</h3>
                    {!live.length && <p>None right now.</p>}
                    {live.map((g) => (
                      <form action={act} className="money-line" key={g.id}>
                        <input type="hidden" name="id" value={a.id} />
                        <input type="hidden" name="client" value={g.id} />
                        <span className="flex-1">
                          {g.label} · {g.scope}
                          <small>
                            {g.last ? "Last used " + moment(g.last) : "Unused"} · expires {moment(g.expires)}
                          </small>
                        </span>
                        <button className="pill" name="action" value="revoke">
                          Disconnect
                        </button>
                      </form>
                    ))}
                    <details className="mt-4">
                      <summary className="cursor-pointer">Stop this agent</summary>
                      <p>
                        This disconnects every assistant. Revoke its allowance card separately to return the card’s funds. Payments
                        already sent can still settle.
                      </p>
                      <form action={act}>
                        <input type="hidden" name="id" value={a.id} />
                        <button className="pill mt-3" name="action" value="remove">
                          Stop agent
                        </button>
                      </form>
                    </details>
                  </>
                )}
                <h3 className="agent-sub">Recent requests</h3>
                {!a.log.length && <p>None yet.</p>}
                {a.log.map((e) => (
                  <div key={e.id} className="money-line">
                    <span className="flex-1">
                      {e.operation} · {e.state}
                      <small>
                        {moment(e.createdAt)} · {e.detail}
                      </small>
                    </span>
                    {e.txHash && (
                      <Link className="underline" href={"/" + network + "/explore/proof?receipt=" + e.txHash}>
                        Check transaction
                      </Link>
                    )}
                    {e.operation === "propose" && e.state === "review" && (
                      <Link className="underline" href={base + "/members#" + e.id}>
                        Review
                      </Link>
                    )}
                  </div>
                ))}
              </section>
            );
          })}

          {active.length ? (
            <section className="ledger-box scroll-mt-28" id="new-agent">
              <h2>Add another agent</h2>
              <p>Give it a name and a wallet of its own. Use test funds only.</p>
              <NewAgentForm action={act} />
            </section>
          ) : (
            <section className="ledger-box scroll-mt-28" id="new-agent">
              <h2>Set up an agent</h2>
              <ol className="agent-steps">
                <li>
                  <span className="agent-step-n">1</span>
                  <div>
                    <h3>Create the agent</h3>
                    <p>
                      Give it a name and a wallet of its own. It can read and propose right away. To let it pay, issue it an allowance
                      card next: who it can pay, a limit and an end date. Test funds only.
                    </p>
                    <NewAgentForm action={act} />
                  </div>
                </li>
                <li>
                  <span className="agent-step-n">2</span>
                  <div>
                    <h3>Connect your assistant</h3>
                    <p>
                      Add this to your MCP client, such as Claude Desktop’s <code>claude_desktop_config.json</code>. The agent’s ID
                      fills in once you create it. It needs Node 22 or newer. When the assistant starts, your browser opens and a
                      signer approves it for one hour.
                    </p>
                    <ConnectConfig
                      launcher={target!.launcher}
                      origin={target!.origin}
                      agent={null}
                      payNote="Pay needs an active allowance card."
                    />
                  </div>
                </li>
                <li>
                  <span className="agent-step-n">3</span>
                  <div>
                    <h3>Try a first prompt</h3>
                    {tryIt}
                  </div>
                </li>
              </ol>
            </section>
          )}
        </>
      )}
    </main>
  );
}
