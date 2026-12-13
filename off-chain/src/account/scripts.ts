// Every script of one account, derived before its first transaction is signed.
//
// The account's identity is the control policy `A` (the `account` script
// applied to one seed UTxO). Every other script of ours takes `A`; the library
// pieces take their own seeds (the signers record P, the terms record T, the
// wallet W) and the wallet-aware rules take W. Nothing loops: A depends on a
// seed only, P and T on A's authorities, W on P and A's admin, the rules on W,
// and T's datum lists the rules.

import {
  applyParamsToScript,
  type Data,
  mConStr0,
  mConStr1,
  type PlutusScript,
  resolveScriptHash,
  scriptAddress as meshScriptAddress,
  serializeAddressObj,
} from "@meshsdk/core";
import {
  assetDepositAllowListScript,
  type AssetList,
  feeCapScript,
  fullRecipientAllowListScript,
  settingsScript,
  smartWalletScript,
  vestingScript,
} from "@contracts-library/meshjs";

import { plainBlueprint,legacyBuild } from "../blueprint.generated.js";
import { bundledBlueprint } from "../blueprint.js";
import { type Parts, SETTINGS_TOKEN, WALLET_TOKEN } from "./data.js";

export type OutRef = { txHash: string; outputIndex: number };

/** A script with its hash, ready to run inline or to publish as a reference script. */
export type Script = PlutusScript & { hash: string; name: string };

/** The four UTxOs an account is made from; each is spent once, by its own step. */
export type AccountSeeds = { control: OutRef; signers: OutRef; terms: OutRef; wallet: OutRef };

/** What the scripts' hashes depend on besides the seeds. */
export type ScriptSettings = {
  /** Compiler traces change every dependent script hash. Preserve this across changes and exports. */
  validatorBuild?: "plain"|"traced";
  /** The notice period for changes to signers and terms (ms). */
  noticeMs: number;
  /**
   * Exact addresses money may leave to (the account's own system addresses are
   * added), or null for no payee list: a Community account, where a won vote
   * names every output of every payment exactly, so a list would only block
   * the proposer's deposit refund the execution must make.
   */
  payees: string[] | null;
  /** The highest fee a payment may pay, in lovelace. */
  maxFee: number;
  /** What may be deposited: policy and names (empty names: any of that policy); ada always. */
  deposits: AssetList;
  networkId: 0 | 1;
};

const VERSION = "V3" as const;

function compiled(title: string,build:ScriptSettings["validatorBuild"]): string {
  const blueprint=(build??legacyBuild)==="plain"?plainBlueprint:bundledBlueprint;
  if (blueprint === null) {
    throw new Error(
      "No blueprint was bundled into this build. Run the on-chain build (it writes " +
        "../blueprint/plutus.json), then the off-chain build.",
    );
  }
  const v = blueprint.validators.find((x) => x.title.startsWith(`${title}.`));
  if (!v) throw new Error(`Validator ${title} is not in the blueprint`);
  return v.compiledCode;
}

const outRef = (r: OutRef): Data => mConStr0([r.txHash, r.outputIndex]);
export const scriptCredential = (hash: string): Data => mConStr1([hash]);

export function ours(title: string, params: Data[],build?:ScriptSettings["validatorBuild"]): Script {
  const code = applyParamsToScript(compiled(title,build), params, "Mesh");
  return { code, version: VERSION, hash: resolveScriptHash(code, VERSION), name: title };
}

export function named(script: PlutusScript, name: string): Script {
  return { ...script, hash: resolveScriptHash(script.code, script.version), name };
}

export type AccountScripts = ReturnType<typeof deriveAccount>;

