import { agentOrigin } from "@/lib/server/agent-oauth";
export async function GET() {
  const origin = await agentOrigin();
  return Response.json({
    resource: origin + "/api/mcp",
    authorization_servers: [origin],
    scopes_supported: ["read", "propose", "pay"],
    bearer_methods_supported: ["header"],
  });
}
