export const localClient = "yakusoku-local";
export type Approval = {
  agent: string;
  client_id: string;
  redirect_uri: string;
  scope: string;
  code_challenge: string;
  code_challenge_method: string;
  state: string;
  response_type: string;
  resource: string;
};
export function authRequest(raw: Record<string, unknown>, origin: string): Approval | null {
  const pick = (key: string) => (typeof raw[key] === "string" ? raw[key] : "");
  const req = Object.fromEntries(
    [
      "agent",
      "client_id",
      "redirect_uri",
      "scope",
      "code_challenge",
      "code_challenge_method",
      "state",
      "response_type",
      "resource",
    ].map((k) => [k, pick(k)]),
  ) as Approval;
  if (
    !/^[a-f0-9-]{36}$/.test(req.agent) ||
    req.client_id !== localClient ||
    req.response_type !== "code" ||
    req.resource !== origin + "/api/mcp" ||
    req.code_challenge_method !== "S256" ||
    !/^[-_a-zA-Z0-9]{43}$/.test(req.code_challenge) ||
    !/^[-_a-zA-Z0-9]{20,160}$/.test(req.state)
  )
    return null;
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/callback$/.test(req.redirect_uri)) return null;
  try {
    if (new URL(req.redirect_uri).href !== req.redirect_uri) return null;
  } catch {
    return null;
  }
  if (!["read", "read propose", "read propose pay"].includes(req.scope)) return null;
  return req;
}
