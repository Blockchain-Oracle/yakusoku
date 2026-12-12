import Link from "next/link";
import { randomBytes, randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { agentClients } from "@/lib/db/schema";
import { consent } from "@/lib/server/agent-oauth";
import { digest } from "@/lib/server/agents";
import { moneyShort, moment } from "@/lib/format";

export const metadata = { title: "Connect an assistant", referrer: "no-referrer" };
export default async function Connect({ params, searchParams }: PageProps<"/[network]/[project]/agents/connect">) {
  const { network: n, project: p } = await params;
  const query = await searchParams,
    back = "/" + n + "/" + p + "/agents";
  const review = await consent(n, p, query);
  if (!review)
    return (
      <main className="desk stack">
        <h2>Check this request</h2>
        <p>Connect a signer on this project and reopen the link from the local launcher. Only active test agents can connect.</p>
        <Link href={back}>Back to agents</Link>
      </main>
    );
  const { req, agent, cards, account } = review;
  const pay = req.scope.includes("pay");
  async function authorize(form: FormData) {
    "use server";
    const current = await consent(n, p, query);
    if (!current) throw Error("That request is no longer available.");
    const { req, signer, agent, cards } = current;
    const url = new URL(req.redirect_uri);
    url.searchParams.set("state", req.state);
    if (form.get("decision") !== "allow") url.searchParams.set("error", "access_denied");
    else {
      const card = cards.find((c) => c.id === form.get("card"));
      if (req.scope.includes("pay") && (!agent.sealed || !card)) throw Error("The selected allowance isn’t active.");
      const code = randomBytes(32).toString("base64url");
      const { db } = await getDb();
      await db
        .insert(agentClients)
        .values({
          id: randomUUID(),
          agent: agent.id,
          approvedBy: signer,
          card: req.scope.includes("pay") ? card!.id : null,
          label: "Yakusoku local MCP",
          scope: req.scope,
          redirect: req.redirect_uri,
          codeHash: digest(code),
          challenge: req.code_challenge,
          clientId: req.client_id,
          expires: new Date(Date.now() + 120000),
        });
      url.searchParams.set("code", code);
    }
    redirect(url.href);
  }
  return (
    <main className="product-page benefits">
      <section className="ledger-box">
        <h2>Connect {agent.name} to Yakusoku local MCP?</h2>
        <p>
          {account} · {n} · 1 hour
        </p>
        <p>
          Only approve a connection you started on this computer. This lets the local assistant read approved recipients and allowance
          information.
        </p>
        {req.scope.includes("propose") && <p>It can propose payments for your signers to review.</p>}
        <form action={authorize} className="campaign-form mt-5">
          {pay && (
            <>
              <p>It can pay without another signature, within one card’s limits. Fees count against the allowance.</p>
              {agent.sealed && cards.length ? (
                <label>
                  Spending card
                  <select required name="card" defaultValue="">
                    <option value="" disabled>
                      Choose one
                    </option>
                    {cards.map((c) => (
                      <option key={c.id} value={c.id}>
                        Card {c.number} · {moneyShort("lovelace", c.spendable).text} available · ends {moment(c.until!)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p>Payment access requires a funded, time-limited card with named payees on a hosted test wallet.</p>
              )}
              {cards.map((c) => (
                <p key={c.id}>
                  Card {c.number} · {moneyShort("lovelace", c.cap).text} {c.periodLabel} · {c.payees?.map((x) => x.label).join(", ")}
                </p>
              ))}
            </>
          )}
          <div className="reward-tools">
            <button disabled={pay && (!agent.sealed || !cards.length)} name="decision" value="allow" className="pill primary">
              Allow for one hour
            </button>
            <button formNoValidate name="decision" value="deny" className="pill">
              Cancel
            </button>
          </div>
        </form>
      </section>
    </main>
  );
}
