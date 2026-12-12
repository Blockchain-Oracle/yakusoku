// Server configuration, read once at start. One key is required (the Demeter preprod port key);
// everything else defaults (NET-07, NET-09). The repo's own `.env.local` and `.env` are read
// here because Next only loads env files from web/, and the key lives at the repo root.

import { existsSync } from "node:fs";
import path from "node:path";
import { config as loadDotenv } from "dotenv";

export type NetworkName = "preprod" | "mainnet";

export type NetworkConfig =
  | { name: NetworkName; enabled: true; key: string }
  | { name: NetworkName; enabled: false; reason: string };

export type ServerConfig = {
  repoRoot: string;
  dataDir: string;
  databaseUrl: string | null;
  networks: Record<NetworkName, NetworkConfig>;
  accessPassphrase: string | null;
  noindex: boolean;
  pollMs: number;
  /** The local devnet, only when the scaffold's .env seam names one on this machine (never hosted). */
  devnet: { indexerUrl: string; adminUrl?: string } | null;
  /** The public origin, for sign-in messages and links (BETTER_AUTH_URL or the request's). */
  publicUrl: string | null;
  /** The preprod test-funds drip's wallet (NET-04), when DRIP_MNEMONIC is set. Never on mainnet. */
  drip: { words: string[] } | null;
  /** Resend (D-MAIL), when RESEND_API_KEY and EMAIL_FROM are both set. Sends also need publicUrl. */
  email: { key: string; from: string } | null;
  /** The bare domain the hosted app answers on (ROOT_DOMAIN, e.g. yakusoku.ink): routes app. and docs. */
  rootDomain: string | null;
};

const g = globalThis as unknown as { __ykConfig?: ServerConfig };

export function repoRoot(): string {
  // web/ is one level under the repo root; `next start` runs from web/.
  return path.resolve(/*turbopackIgnore: true*/ process.cwd(), "..");
}

/** Load ../.env.local then ../.env without overriding anything already in the environment. */
export function loadRootEnv(): void {
  const root = repoRoot();
  for (const f of [".env.local", ".env"]) {
    const p = path.join(/*turbopackIgnore: true*/ root, f);
    if (existsSync(p)) loadDotenv({ path: p, override: false, quiet: true });
  }
}

export function getConfig(): ServerConfig {
  if (g.__ykConfig) return g.__ykConfig;
  loadRootEnv();
  const preprodKey = (process.env.DEMETER_API_KEY ?? "").trim();
  const mainnetKey = (process.env.DEMETER_API_KEY_MAINNET ?? "").trim();
  const cfg: ServerConfig = {
    repoRoot: repoRoot(),
    dataDir: path.resolve(/*turbopackIgnore: true*/ process.env.DATA_DIR || path.join(/*turbopackIgnore: true*/ process.cwd(), ".data")),
    databaseUrl: (process.env.DATABASE_URL ?? "").trim() || null,
    networks: {
      preprod: preprodKey
        ? { name: "preprod", enabled: true, key: preprodKey }
        : { name: "preprod", enabled: false, reason: "No DEMETER_API_KEY in .env.local, so preprod is off." },
      mainnet: mainnetKey
        ? { name: "mainnet", enabled: true, key: mainnetKey }
        : { name: "mainnet", enabled: false, reason: "No mainnet key (DEMETER_API_KEY_MAINNET), so mainnet is off." },
    },
    accessPassphrase: (process.env.ACCESS_PASSPHRASE ?? "").trim() || null,
    noindex: process.env.NOINDEX === "1",
    pollMs: Number(process.env.FOLLOW_POLL_MS || 10_000),
    devnet: (process.env.INDEXER_URL ?? "").trim()
      ? { indexerUrl: process.env.INDEXER_URL!.trim(), adminUrl: (process.env.YACI_ADMIN_URL ?? "").trim() || undefined }
      : null,
    publicUrl: (process.env.BETTER_AUTH_URL ?? process.env.PUBLIC_URL ?? "").trim() || null,
    drip: (process.env.DRIP_MNEMONIC ?? "").trim().split(/\s+/).length >= 12 ? { words: process.env.DRIP_MNEMONIC!.trim().split(/\s+/) } : null,
    email:
      (process.env.RESEND_API_KEY ?? "").trim() && (process.env.EMAIL_FROM ?? "").trim()
        ? { key: process.env.RESEND_API_KEY!.trim(), from: process.env.EMAIL_FROM!.trim() }
        : null,
    rootDomain: (process.env.ROOT_DOMAIN ?? "").trim().toLowerCase() || null,
  };
  g.__ykConfig = cfg;
  return cfg;
}

/** Every secret value the app knows, for scrubbing log lines and errors. */
export function secretValues(): string[] {
  const c = getConfig();
  const out: string[] = [];
  for (const n of Object.values(c.networks)) if (n.enabled) out.push(n.key);
  if (c.databaseUrl) out.push(c.databaseUrl);
  if (c.drip) out.push(c.drip.words.join(" "));
  if (c.email) out.push(c.email.key);
  return out;
}
