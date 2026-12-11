// Yakusoku from a terminal: open an account, put money in, pay out under the
// account's rules, pause it, change who signs. It talks to the local devnet
// when one is up (INDEXER_URL in ../.env), else to Demeter, and signs with the
// wallet in MNEMONIC (.env.local).
//
//   npm start                                   status: chain, wallet, blueprint
//   npx tsx src/cli.ts open <setup.json>        open an account (five transactions)
//   npx tsx src/cli.ts show <name>              records, balances, rules' state
//   npx tsx src/cli.ts deposit <name> <ada>
//   npx tsx src/cli.ts pay <name> <address> <ada> [signer…]
//   npx tsx src/cli.ts pause|resume <name> [signer…]
//   npx tsx src/cli.ts propose-signers <name> <threshold> <member…> [--sign signer…]
//   npx tsx src/cli.ts apply <name> signers|terms
//   npx tsx src/cli.ts sign <tx.json>           add this wallet's signature
//   npx tsx src/cli.ts submit <tx.json>
//
// A signer is a payment key hash or an address. When a transaction needs a
// signature this wallet can't give, it is written to a file for the others
// to `sign`, and the last one `submit`s it.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

import { type BuiltTx, deserializeAddress, type MeshWallet, TxBuilder } from "@meshsdk/core";

import { bundledBlueprint } from "./blueprint.js";
import { chainTime } from "./chain-time.js";
import { type AccountRef, type AccountSetup, planAccount } from "./account/create.js";
import { buildControlChange } from "./account/control.js";
import { ADA } from "./account/data.js";
import { buildDeposit } from "./account/deposit.js";
import { buildPayment, Refused } from "./account/pay.js";
import { buildApply, buildProposal } from "./account/records.js";
import { sendInOrder } from "./account/send.js";
import { loadAccount, type Loaded } from "./account/state.js";
import { createWalletFromEnv, type ChainEnv, loadEnv, resolveNetwork, waitForTx } from "./node.js";

const ACCOUNTS = "accounts";
const lovelace = (ada: string | number) => BigInt(Math.round(Number(ada) * 1_000_000));
const ada = (l: bigint | string) => (Number(l) / 1_000_000).toLocaleString("en", { maximumFractionDigits: 6 });
const keyOf = (who: string) => (who.startsWith("addr") ? deserializeAddress(who).pubKeyHash : who);
const json = (v: unknown) => JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x), 2);

function parseNotice(text: string): number {
  const m = /^(\d+)\s*(s|m|h|d)$/.exec(text.trim());
  if (!m) throw new Error(`A notice is a number and a unit, like "1h" or "2d" (got "${text}")`);
  return Number(m[1]) * { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 }[m[2] as "s" | "m" | "h" | "d"];
}

/** The setup file a person writes: addresses or key hashes, ada amounts, a notice like "1h". */
type SetupFile = {
  name: string;
  members: string[];
  threshold: number;
  overseers?: string[];
  overseerThreshold?: number;
  notice: string;
  payees: string[];
  returnAddress: string;
  maxFeeAda?: number;
  openingAda: number;
  monthlyCapAda?: number | null;
  tiers?: { overAda: number; members?: number; overseers?: boolean }[];
  endDate?: string | null;
  treasuryFunded?: boolean;
};

function setupOf(f: SetupFile): AccountSetup {
  return {
    members: f.members.map(keyOf),
    threshold: f.threshold,
    overseers: (f.overseers ?? []).map(keyOf),
    overseerThreshold: f.overseerThreshold ?? 0,
    noticeMs: parseNotice(f.notice),
    payees: f.payees,
    maxFee: Math.round((f.maxFeeAda ?? 2) * 1_000_000),
    deposits: [],
    opening: lovelace(f.openingAda),
    terms: {
      endDate: f.endDate ? Date.parse(f.endDate) : null,
      returnAddress: f.returnAddress,
      treasuryFunded: f.treasuryFunded ?? false,
      mode: { kind: "team" },
      assets: [
        {
          asset: ADA,
          interval: 30 * 86_400_000,
          cap: f.monthlyCapAda == null ? null : lovelace(f.monthlyCapAda),
          tiers: (f.tiers ?? []).map((t) => ({
            over: lovelace(t.overAda),
            needs: t.overseers ? ("overseers" as const) : { members: t.members ?? f.threshold },
          })),
        },
      ],
      payees: [],
      scheduleTo: [],
      revenue: null,
    },
  };
}

