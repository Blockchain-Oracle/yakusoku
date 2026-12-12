#!/usr/bin/env node
// OAuth with PKCE for a single local MCP process. Never put the grant on disk or in a tool result.
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { spawn } from "node:child_process";
import { once } from "node:events";

const [base, agent, permission = "read"] = process.argv.slice(2);
const scope = { read: "read", propose: "read propose", pay: "read propose pay" }[permission];
const origin = new URL(base).origin;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) && !origin.startsWith("https://")) throw Error("Use HTTPS or local 127.0.0.1.");
if (!agent || !scope) throw Error("Pass the app origin, agent ID and read, propose or pay.");
const challenge = randomBytes(32).toString("base64url"),
  state = randomBytes(24).toString("base64url");
const callback = createServer();
callback.listen(0, "127.0.0.1");
await once(callback, "listening");
const redirect_uri = "http://127.0.0.1:" + callback.address().port + "/callback";
const client_id = "yakusoku-local",
  resource = origin + "/api/mcp";
const url = new URL("/api/oauth/authorize", origin);
url.search = new URLSearchParams({
  agent,
  scope,
  resource,
  response_type: "code",
  code_challenge: createHash("sha256").update(challenge).digest("base64url"),
  code_challenge_method: "S256",
  client_id,
  redirect_uri,
  state,
});
const ready = new Promise((resolve, reject) => {
  const timer = setTimeout(() => {
    callback.close();
    reject(Error("Authorization timed out."));
  }, 120000);
  let used = false;
  callback.on("request", async (req, res) => {
    const u = new URL(req.url, redirect_uri);
    if (
      used ||
      req.method !== "GET" ||
      u.pathname !== "/callback" ||
      u.searchParams.get("state") !== state ||
      u.host !== req.headers.host
    ) {
      res.writeHead(400);
      res.end();
      return;
    }
    used = true;
    clearTimeout(timer);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    try {
      const code = u.searchParams.get("code");
      if (!code) throw Error();
      const response = await fetch(origin + "/api/oauth/token", {
        method: "POST",
        body: new URLSearchParams({
          client_id,
          resource,
          redirect_uri,
          grant_type: "authorization_code",
          code_verifier: challenge,
          code,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      const token = (await response.json()).access_token;
      if (!response.ok || !token) throw Error();
      res.end("Connected to Yakusoku for one hour. Close this tab to return to your assistant.");
      resolve(token);
    } catch {
      res.end("Connection cancelled or expired.");
      reject(Error("Connection was not authorized."));
    } finally {
      callback.close();
    }
  });
});
const open = process.platform === "darwin" ? "open" : process.platform === "win32" ? "explorer.exe" : "xdg-open";
const child = spawn(open, [url.href], { stdio: "ignore" });
child.on("error", () => {
  console.error("Open the launcher on a computer with a browser.");
  callback.close();
  process.exit(1);
});
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })[Symbol.asyncIterator]();
let token;
try {
  token = await ready;
} catch {
  console.error("No connection. Restart the tool to try again.");
  process.exit(1);
}
for await (const line of lines) {
  let msg;
  try {
    msg = JSON.parse(line);
    const r = await fetch(resource, {
      method: "POST",
      redirect: "error",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: line,
      signal: AbortSignal.timeout(75000),
    });
    if (r.status === 202) continue;
    if (!r.ok) throw Error();
    process.stdout.write(JSON.stringify(await r.json()) + "\n");
  } catch {
    if (msg?.id != null)
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          error: { code: -32603, message: "Check the connection and original request status before retrying." },
        }) + "\n",
      );
  }
}
