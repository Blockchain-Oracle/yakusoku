// The README's script table for one network, between its markers, from deployments/<network>.json.
// `deploy.ts` calls it after every deploy; run it alone to refresh the table from the record:
//
//   npx tsx scripts/readme-table.ts preprod      (or mainnet)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { type Deployment, parseDeployment } from "../src/deployments.js";

/** What each script does, in a line. Names are the keys deploy.ts records. */
export const SCRIPT_ROLE: Record<string, string> = {
  account: "Control policy: mints the account's one control NFT from a seed. Every other script is applied to it.",
  teamAuth: "Lets the signers propose a change to the signers or terms record.",
  applyNoClose: "Applies a proposed change once the notice period is over; can't close a record early.",
  accountAdmin: "Wallet admin: swaps the rules only to the exact new terms, closes only to the return address.",
  stakeGuard: "Stake credential of every account address: delegation needs the signers' threshold, rewards only go home.",
  store: "Holds the account's reference scripts; one leaves only by sending its ada home.",
  stream: "Holds vesting streams and token locks, paying out on their schedule.",
  milestone: "Holds grant tranches; releases one when enough reviewers or the arbiter sign, with the evidence's fingerprint.",
  airdrop: "Airdrop shards: pays each listed claimant once; after the end, the rest goes home.",
  points: "Mints the points a payment into the wallet earns, and burns them.",
  home: "Locker of every vesting the account makes: what leaves arrives home.",
  homebound: "Where accepted points or coupons are sent; the only way out is a deposit into the account.",
  claims: "Claim seasons: a cumulative root, a dispute window, then each claim paid once.",
  revenueIn: "Receives revenue for a revenue-share season.",
  allowanceAdmin: "Card admin: any one signer can revoke a card, and everything on it goes home.",
  bondAdmin: "The account as a membership bond's issuer, limited to what each bond's record allows.",
  signers: "Contracts Library Settings record: who signs and how many must.",
  terms: "Contracts Library Settings record: payees, caps per period, end date, return address, accepted assets.",
  wallet: "Contracts Library smart wallet: holds the balance and runs the rules the terms name.",
  vesting: "Contracts Library vesting: allocations that unlock on a schedule.",
  accountRules: "The account's main rule: current rules, not paused, before the end date, within caps, voted when required.",
  allowList: "Contracts Library allow-list: pays only listed payees.",
  feeCap: "Contracts Library fee cap: a payment's network fee stays under the cap.",
  depositList: "Contracts Library deposit list: which assets the treasury accepts.",
};

export function writeReadmeTable(d: Deployment, root: string, account = "yakusoku"): void {
  const readme = join(root, "README.md");
  const start = `<!-- deployments:${d.network}:start -->`;
  const end = `<!-- deployments:${d.network}:end -->`;
  const explorer = d.network === "mainnet" ? "https://cardanoscan.io" : "https://preprod.cardanoscan.io";
  const rows = Object.entries(d.scripts).map(([name, x]) => {
    const where = x.address ? `[${x.address}](${explorer}/address/${x.address})` : "–";
    const ref = x.referenceScript ? `[${x.referenceScript.txHash.slice(0, 10)}…#${x.referenceScript.index}](${explorer}/transaction/${x.referenceScript.txHash})` : "–";
    return `| \`${name}\` | ${SCRIPT_ROLE[name] ?? "–"} | \`${x.hash}\` | ${x.policyId ? "Yes" : "–"} | ${where} | ${ref} | ${x.sizeBytes ?? "–"} |`;
  });
  const table = [
    start,
    `Applied to the \`${account}\` account (control policy \`${Object.values(d.accounts)[0]?.a ?? "–"}\`), written by \`just -f off-chain/Justfile deploy ${d.network}\` at commit \`${d.commit?.slice(0, 7)}\`. Check it against your checkout with \`just test-deployment ${d.network}\`.`,
    "",
    "| Script | What it does | Hash | Hash is policy ID | Address | Reference script | Bytes |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    end,
  ].join("\n");
  let text = readFileSync(readme, "utf8");
  if (text.includes(start)) text = text.replace(new RegExp(`${start}[\\s\\S]*?${end}`), () => table);
  else if (text.includes("\n## Code map")) text = text.replace("\n## Code map", () => `\n### Deployed on ${d.network}\n\n${table}\n\n## Code map`);
  else throw new Error(`The README has no ${start} marker and no "## Code map" heading to put the table before.`);
  writeFileSync(readme, text);
  console.log(`Updated the README's ${d.network} script table`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const network = process.argv[2];
  if (network !== "preprod" && network !== "mainnet") {
    console.error("Usage: readme-table preprod|mainnet");
    process.exit(2);
  }
  const root = join(import.meta.dirname, "..", "..");
  const file = join(root, "deployments", `${network}.json`);
  const d = parseDeployment(JSON.parse(readFileSync(file, "utf8")), file);
  if (Object.keys(d.scripts).length === 0) {
    console.error(`deployments/${network}.json records no scripts yet; nothing to write.`);
    process.exit(1);
  }
  writeReadmeTable(d, root);
}
