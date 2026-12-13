// The account's own token (Launch): `token_policy(A, seed)` mints the whole
// supply once, into the account's wallet, with a CIP-68 reference token beside
// it carrying the metadata. Nothing more can ever be minted: the policy needs
// its seed spent, and the seed is spent by the launch.
//
// The seed has to wait out a notice: the wallet takes deposits only of assets
// its deposit rule allows, so allowing the new policy is a terms change. The
// seed therefore sits at the account's store, where only the team can spend
// it and only by sending its ada home, so no wallet's coin selection eats it
// while the change waits. The flow:
//   1. `launchSeed`: anyone sends a small output to the store; its out ref
//      fixes the policy.
//   2. A terms proposal whose deposit rule allows the policy (any name).
//   3. After the notice: apply, then swap the rules.
//   4. `buildLaunch`: the team mints into the wallet.
//
// Mirrors `token_policy(A, seed)`'s Launch branch and `script_store(A)`.

import {
  type BuiltTx,
  guard,
  type IFetcher,
  mConStr0,
  mint,
  output,
  type Payer,
  referenceInput,
  spend,
  stringToHex,
  type TxBuilder,
  withdrawal,
} from "@meshsdk/core";
import { walletDepositRedeemer } from "@contracts-library/meshjs";

import { fromStore, ruleScript } from "./create.js";
import { sameDatum } from "./deposit.js";
import { outRefToData } from "./data.js";
import { Refused } from "./pay.js";
import { type AccountScripts, ours, scriptAddress, type Script } from "./scripts.js";
import { type Loaded, utxosAt, valueOf } from "./state.js";
import type { OutRef } from "./scripts.js";
import { networkPart } from "./collateral.js";

const UNIT = mConStr0([]);

/** CIP-68 labels: (100) the reference token, (333) the fungible token. */
export const REFERENCE_LABEL = "000643b0";
export const FUNGIBLE_LABEL = "0014df10";

/** What a launch says about its token. `name` is the on-chain name (at most 28 bytes); the rest is metadata. */
export type TokenTerms = {
  name: string;
  ticker: string;
  decimals: number;
  supply: bigint;
  description?: string;
  url?: string;
  logo?: string;
};

export type LaunchRef = { seed: OutRef };

export type TokenScripts = {
  policy: Script;
  /** Where the reference token and its metadata sit. */
  metadataAddress: string;
};

export function deriveToken(account: AccountScripts, seed: OutRef): TokenScripts {
  const policy = ours("launch.token_policy", [account.a, outRefToData(seed.txHash, seed.outputIndex)],account.settings.validatorBuild);
  return { policy, metadataAddress: scriptAddress(policy.hash, null, account.settings.networkId) };
}

/** The token's two units for a name: the reference token and the fungible one. */
export function tokenUnits(token: TokenScripts, name: string) {
  const hex = stringToHex(name);
  return { reference: token.policy.hash + REFERENCE_LABEL + hex, fungible: token.policy.hash + FUNGIBLE_LABEL + hex };
}

/** The output that becomes the launch seed: a small output at the account's store. */
export function launchSeedOutput(scripts: AccountScripts) {
  return output({ label: "launch seed", address: scripts.addresses.store, value: { lovelace: 2_000_000n } });
}

/** The deposit rule's entry that lets the wallet take the token: its policy, any name. */
export function tokenDeposit(token: TokenScripts): [string, string[]] {
  return [token.policy.hash, []];
}

/** The CIP-68 fungible metadata datum. */
function metadataDatum(t: TokenTerms) {
  const entries: [string, string | number][] = [
    ["name", stringToHex(t.name)],
    ["ticker", stringToHex(t.ticker)],
    ["decimals", t.decimals],
  ];
  if (t.description) entries.push(["description", stringToHex(t.description)]);
  if (t.url) entries.push(["url", stringToHex(t.url)]);
  if (t.logo) entries.push(["logo", stringToHex(t.logo)]);
  return mConStr0([new Map(entries.map(([k, v]) => [stringToHex(k), v])), 1, UNIT]);
}

export async function buildLaunch(
  builder: TxBuilder,
  fetcher: IFetcher,
  loaded: Loaded,
  launch: LaunchRef,
  terms: TokenTerms,
  signers: string[],
  payer: Payer,
): Promise<BuiltTx> {
  if (!loaded.wallet || !loaded.stored.wallet) throw new Refused("closed", "The account is closed.");
  const { scripts } = loaded;
  const token = deriveToken(scripts, launch.seed);
  const nameBytes = stringToHex(terms.name).length / 2;
  if (terms.supply <= 0n) throw new Refused("the supply must be positive", "The supply must be more than zero.");
  if (nameBytes > 28) throw new Refused("the name is too long", `The token's name takes ${nameBytes} bytes; at most 28.`);
  if (scripts.settings.deposits.every(([policy]) => policy !== token.policy.hash))
    throw new Refused("rules out of date: swap them first", "The wallet does not take this token yet: propose terms that allow it, apply them and swap the rules.");
  const members = loaded.signers.members.filter((k) => signers.includes(k)).length;
  if (members < loaded.signers.threshold) throw new Refused("only the team launches the token", "Launching needs the signers' threshold.");

  const atStore = await utxosAt(fetcher, scripts.addresses.store);
  const seed = atStore.find((u) => u.input.txHash === launch.seed.txHash && u.input.outputIndex === launch.seed.outputIndex);
  if (!seed || seed.output.address !== scripts.addresses.store)
    throw new Refused("the token mints once: its seed must be spent", "The launch seed is not at the store: the token has launched already, or the seed was swept.");

  const units = tokenUnits(token, terms.name);
  const after = valueOf(loaded.wallet.utxo);
  after.set(units.fungible, (after.get(units.fungible) ?? 0n) + terms.supply);
  for (const [unit, q] of valueOf(seed)) after.set(unit, (after.get(unit) ?? 0n) + q);
  const store = scripts.scripts.store;

  return builder.build(
    [
      signers.map((keyHash) => guard.pubKey({ keyHash })),
      networkPart(loaded.scripts.settings.networkId),
      referenceInput({ utxo: loaded.control.utxo }),
      referenceInput({ utxo: loaded.signers.utxo }),
      referenceInput({ utxo: loaded.terms.utxo }),
      spend.plutus({ utxo: seed, script: { code: store.code, version: store.version }, redeemer: { data: UNIT } }),
      mint.plutus({
        script: { code: token.policy.code, version: token.policy.version },
        redeemer: { data: mConStr0([stringToHex(terms.name), terms.supply]) },
        // Mint assets are keyed by asset name alone; the policy is the script's.
        assets: { [REFERENCE_LABEL + stringToHex(terms.name)]: 1n, [FUNGIBLE_LABEL + stringToHex(terms.name)]: terms.supply },
      }),
      output({ address: token.metadataAddress, value: { [units.reference]: 1n }, datum: { type: "inline", data: metadataDatum(terms) } }),
      scripts.depositors.map((rule) => withdrawal.plutus({ script: ruleScript(loaded, rule), redeemer: { data: UNIT }, amount: 0n })),
      spend.plutus({
        utxo: loaded.wallet.utxo,
        script: fromStore(scripts.scripts.wallet, loaded.stored.wallet),
        redeemer: { data: (tx) => walletDepositRedeemer(tx.output("wallet")) },
      }),
      output({
        label: "wallet",
        address: loaded.wallet.utxo.output.address,
        value: Object.fromEntries(after),
        datum: { type: "inline", data: sameDatum(loaded) },
      }),
    ],
    { payer },
  );
}
