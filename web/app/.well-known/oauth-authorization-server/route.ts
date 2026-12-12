import { agentOrigin } from "@/lib/server/agent-oauth";
export async function GET() {
  const issuer = await agentOrigin();
  return Response.json({
    issuer,
    authorization_endpoint: issuer + "/api/oauth/authorize",
    token_endpoint: issuer + "/api/oauth/token",
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code"],
    scopes_supported: ["read", "propose", "pay"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
  });
}
