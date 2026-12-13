// Checks a recorded deployment against this checkout's code and the live chain. Read-only: no wallet,
// nothing signed, nothing spent.
//
//   npx tsx scripts/check-deployment.ts preprod      (or mainnet)
//
// For every script in deployments/<network>.json it checks two things:
//   1. the hash this checkout's compiled blueprint derives for the recorded account equals the recorded hash;
//   2. the reference script on chain carries exactly that script (found by its hash at the account's store).
// It also reads the account's control, signer and terms records from the chain.
//
// Needs one read key: DEMETER_API_KEY for preprod, DEMETER_API_KEY_MAINNET for mainnet, from the
// environment or ../.env.local. Without it, it stops and says so: a missing key is never a pass.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "dotenv";
import { loadAccount } from "../src/account/state.js";
import { parseDeployment } from "../src/deployments.js";
import { openChain } from "../src/server.js";

const network = process.argv[2];
if (network !== "preprod" && network !== "mainnet") {
  console.error("Usage: check-deployment preprod|mainnet");
  process.exit(2);
}
const root = join(import.meta.dirname, "..", "..");
const keyName = network === "mainnet" ? "DEMETER_API_KEY_MAINNET" : "DEMETER_API_KEY";
const local = existsSync(join(root, ".env.local")) ? parse(readFileSync(join(root, ".env.local"))) : {};
const key = (process.env[keyName] || local[keyName] || "").trim();
const fail = (lines: string[]): never => {
  console.error(lines.join("\n"));
  process.exit(1);
};

if (!key)
  fail([
    `✗ Not checked: ${keyName} is not set, so the ${network} chain can't be read.`,
    `  Get a free key: sign in at https://demeter.run, add a "Cardano Blockfrost" port on ${network},`,
    `  and put the port's key in .env.local as ${keyName}=… (or export it). Then run this again.`,
  ]);

const file = join(root, "deployments", `${network}.json`);
const deployment = parseDeployment(JSON.parse(readFileSync(file, "utf8")), file);
const recorded = deployment.accounts.yakusoku;
const names = Object.keys(deployment.scripts);
if (!recorded || names.length === 0)
  fail([
    `✗ Not checked: deployments/${network}.json records no deployment yet.`,
    `  Deploy first (signs with MNEMONIC through Demeter): just -f off-chain/Justfile deploy ${network}`,
  ]);

console.log(`▶ ${network} · deployments/${network}.json (recorded at commit ${deployment.commit?.slice(0, 7) ?? "?"})`);
const chain = await openChain({ network, key });
const tip = await chain.provider.fetchBlockInfo?.("latest").catch(() => null);
let loaded: Awaited<ReturnType<typeof loadAccount>>;
try {
  loaded = await loadAccount(chain.provider, { seeds: recorded!.seeds, settings: recorded!.settings });
} catch (e) {
  fail([`✗ The recorded account could not be read from ${network}: ${e instanceof Error ? e.message : String(e)}`]);
}
console.log(`  account records found on chain${tip?.height ? ` (block ${tip.height})` : ""}`);

let bad = 0;
for (const name of names) {
  const want = deployment.scripts[name];
  const derived = (loaded!.scripts.scripts as Record<string, { hash: string } | undefined>)[name];
  const problems: string[] = [];
  if (!derived) problems.push("this checkout derives no such script");
  else if (derived.hash !== want.hash) problems.push(`code derives ${derived.hash.slice(0, 12)}…, record says ${want.hash.slice(0, 12)}…`);
  if (want.referenceScript) {
    const found = (loaded!.stored as Record<string, { txHash: string; outputIndex: number } | undefined>)[name];
    if (!found) problems.push("its reference script isn't on chain");
    else if (found.txHash !== want.referenceScript.txHash || found.outputIndex !== want.referenceScript.index)
      problems.push(`reference script is at ${found.txHash.slice(0, 10)}…#${found.outputIndex}, record says ${want.referenceScript.txHash.slice(0, 10)}…#${want.referenceScript.index}`);
  }
  const where = want.referenceScript ? `reference script ${want.referenceScript.txHash.slice(0, 10)}…#${want.referenceScript.index}` : "applied in place (no reference script)";
  if (problems.length) bad++;
  console.log(`  ${problems.length ? "✗" : "✓"} ${name.padEnd(13)} ${want.hash.slice(0, 16)}…  ${problems.length ? problems.join("; ") : where}`);
}

if (bad) fail([`✗ ${bad} of ${names.length} scripts on ${network} don't match this checkout.`]);
const stored = names.filter((n) => deployment.scripts[n].referenceScript).length;
console.log(`✓ ${network}: all ${names.length} recorded hashes match this checkout's code; the account's records and its ${stored} reference scripts are on chain.`);
