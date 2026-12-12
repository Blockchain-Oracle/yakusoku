import "server-only";
import { headers } from "next/headers";
import { getConfig } from "./config";
import { projectContext } from "./project";
import { authRequest } from "../agent-oauth";
import { agentCards, byAgent } from "./agents";
import { isNetwork } from "../networks";
export async function agentOrigin() {
  const configured = getConfig().publicUrl;
  const h = (await headers()).get("host") ?? "";
  if (process.env.NODE_ENV !== "production" && /^127\.0\.0\.1:\d+$/.test(h)) return "http://" + h;
  if (configured) return new URL(configured).origin;
  if (/^(localhost|127\.0\.0\.1):\d+$/.test(h)) return "http://" + h;
  throw Error("Set the app origin before enabling MCP.");
}
export async function consent(n: string, slug: string, query: Record<string, unknown>) {
  const req = authRequest(query, await agentOrigin());
  if (!req || !isNetwork(n)) return null;
  const ctx = await projectContext(n, slug);
  if (
    ctx.kind !== "open" ||
    ctx.role !== "signer" ||
    !ctx.viewer ||
    ctx.view.closed ||
    ctx.view.paused ||
    ctx.view.mode === "community"
  )
    return null;
  const a = await byAgent(req.agent);
  if (!a || a.network !== n || a.project !== slug) return null;
  const cards = (await agentCards(n, slug)).cards.filter(
    (c) => c.holder.key === a.keyHash && c.state === "active" && c.until && c.until > Date.now() && c.payees?.length,
  );
  return { req, agent: a, signer: ctx.viewer.keyHash, account: ctx.view.name, cards };
}