type Session = { env: ChainEnv; wallet: MeshWallet; builder: TxBuilder; provider: Awaited<ReturnType<typeof createWalletFromEnv>>["provider"] };

async function session(): Promise<Session> {
  const loaded = loadEnv();
  if (!loaded.ok) throw new Error(`Missing configuration: ${loaded.missing.join(", ")}`);
  const { wallet, provider } = await createWalletFromEnv(loaded.env);
  const network = await resolveNetwork(loaded.env, provider);
  return { env: loaded.env, wallet, provider, builder: new TxBuilder({ network, provider }) };
}

function readRef(name: string): AccountRef {
  const path = `${ACCOUNTS}/${name}.json`;
  if (!existsSync(path)) throw new Error(`No account named "${name}" here (${path}). Open one with \`open\`.`);
  return JSON.parse(readFileSync(path, "utf8")) as AccountRef;
}

/** Signs with this wallet; submits when nothing is missing, else writes the file the others sign. */
async function finish(s: Session, tx: BuiltTx, what: string): Promise<void> {
  await tx.sign({ signers: s.wallet });
  if (tx.missing.length > 0) {
    const file = `${what}-${tx.txHash.slice(0, 8)}.tx.json`;
    writeFileSync(file, json(tx.toJSON()));
    console.log(`Still needs: ${tx.missing.map((k) => k.keyHash).join(", ")}`);
    console.log(`Written to ${file}. Each of them runs \`sign ${file}\`; then \`submit ${file}\`.`);
    return;
  }
  await tx.submit();
  await waitForTx(s.provider, tx.txHash);
  console.log(`${what}: ${tx.txHash}  (fee ₳${ada(tx.fee)}, ${tx.tx.length / 2} bytes)`);
}

async function show(loaded: Loaded): Promise<void> {
  const w = loaded.wallet;
  console.log(`Account ${loaded.scripts.a}`);
  console.log(`  wallet     ${loaded.scripts.addresses.wallet}`);
  console.log(`  holds      ${w ? w.utxo.output.amount.map((a) => (a.unit === "lovelace" ? `₳${ada(a.quantity)}` : `${a.quantity} ${a.unit.slice(0, 12)}…`)).join(", ") : "closed"}`);
  console.log(`  signers    ${loaded.signers.threshold} of ${loaded.signers.members.length}: ${loaded.signers.members.join(", ")}`);
  if (loaded.signers.pending)
    console.log(`  waiting    ${loaded.signers.pending.threshold} of ${loaded.signers.pending.members.length}, from ${new Date(loaded.signers.applyAfter!).toISOString()}`);
  console.log(`  paused     ${loaded.control.record.paused ? "yes" : "no"}`);
  for (const at of loaded.terms.record.assets) {
    const spent = w?.rules.periods.find((p) => p.asset.policy === at.asset.policy && p.asset.name === at.asset.name);
    console.log(`  ${at.asset.policy ? at.asset.policy.slice(0, 8) : "ada"}        spent ₳${ada(spent?.spent ?? 0n)} this period${at.cap === null ? "" : ` of ₳${ada(at.cap)}`}`);
  }
}

