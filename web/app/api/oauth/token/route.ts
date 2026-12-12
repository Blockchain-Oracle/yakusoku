import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { agentClients as clients } from "@/lib/db/schema";
import { digest } from "@/lib/server/agents";
import { agentOrigin } from "@/lib/server/agent-oauth";
import { localClient } from "@/lib/agent-oauth";
export async function POST(request: Request) {
  const reply = (data: object, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  const invalid = () => reply({ error: "invalid_grant" }, 400);
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) return invalid();
  const raw = await request.text();
  if (raw.length > 3000) return invalid();
  const f = new URLSearchParams(raw),
    verifier = f.get("code_verifier") ?? "",
    code = f.get("code") ?? "";
  if (
    f.get("grant_type") !== "authorization_code" ||
    f.get("client_id") !== localClient ||
    f.get("resource") !== (await agentOrigin()) + "/api/mcp" ||
    !/^[a-zA-Z0-9_-]{43,128}$/.test(verifier) ||
    !/^[-_a-zA-Z0-9]{43}$/.test(code)
  )
    return invalid();
  const token = randomBytes(32).toString("base64url");
  const { db } = await getDb();
  const [grant] = await db
    .update(clients)
    .set({ codeHash: null, tokenHash: digest(token), expires: new Date(Date.now() + 3600000) })
    .where(
      and(
        eq(clients.codeHash, digest(code)),
        eq(clients.clientId, localClient),
        eq(clients.challenge, digest(verifier)),
        eq(clients.redirect, f.get("redirect_uri") ?? ""),
        gt(clients.expires, new Date()),
        isNull(clients.revokedAt),
      ),
    )
    .returning({ scope: clients.scope });
  if (!grant) return invalid();
  return reply({ access_token: token, token_type: "Bearer", scope: grant.scope, expires_in: 3600 });
}
