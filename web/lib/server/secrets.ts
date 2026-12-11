// The session secret and the agent-key secret (NET-09). Locally they are made on first run and kept
// in ./.data/secrets.json. Hosted (DATABASE_URL set) they must come from the environment: a
// container's ./.data is gone after a redeploy, which would sign everyone out and make stored agent
// keys unreadable.

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { getConfig } from "./config";

export type Secrets = { sessionSecret: string; agentKeySecret: string };

const g = globalThis as unknown as { __ykSecrets?: Secrets };

export function getSecrets(): Secrets {
  if (g.__ykSecrets) return g.__ykSecrets;
  const cfg = getConfig();
  const fromEnv = {
    sessionSecret: (process.env.SESSION_SECRET ?? "").trim(),
    agentKeySecret: (process.env.AGENT_KEY_SECRET ?? "").trim(),
  };
  if (fromEnv.sessionSecret && fromEnv.agentKeySecret) return (g.__ykSecrets = fromEnv);
  if (cfg.databaseUrl) {
    throw new Error(
      "DATABASE_URL is set, so SESSION_SECRET and AGENT_KEY_SECRET must be set too (a hosted container loses ./.data on redeploy). Make each with `openssl rand -hex 32`.",
    );
  }
  mkdirSync(cfg.dataDir, { recursive: true });
  const file = path.join(/*turbopackIgnore: true*/ cfg.dataDir, "secrets.json");
  let stored: Partial<Secrets> = {};
  if (existsSync(file)) stored = JSON.parse(readFileSync(file, "utf8")) as Partial<Secrets>;
  const secrets: Secrets = {
    sessionSecret: fromEnv.sessionSecret || stored.sessionSecret || randomBytes(32).toString("hex"),
    agentKeySecret: fromEnv.agentKeySecret || stored.agentKeySecret || randomBytes(32).toString("hex"),
  };
  if (secrets.sessionSecret !== stored.sessionSecret || secrets.agentKeySecret !== stored.agentKeySecret) {
    writeFileSync(file, JSON.stringify(secrets, null, 2), { mode: 0o600 });
  }
  return (g.__ykSecrets = secrets);
}