async function main(argv: string[]): Promise<void> {
  const [command, ...args] = argv;
  if (!command || command === "status") {
    console.log(bundledBlueprint ? `Blueprint: ${bundledBlueprint.validators.length} validator entries` : "No blueprint bundled: run the on-chain build.");
    const loaded = loadEnv();
    if (!loaded.ok) return console.log(`Not connected. Missing: ${loaded.missing.join(", ")}`);
    const s = await session();
    console.log(`Network ${s.env.network} via ${s.env.provider.kind}; wallet ${await s.wallet.getChangeAddress()}`);
    return;
  }
  const s = await session();
  const signersFrom = async (list: string[]) =>
    list.length > 0 ? list.map(keyOf) : [deserializeAddress(await s.wallet.getChangeAddress()).pubKeyHash];

  switch (command) {
    case "open": {
      const file = JSON.parse(readFileSync(args[0]!, "utf8")) as SetupFile;
      const { plan, account, ref } = await planAccount(s.builder, s.wallet, setupOf(file), { networkId: s.env.networkId });
      for (const step of plan.steps) console.log(`  ${step.name.padEnd(8)} fee ₳${ada(step.fee)}  ${step.tx.length / 2} bytes`);
      console.log(`  total    ₳${ada(plan.fee)} in fees`);
      mkdirSync(ACCOUNTS, { recursive: true });
      writeFileSync(`${ACCOUNTS}/${file.name}.json`, json(ref));
      await sendInOrder(plan, s.wallet, s.provider, { onStep: (n, h) => console.log(`  landed ${n} ${h}`) });
      console.log(`Opened ${file.name}: account ${account.a}`);
      return;
    }
    case "show":
      return show(await loadAccount(s.provider, readRef(args[0]!)));
    case "deposit": {
      const loaded = await loadAccount(s.provider, readRef(args[0]!));
      return finish(s, await buildDeposit(s.builder, loaded, { lovelace: lovelace(args[1]!) }, s.wallet), "deposit");
    }
    case "pay": {
      const [name, to, amount, ...who] = args;
      const loaded = await loadAccount(s.provider, readRef(name!));
      const plan = await buildPayment({
        builder: s.builder,
        loaded,
        payouts: [{ address: to!, assets: { lovelace: lovelace(amount!) } }],
        signers: await signersFrom(who),
        payer: s.wallet,
        from: await chainTime(s.provider),
      });
      return finish(s, plan.tx, "pay");
    }
    case "pause":
    case "resume": {
      const [name, ...who] = args;
      const loaded = await loadAccount(s.provider, readRef(name!));
      return finish(s, await buildControlChange(s.builder, loaded, { kind: command }, await signersFrom(who), s.wallet), command);
    }
    case "propose-signers": {
      const [name, threshold, ...rest] = args;
      const cut = rest.indexOf("--sign");
      const members = (cut < 0 ? rest : rest.slice(0, cut)).map(keyOf);
      const who = cut < 0 ? [] : rest.slice(cut + 1);
      const loaded = await loadAccount(s.provider, readRef(name!));
      const tx = await buildProposal(
        s.builder,
        loaded,
        { which: "signers", members, threshold: Number(threshold) },
        await signersFrom(who),
        s.wallet,
        await chainTime(s.provider),
      );
      return finish(s, tx, "propose");
    }
    case "apply": {
      const [name, which, ...who] = args;
      const loaded = await loadAccount(s.provider, readRef(name!));
      const tx = await buildApply(s.builder, loaded, which as "signers" | "terms", who.map(keyOf), s.wallet, await chainTime(s.provider));
      return finish(s, tx, "apply");
    }
    case "sign": {
      const tx = await s.builder.restore(JSON.parse(readFileSync(args[0]!, "utf8")));
      await tx.sign({ signers: s.wallet });
      writeFileSync(args[0]!, json(tx.toJSON()));
      console.log(tx.missing.length ? `Signed. Still needs: ${tx.missing.map((k) => k.keyHash).join(", ")}` : "Signed by everyone: `submit` it.");
      return;
    }
    case "submit": {
      const tx = await s.builder.restore(JSON.parse(readFileSync(args[0]!, "utf8")));
      await tx.submit();
      await waitForTx(s.provider, tx.txHash);
      console.log(`Submitted ${tx.txHash}`);
      return;
    }
    default:
      throw new Error(`Unknown command "${command}". Commands: status, open, show, deposit, pay, pause, resume, propose-signers, apply, sign, submit.`);
  }
}

main(process.argv.slice(2)).catch((e: unknown) => {
  if (e instanceof Refused) {
    console.error(`Refused (${e.label}): ${e.message}`);
  } else {
    console.error(e instanceof Error ? e.message : e);
  }
  process.exit(1);
});
