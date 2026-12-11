// Deploys Yakusoku to a public network: opens the deployment's own account
// (its scripts are applied to its control policy, so an account is what puts
// them on chain), then writes every script it owns into
// deployments/<network>.json and the README's address table.
//
//   npx tsx scripts/deploy.ts preprod
//
// Signs with MNEMONIC (.env.local) through Demeter (DEMETER_API_KEY), never
// the local devnet. Re-running is safe: an account already recorded and on
// chain is not opened again, only its records are rewritten.

import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { deserializeAddress, TxBuilder, TxPlanError, TxBuildError } from "@meshsdk/core";

import { type AccountRef, type AccountSetup, planAccount, STORED } from "../src/account/create.js";
import { ADA } from "../src/account/data.js";
import { sendInOrder } from "../src/account/send.js";
import { loadAccount } from "../src/account/state.js";
import { type Deployment, emptyDeployment, NETWORK_MAGIC, parseDeployment, type ScriptDeployment } from "../src/deployments.js";
import { createWalletFromEnv, loadEnv, resolveNetwork } from "../src/node.js";

const network = process.argv[2] as "preprod" | "mainnet";
if (network !== "preprod" && network !== "mainnet") {
  console.error("Usage: deploy preprod|mainnet");
  process.exit(1);
}

// Never the devnet: a deploy goes to the public network named.
process.env.INDEXER_URL = "";
process.env.CARDANO_NETWORK = network;

const root = join(import.meta.dirname, "..", "..");
const file = join(root, "deployments", `${network}.json`);
const ACCOUNT = "yakusoku";
const ada = (l: bigint) => `₳${(Number(l) / 1_000_000).toLocaleString("en", { maximumFractionDigits: 2 })}`;