/** Every script of the account made from `seeds`, its parts record and its addresses. */
export function deriveAccount(seeds: AccountSeeds, s: ScriptSettings) {
  const account = ours("account.account", [outRef(seeds.control)],s.validatorBuild);
  const a = account.hash;
  const byA = (title: string) => ours(title, [a],s.validatorBuild);

  const teamAuth = byA("account.team_auth");
  const applyNoClose = byA("account.apply_no_close");
  const accountAdmin = byA("account.account_admin");
  const stakeGuard = byA("account.stake_guard");
  const store = byA("account.script_store");
  const stream = byA("schedules.stream");
  const milestone = byA("milestone.milestone");
  const airdrop = byA("airdrop.airdrop");
  const points = byA("points.purchase_points");
  const home = byA("schedules.return_to_account");
  const homebound = byA("schedules.homebound");
  const claims = byA("claims.claims");
  const revenueIn = byA("claims.revenue_in");
  const allowanceAdmin = byA("rules.allowance_admin");
  const bondAdmin = byA("bond.bond_admin");

  const settingsFor = (seed: OutRef, name: string) =>
    named(
      settingsScript({
        seedUtxo: seed,
        proposeAuth: { kind: "script", hash: teamAuth.hash },
        applyAuth: { kind: "script", hash: applyNoClose.hash },
        applyDelay: s.noticeMs,
        settingsTokenName: SETTINGS_TOKEN,
      }),
      name,
    );
  const signers = settingsFor(seeds.signers, "signers");
  const terms = settingsFor(seeds.terms, "terms");

  const wallet = named(
    smartWalletScript({
      seedUtxo: seeds.wallet,
      settingsPolicy: signers.hash,
      settingsTokenName: SETTINGS_TOKEN,
      walletTokenName: WALLET_TOKEN,
      admin: { kind: "script", hash: accountAdmin.hash },
    }),
    "wallet",
  );
  const walletCredential = { kind: "script" as const, hash: wallet.hash };
  const vesting = named(vestingScript(), "vesting");

  const addresses = {
    control: scriptAddress(a, null, s.networkId),
    wallet: scriptAddress(wallet.hash, stakeGuard.hash, s.networkId),
    stream: scriptAddress(stream.hash, stakeGuard.hash, s.networkId),
    milestone: scriptAddress(milestone.hash, stakeGuard.hash, s.networkId),
    airdrop: scriptAddress(airdrop.hash, stakeGuard.hash, s.networkId),
    vesting: scriptAddress(vesting.hash, stakeGuard.hash, s.networkId),
    claims: scriptAddress(claims.hash, stakeGuard.hash, s.networkId),
    homebound: scriptAddress(homebound.hash, stakeGuard.hash, s.networkId),
    revenue: scriptAddress(revenueIn.hash, stakeGuard.hash, s.networkId),
    store: scriptAddress(store.hash, null, s.networkId),
    signers: scriptAddress(signers.hash, null, s.networkId),
    terms: scriptAddress(terms.hash, null, s.networkId),
  };

  // The account's own addresses are "system" payees: money may leave into a
  // stream, a vesting, a milestone grant, an airdrop's shards or a season, and
  // the rules check the record or NFT it carries.
  const allowed =
    s.payees === null
      ? null
      : [...new Set([...s.payees, addresses.stream, addresses.vesting, addresses.milestone, addresses.airdrop, addresses.claims])];

  const accountRules = ours("rules.account_rules", [a, scriptCredential(wallet.hash), WALLET_TOKEN],s.validatorBuild);
  const allowList =
    allowed === null
      ? null
      : named(fullRecipientAllowListScript({ wallet: walletCredential, walletTokenName: WALLET_TOKEN, allowed }), "full_recipient_allow_list");
  const feeCap = named(
    feeCapScript({ wallet: walletCredential, walletTokenName: WALLET_TOKEN, maxFee: s.maxFee }),
    "fee_cap",
  );
  const depositList = named(
    assetDepositAllowListScript({
      wallet: walletCredential,
      walletTokenName: WALLET_TOKEN,
      allowed: [["", [""]], ...s.deposits],
    }),
    "asset_deposit_allow_list",
  );

  const parts: Parts = {
    signers: signers.hash,
    terms: terms.hash,
    wallet: wallet.hash,
    walletToken: WALLET_TOKEN,
    stake: stakeGuard.hash,
    stream: stream.hash,
    milestone: milestone.hash,
    airdrop: airdrop.hash,
    vesting: vesting.hash,
    home: home.hash,
    claims: claims.hash,
  };

  const spenders = allowList ? [accountRules, allowList, feeCap] : [accountRules, feeCap];
  const depositors = [depositList];

  return {
    a,
    settings: s,
    parts,
    addresses,
    allowed,
    scripts: {
      account,
      teamAuth,
      applyNoClose,
      accountAdmin,
      stakeGuard,
      store,
      stream,
      milestone,
      airdrop,
      points,
      home,
      homebound,
      claims,
      revenueIn,
      allowanceAdmin,
      bondAdmin,
      signers,
      terms,
      wallet,
      vesting,
      accountRules,
      allowList,
      feeCap,
      depositList,
    },
    spenders,
    depositors,
  };
}

/** A script address with an optional script stake part. */
export function scriptAddress(payment: string, stake: string | null, networkId: 0 | 1): string {
  return serializeAddressObj(meshScriptAddress(payment, stake ?? "", stake !== null), networkId);
}
