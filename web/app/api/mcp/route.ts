import { agentOrigin } from "@/lib/server/agent-oauth";
import { grantFor } from "@/lib/server/agents";
import { runTool, toolDefinitions } from "@/lib/server/agent-tools";

const versions = ["2025-11-25", "2025-06-18", "2025-03-26"];
const headers = { "Cache-Control": "no-store" };
export async function POST(request: Request) {
  const origin = await agentOrigin();
  if (request.headers.has("origin") && request.headers.get("origin") !== origin) return new Response(null, { status: 403 });
  const token = request.headers.get("authorization")?.match(/^Bearer ([\w-]{43})$/)?.[1];
  const auth = token ? await grantFor(token) : null;
  if (!auth)
    return new Response(null, {
      status: 401,
      headers: {
        ...headers,
        "WWW-Authenticate": 'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource/api/mcp"',
      },
    });
  let id: string | number | null = null;
  const error = (code: number, message: string, status = 400) =>
    Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status, headers });
  if (!request.headers.get("content-type")?.startsWith("application/json")) return error(-32600, "Use JSON.", 415);
  const version = request.headers.get("mcp-protocol-version");
  if (version && !versions.includes(version)) return error(-32600, "Unsupported protocol version.");
  const raw = await request.text();
  if (raw.length > 12000) return error(-32600, "Request too large.", 413);
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return error(-32700, "Invalid JSON.");
  }
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return error(-32600, "Invalid request.");
  if (msg.id === undefined && msg.method.startsWith("notifications/")) return new Response(null, { status: 202, headers });
  if (typeof msg.id !== "string" && typeof msg.id !== "number") return error(-32600, "Invalid request ID.");
  id = msg.id;
  const ok = (result: object) => Response.json({ jsonrpc: "2.0", id, result }, { headers });
  if (msg.method === "initialize")
    return ok({
      protocolVersion: versions.includes(msg.params?.protocolVersion) ? msg.params.protocolVersion : versions[0],
      capabilities: { tools: {} },
      serverInfo: { name: "yakusoku", version: "1.0.0" },
    });
  if (msg.method === "ping") return ok({});
  if (msg.method === "tools/list")
    return ok({ tools: toolDefinitions.filter((t) => t.name === "status" || auth.grant.scope.split(" ").includes(t.name)) });
  if (msg.method !== "tools/call") return error(-32601, "Method not found.", 200);
  const args = msg.params?.arguments ?? {},
    name = msg.params?.name;
  if (typeof name !== "string" || typeof args !== "object" || Array.isArray(args) || name.length > 40 || !/^\w+$/.test(name))
    return error(-32602, "Check tool arguments.", 200);
  try {
    const data = await runTool(auth, name, args);
    return ok({ content: [{ type: "text", text: JSON.stringify(data) }], isError: data.state === "refused" });
  } catch {
    return error(-32603, "Check the original request status before retrying.", 200);
  }
}
