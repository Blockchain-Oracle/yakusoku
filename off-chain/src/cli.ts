// Yakusoku from a terminal. It talks to the local devnet when one is up
// (INDEXER_URL in ../.env), else to Demeter, and signs with the wallet in
// MNEMONIC (.env.local). Accounts and the lists they keep live in accounts/.
// Run with no command for the chain, wallet and blueprint; `help` for this.

import { bundledBlueprint } from "./blueprint.js";
import { explain } from "./account/refusals.js";
import { loadEnv } from "./node.js";
import { accountCommand } from "./cli/account.js";
import { bondCommand } from "./cli/bond.js";
import { cardCommand } from "./cli/cards.js";
import { dropCommand } from "./cli/drops.js";
import { session } from "./cli/kit.js";
import { scheduleCommand } from "./cli/schedules.js";
import { tokenCommand } from "./cli/token.js";

const HELP = `Yakusoku: one account, every way money leaves it, under rules the chain enforces.

Amounts: 12.5 is ada; 300@<policy><name> is 300 of a token. Times: now, +10m, +30d, or a date.
Signers: --sign <key hash or address>… (this wallet when none). A transaction that needs
signatures this wallet can't give is written to a file: the others run \`sign <file>\`,
the last one \`submit <file>\`. A refusal names the rule it broke.

The account
  open <setup.json>                         open it (six transactions, a seventh delegating a
                                            treasury-funded one to Abstain; accounts/<name>.json)
  show <name>                               balances, signers, rules, what is waiting
  deposit <name> <amount>…                  anyone; tokens only if the deposit list takes them
  pay <name> <address>=<amount>… [--sign]   one payment to several payees, under every rule
  pause|resume <name> [--sign]              one signer or overseer pauses; the threshold resumes
  delegate <name> [--pool <id>] [--drep abstain|no-confidence|<id>] [--sign]
                                            its ada's pool and vote; Abstain needs no one, the
                                            rest the threshold (a treasury-funded account: Abstain only)
  propose-signers <name> <threshold> <member>… [--sign]
  propose-terms <name> <changes.json> [--sign]   payees, caps, tiers, totals, deposits, revenue,
                                            points, end date, {"community": true}
  apply <name> signers|terms [--sign overseer…]   after the notice
  swap <name>                               anyone: puts the new rules in force after a terms change
  close <name> [--sign]                     everything home, the record kept
  sweep-store <name> [--sign]               after the close: the reference scripts' deposits home
  sign <file> | submit <file>               co-sign or send a transaction or a plan

Schedules
  stream <name> <address> <amount> --to <time> [--from now] [--cliff <time>] [--sign]
  streams <name> | stream-claim <name> [n] | stream-stop <name> [n|all] [--sign] | stream-move <name> <n> <address>
  vest <name> <address> <amount> --to <time> [--from now] [--recovery <time>] [--sign]
  vestings <name> | vest-claim <name> [n] | vest-recover <name>
  grant <name> <grant.json> [--sign]        milestones: reviewers, an arbiter, a deadline
  grants <name> | release <name> <n> [--evidence <text>] [--sign reviewer…] | grant-return <name>

Cards
  card-issue <name> <label> <holder> --cap <ada> [--every 30d] [--max-fee 1] [--until <time>] [--sign]
  cards <name> | card-fund <name> <label> <ada> [--sign] | card-pay <name> <label> <address>=<ada>…
  freeze|unfreeze <name> <label> [--sign] | card-revoke <name> <label> [--sign]

Out to many
  airdrop-open <name> <list.csv> --ends <time> [--shards K] [--asset <unit>] [--vest from..to] [--sign]
  airdrops <name> | airdrop-claim <name> <address>… | airdrop-return <name>
  season-open <name> <label> <list.csv|none> --ends <time> --budget <amount> [--window 1d] [--sign]
  seasons <name> | season-post <name> <label> <list.csv> [--sign] | season-claim <name> <label[,label...]> <address>
  season-topup <name> <label> <amount> | season-close <name> <label>
  revenue-sweep <name>                      anyone: the share to the holders' pot, the rest home
  points-buy <name> <ada> [--to <address>] | points-burn <name> <points>

Token and vote
  launch <name> <TICKER> "<name>" <supply> [--decimals 0] [--sign]   run again to move on
  dao-open <name> [--stake <unit>] [--draft 1d --voting 3d --tally 1d]
  dao-stake <name> <amount> | dao-propose <name> <address>=<amount>… | proposals <name>
  dao-accept|dao-end|dao-tally <name> <proposal> | dao-vote <name> <proposal> yes|no
  dao-execute <name> <proposal> [--sign]    pays what the holders voted for

Bond (a membership season on a CIP-113 core)
  bond-open <name> --principal <ada> --every <30d> --coupons <ada,…> [--core <file>] [--sign]
  bond-vault <name> <ada> [--sign] | bond-join <name> [--sign]

Personal membership (use the same --core <file> on devnet)
  member-status <name>
  member-join <name> --vault <txHash#index>
  member-collect <name> --certificate <txHash#index>
  member-retire <name> --certificate <txHash#index>
  member-redeem <name> --vault <txHash#index> --vouchers <txHash#index,…>`;

const GROUPS = [accountCommand, scheduleCommand, cardCommand, dropCommand, tokenCommand, bondCommand];

async function main(argv: string[]): Promise<void> {
  const [command, ...args] = argv;
  if (command === "help" || command === "--help" || command === "-h") return console.log(HELP);
  if (!command || command === "status") {
    console.log(bundledBlueprint ? `Blueprint: ${bundledBlueprint.validators.length} validator entries` : "No blueprint bundled: run the on-chain build.");
    const loaded = loadEnv();
    if (!loaded.ok) return console.log(`Not connected. Missing: ${loaded.missing.join(", ")}`);
    const s = await session();
    console.log(`Network ${s.env.network} via ${s.env.provider.kind}; wallet ${s.address}`);
    console.log("Run `help` for the commands.");
    return;
  }
  const s = await session();
  for (const group of GROUPS) if (await group(s, command, args)) return;
  throw new Error(`Unknown command "${command}": run \`help\` for the commands.`);
}

main(process.argv.slice(2)).catch((e: unknown) => {
  const refused = explain(e);
  if (refused) console.error(`Refused (${refused.label}): ${refused.message}`);
  else console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
