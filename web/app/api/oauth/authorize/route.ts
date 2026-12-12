import { authRequest } from "@/lib/agent-oauth";
import { agentOrigin } from "@/lib/server/agent-oauth";
import { byAgent } from "@/lib/server/agents";
export async function GET(request: Request) {
  const origin = await agentOrigin();
  const req = authRequest(Object.fromEntries(new URL(request.url).searchParams), origin);
  const agent = req ? await byAgent(req.agent) : null;
  if (!req || !agent) return Response.json({ error: "invalid_request" }, { status: 400 });
  const route = new URL("/" + agent.network + "/" + agent.project + "/agents/connect", origin);
  route.search = new URLSearchParams({ ...req }).toString();
  return Response.redirect(route, 302);
}