async function main() {
  const env = loadEnv();
  if (!env.ok) throw new Error(`Missing configuration: ${env.missing.join(", ")}`);
  const { wallet, provider } = await createWalletFromEnv(env.env);
  const builder = new TxBuilder({ network: await resolveNetwork(env.env, provider), provider });
  const address = await wallet.getChangeAddress();
  const key = deserializeAddress(address).pubKeyHash;
  const deployment: Deployment = existsSync(file) ? parseDeployment(JSON.parse(readFileSync(file, "utf8")), file) : emptyDeployment(network);

  let recorded = deployment.accounts[ACCOUNT];
  let ref: AccountRef | null = recorded ? { seeds: recorded.seeds, settings: recorded.settings } : null;
  if (ref) {
    try {
      await loadAccount(provider, ref);
      console.log(`The ${ACCOUNT} account is already on ${network}; rewriting its records.`);
    } catch {
      ref = null;
    }
  }

  if (!ref) {
    // The deployment's own account: the deploy key alone, a day's notice,
    // paying only back to itself. It holds nothing but its opening.
    const setup: AccountSetup = {
      members: [key],
      threshold: 1,
      overseers: [],
      overseerThreshold: 0,
      noticeMs: 86_400_000,
      payees: [address],
      maxFee: 3_000_000,
      deposits: [],
      opening: 5_000_000n,
      terms: {
        endDate: null,
        returnAddress: address,
        treasuryFunded: false,
        mode: { kind: "team" },
        assets: [{ asset: ADA, interval: 30 * 86_400_000, cap: 100_000_000n, tiers: [] }],
        payees: [],
        scheduleTo: [],
        revenue: null,
      },
    };
    const held = (await wallet.getUtxos()).reduce((s, u) => s + BigInt(u.output.amount.find((a) => a.unit === "lovelace")?.quantity ?? 0), 0n);
    let planned;
    try {
      planned = await planAccount(builder, wallet, setup, { networkId: env.env.networkId });
    } catch (e) {
      if ((e instanceof TxBuildError || e instanceof TxPlanError) && /insufficient|not enough|INSUFFICIENT/i.test(`${e.code} ${e.message}`)) {
        throw new Error(
          `The deploy wallet holds ${ada(held)}, not enough to open the account (about ₳120: reference scripts, records, stake deposits and fees). Fund ${address} and run again.`,
        );
      }
      throw e;
    }
    const { plan } = planned;
    for (const step of plan.steps) console.log(`  ${step.name.padEnd(8)} ${String(step.tx.length / 2).padStart(6)} B  fee ${ada(step.fee)}`);
    const hashes = await sendInOrder(plan, wallet, provider, { onStep: (n, h) => console.log(`  landed ${n.padEnd(8)} ${h}`) });
    ref = planned.ref;
    recorded = { a: planned.account.a, seeds: ref.seeds, settings: ref.settings, opened: hashes };
  }

  const loaded = await loadAccount(provider, ref);
  const s = loaded.scripts;
  const addressOf: Record<string, string> = {
    account: s.addresses.control,
    wallet: s.addresses.wallet,
    stream: s.addresses.stream,
    vesting: s.addresses.vesting,
    claims: s.addresses.claims,
    homebound: s.addresses.homebound,
    revenueIn: s.addresses.revenue,
    store: s.addresses.store,
    signers: s.addresses.signers,
    terms: s.addresses.terms,
  };
  const minting = new Set(["account", "signers", "terms", "wallet", "claims"]);
  const scripts: Record<string, ScriptDeployment> = {};
  for (const [name, script] of Object.entries(s.scripts)) {
    const stored = (STORED as readonly string[]).includes(name) ? loaded.stored[name as (typeof STORED)[number]] : undefined;
    scripts[name] = {
      hash: script.hash,
      plutusVersion: script.version as "V3",
      address: addressOf[name] ?? null,
      policyId: minting.has(name) ? script.hash : null,
      parameters: name === "account" ? { seed: `${ref.seeds.control.txHash}#${ref.seeds.control.outputIndex}` } : { a: s.a },
      referenceScript: stored ? { txHash: stored.txHash, index: stored.outputIndex } : null,
      sizeBytes: script.code.length / 2,
    };
  }

  const measuredFile = join(root, "deployments", "measurements.json");
  const measurements = existsSync(measuredFile) ? JSON.parse(readFileSync(measuredFile, "utf8")).transactions : deployment.measurements;
  const next: Deployment = {
    ...deployment,
    networkMagic: NETWORK_MAGIC[network],
    updatedAt: new Date().toISOString(),
    commit: execSync("git rev-parse HEAD", { cwd: root }).toString().trim(),
    referenceScriptAddress: s.addresses.store,
    scripts,
    accounts: { ...deployment.accounts, [ACCOUNT]: recorded! },
    measurements,
  };
  writeFileSync(file, JSON.stringify(parseDeployment(next, file), null, 2) + "\n");
  console.log(`Wrote ${file}`);
  writeReadmeTable(next);
}

/** The README's address table for this network, between its markers. */
function writeReadmeTable(d: Deployment) {
  const readme = join(root, "README.md");
  const start = `<!-- deployments:${d.network}:start -->`;
  const end = `<!-- deployments:${d.network}:end -->`;
  const explorer = d.network === "mainnet" ? "https://cardanoscan.io" : "https://preprod.cardanoscan.io";
  const rows = Object.entries(d.scripts).map(([name, x]) => {
    const where = x.address ? `[${x.address.slice(0, 20)}…](${explorer}/address/${x.address})` : "–";
    const ref = x.referenceScript ? `[${x.referenceScript.txHash.slice(0, 10)}…#${x.referenceScript.index}](${explorer}/transaction/${x.referenceScript.txHash})` : "–";
    return `| \`${name}\` | \`${x.hash}\` | ${where} | ${ref} | ${x.sizeBytes ?? "–"} |`;
  });
  const table = [
    start,
    `Applied to the \`${ACCOUNT}\` account (control policy \`${Object.values(d.accounts)[0]?.a ?? "–"}\`), written by \`just -f off-chain/Justfile deploy ${d.network}\` at commit \`${d.commit?.slice(0, 7)}\`.`,
    "",
    "| Script | Hash | Address | Reference script | Bytes |",
    "|---|---|---|---|---|",
    ...rows,
    end,
  ].join("\n");
  let text = readFileSync(readme, "utf8");
  if (text.includes(start)) text = text.replace(new RegExp(`${start}[\\s\\S]*?${end}`), table);
  else text = text.replace("## Network", `## Deployed on ${d.network}\n\n${table}\n\n## Network`);
  writeFileSync(readme, text);
  console.log("Updated the README's address table");
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
