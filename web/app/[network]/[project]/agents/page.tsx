import Link from "next/link";
import { projectContext } from "@/lib/server/project";
import { agentDirectory, agentCards } from "@/lib/server/agents";
import { Art } from "@/components/app/art";
import { CopyText } from "@/components/app/copy-text";
import { moment, moneyShort } from "@/lib/format";
import { shortAddress } from "@/lib/address";
import { isNetwork, NETWORK } from "@/lib/networks";
import { editAgent } from "./actions";
export const metadata = { title: "Agents" };
const ada = (q: string) => moneyShort("lovelace", q).text;
export default async function Agents({ params, searchParams }: PageProps<"/[network]/[project]/agents">) {
  const { network, project } = await params;
  const ctx = await projectContext(network, project);
  if (!isNetwork(network) || ctx.kind !== "open") return <main className="desk">Open this account to review spending controls.</main>;
  const canManage = ctx.role === "signer" && !!ctx.viewer && network !== "mainnet" && ctx.view.mode !== "community";
  const base = "/" + network + "/" + project,
    act = editAgent.bind(null, network, project);
  const { error } = await searchParams;
  const list = canManage ? await agentDirectory(network, project) : [];
  const cards = list.length ? (await agentCards(network, project)).cards : [];
  return (
    <main className="product-page benefits">
      <section className="reward-stage">
        <div>
          <div className="reward-label">
            {NETWORK[network].label} · {ctx.view.name}
          </div>
          <h1>Agents</h1>
          <p>Give an assistant a spending card, decide who it can pay and review every request.</p>
          {canManage && (
            <div className="reward-tools">
              <a className="pill primary" href="#new-agent">
                Add agent
              </a>
              <Link className="pill" href={base + "/cards"}>
                Spending cards
              </Link>
            </div>
          )}
        </div>
        <Art name="agent" />
      </section>
      {typeof error === "string" && <p role="alert">{error.slice(0, 130)}</p>}
      {!canManage ? (
        <section className="ledger-box">
          <h2>Signer access</h2>
          <p>Signers on a team or company can connect agents on a test network.</p>
        </section>
      ) : (
        <>
          {list.map((a) => {
            const owned = cards.filter((c) => c.holder.key === a.key && c.state !== "revoked" && c.state !== "abandoned");
            return (
              <section className="ledger-box scroll-mt-28" id={a.id} key={a.id}>
                <div className="reward-line flex-wrap">
                  <h2>{a.name}</h2>
                  <span>{a.revoked ? "Disconnected" : a.hosted ? "Hosted test wallet" : "Self-managed wallet"}</span>
                </div>
                <CopyText text={a.address} label={shortAddress(a.address)} />
                {!a.revoked && !owned.length && (
                  <p>This agent has no allowance. Choose the recipients, spending limit and end date before funding a card.</p>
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
                {!a.revoked && (
                  <>
                    <div className="reward-tools flex-wrap">
                      {!owned.length && (
                        <Link className="pill primary" href={base + "/cards/new?agent=" + a.id}>
                          Issue allowance card
                        </Link>
                      )}
                      <details>
                        <summary className="cursor-pointer underline">Connect with MCP</summary>
                        <p>
                          In the local MCP launcher, choose this agent ID. Review the requested permissions in your browser. Payment
                          access requires a hosted test wallet, a funded card with named payees and an expiry, and separate ADA for
                          collateral.
                        </p>
                        <p>
                          From the repository, run the launcher with the app origin, agent ID and <code>read</code>,{" "}
                          <code>propose</code> or <code>pay</code>. The browser asks a signer for permission.
                        </p>
                        <CopyText text={a.id} label="Copy agent ID" />
                      </details>
                    </div>
                    <h3 className="mt-5 font-semibold">Connected clients</h3>
                    {!a.grants.some((g) => !g.revoked && g.expires.getTime() > Date.now()) && <p>No current connections.</p>}
                    {a.grants
                      .filter((g) => !g.revoked && g.expires.getTime() > Date.now())
                      .map((g) => (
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
                      <summary className="cursor-pointer">Stop agent access</summary>
                      <p>
                        This disconnects all clients. Revoke the spending card separately to return its remaining funds. Payments
                        already submitted can still settle.
                      </p>
                      <form action={act}>
                        <input type="hidden" name="id" value={a.id} />
                        <button className="pill mt-3" name="action" value="remove">
                          Disconnect all clients and stop agent
                        </button>
                      </form>
                    </details>
                  </>
                )}
                <h3 className="mt-5 font-semibold">Recent activity</h3>
                {!a.log.length && <p>No requests recorded yet.</p>}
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
          <section className="ledger-box scroll-mt-28" id="new-agent">
            <h2>Add an agent</h2>
            <form action={act} className="campaign-form mt-5">
              <label>
                Agent name
                <input required maxLength={45} name="name" placeholder="Operations assistant" />
              </label>
              <label>
                Wallet
                <select name="mode">
                  <option value="hosted">New hosted test wallet</option>
                  <option value="own">Existing separate wallet for proposals and reads</option>
                </select>
              </label>
              <label>
                Existing agent address, if using one
                <input name="address" placeholder="addr_test…" />
              </label>
              <p>
                Hosted keys are encrypted on the server. Use a dedicated wallet and test funds only. Creating an agent grants no
                spending rights.
              </p>
              <button className="pill primary" name="action" value="create">
                Create agent
              </button>
            </form>
          </section>
        </>
      )}
    </main>
  );
}
