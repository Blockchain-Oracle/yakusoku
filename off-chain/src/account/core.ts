// The CIP-113 programmable-token core a bond registers in. Preprod and mainnet
// have the Cardano Foundation's (core v0.0.1, commit 6b75ba3, bootstrapped on
// 2 Oct 2026): its parameters are below, from the foundation's published
// deployment records, and its scripts are applied here from the vendored
// blueprint and checked against the hashes the records publish. A local
// devnet has none, so the devnet walk deploys its own (devnet-cip113/).
//
// The core's reference UTxOs move (a registry insert spends a node, an upgrade
// re-creates the params), so they are found by their tokens on every call.

import {
  applyScript,
  type CoreConfig,
  type CoreDeployment,
  type CoreScripts,
  credentialToData,
  type OneShot,
  scriptHashOf,
} from "@contracts-library/meshjs";
import { type IFetcher, mConStr0, stringToHex, type UTxO } from "@meshsdk/core";

import {
  alwaysFailCompiledCode,
  issuanceCborHexMintCompiledCode,
  issuanceLogicCompiledCode,
  issuanceMintCompiledCode,
  programmableLogicBaseCompiledCode,
  programmableLogicGlobalCompiledCode,
  protocolParamsCompiledCode,
  registryCompiledCode,
  thirdPartyCompiledCode,
  transferCompiledCode,
  unfrackingCompiledCode,
  upgradeMultisigCompiledCode,
} from "./cip113/blueprint.js";

const outputRef = (ref: OneShot) => mConStr0([ref.txHash, ref.outputIndex]);

/**
 * The core's scripts, applied in the documented dependency order. The global
 * dispatcher takes the unfracking script's hash, except where a deployment
 * turned unfracking off by applying 28 zero bytes instead (the foundation's
 * do): pass `unfracking` to say so.
 */
export function applyCore(cfg: CoreConfig, options: { unfracking?: string } = {}): CoreScripts {
  const alwaysFail = applyScript(alwaysFailCompiledCode, [cfg.alwaysFailNonce]);
  const alwaysFailHash = scriptHashOf(alwaysFail);
  const protocolParams = applyScript(protocolParamsCompiledCode, [outputRef(cfg.protocolParamsRef)]);
  const paramsPolicy = scriptHashOf(protocolParams);
  const issuanceCborHexMint = applyScript(issuanceCborHexMintCompiledCode, [outputRef(cfg.cborHexRef), alwaysFailHash]);
  const cborHexCs = scriptHashOf(issuanceCborHexMint);
  const registry = applyScript(registryCompiledCode, [outputRef(cfg.registryRef), cborHexCs]);
  const registryNodeCs = scriptHashOf(registry);
  const programmableLogicBase = applyScript(programmableLogicBaseCompiledCode, [paramsPolicy]);
  const programmableLogicBaseCred = { kind: "script" as const, hash: scriptHashOf(programmableLogicBase) };
  const delegate = [credentialToData(programmableLogicBaseCred), registryNodeCs, cfg.maxInlineDatumBytes];
  const transfer = applyScript(transferCompiledCode, delegate);
  const thirdParty = applyScript(thirdPartyCompiledCode, delegate);
  const unfracking = applyScript(unfrackingCompiledCode, delegate);
  const [transferHash, thirdPartyHash, unfrackingHash] = [transfer, thirdParty, unfracking].map(scriptHashOf) as [string, string, string];
  const issuanceLogic = applyScript(issuanceLogicCompiledCode, [credentialToData(programmableLogicBaseCred), registryNodeCs, paramsPolicy, cfg.maxInlineDatumBytes]);
  const programmableLogicGlobal = applyScript(programmableLogicGlobalCompiledCode, [transferHash, thirdPartyHash, options.unfracking ?? unfrackingHash]);
  const upgradeMultisig = applyScript(upgradeMultisigCompiledCode, [outputRef(cfg.upgradeConfigRef)]);
  return {
    alwaysFail,
    protocolParams,
    issuanceCborHexMint,
    registry,
    programmableLogicBase,
    transfer,
    thirdParty,
    unfracking,
    issuanceLogic,
    programmableLogicGlobal,
    upgradeMultisig,
    alwaysFailHash,
    cborHexCs,
    registryNodeCs,
    paramsPolicy,
    programmableLogicBaseCred,
    transferHash,
    thirdPartyHash,
    unfrackingHash,
    issuanceLogicHash: scriptHashOf(issuanceLogic),
    programmableLogicGlobalHash: scriptHashOf(programmableLogicGlobal),
    upgradeMultisigHash: scriptHashOf(upgradeMultisig),
  };
}

const ref = (txHash: string, outputIndex: number): OneShot => ({ txHash, outputIndex });

/** One official core: its parameters and the hashes its record publishes. */
type Official = {
  config: CoreConfig;
  bootstrapTx: string;
  hashes: Pick<
    CoreScripts,
    | "alwaysFailHash"
    | "paramsPolicy"
    | "cborHexCs"
    | "registryNodeCs"
    | "transferHash"
    | "thirdPartyHash"
    | "unfrackingHash"
    | "issuanceLogicHash"
    | "programmableLogicGlobalHash"
    | "upgradeMultisigHash"
  > & { programmableLogicBase: string };
};

const ZERO_UNFRACKING = "00".repeat(28);

/**
 * The foundation's cores, from cardano-foundation/cip113-programmable-tokens,
 * `deployments/{preprod,mainnet}.json` and `manifest.json` (the always-fail
 * nonces), the records its platform serves at
 * `<network>-indexer.programmabletokens.xyz/api/v1/protocol/bootstrap`.
 */
export const OFFICIAL_CORES: Partial<Record<"preprod" | "mainnet", Official>> = {
  preprod: {
    bootstrapTx: "f4118e53fc0fac1dddf96c6dcc3b4670265f25558d9943feb4ee564488f5c896",
    config: {
      networkId: 0,
      maxInlineDatumBytes: 1024,
      alwaysFailNonce: "5f070651af5458308d3b422c87fe0ac5cb1c5669a9418d7e9a09a5ee",
      protocolParamsRef: ref("0f31bf25a84e026bd0cbaba02e53bcbfee371a73a58575b2f03e65a2873f8089", 1),
      registryRef: ref("0f31bf25a84e026bd0cbaba02e53bcbfee371a73a58575b2f03e65a2873f8089", 1),
      cborHexRef: ref("bd3e0a34329b9d211f56b58b820df52735a6fe0e2b21bfefa79323633e440b36", 1),
      upgradeConfigRef: ref("507f14d8fb04a13d0c2ae1c4fb057214923086e9e5119504762e40fcb89940e2", 1),
    },
    hashes: {
      alwaysFailHash: "4bbe11a924a833ea06b488439409365ec41e270046fd9bef59c8b02d",
      paramsPolicy: "b4a18f212ea3415750f709f3516357b1a72bd30346d194e563af3b00",
      cborHexCs: "aeb9c3fbfa1150f128f5806e797c84294cfb4936a061fcf5d3975ca7",
      registryNodeCs: "3083d387537f9318b6ff5aeab7de5f5629d26495319b8fafd409222a",
      programmableLogicBase: "be59f7750a5d947bb649e70d574d066791ec34a1dfee2a087c8511e3",
      transferHash: "5ff03dd084ec86a164dbf9bfe890605fe9fcba8d6657328eab8bb350",
      thirdPartyHash: "4bd96a9082194ff43ddd10d3092167f5856375959ff0ca1e1478ef6a",
      unfrackingHash: "e0a7938719cf21dfb39454c6dfb180207c52b006c02293b9cce37f18",
      issuanceLogicHash: "23b58b985141fe5ffd2eb93c5ee4fa0e11d46a934c2837c0230071fd",
      programmableLogicGlobalHash: "b4e81fa9a3291025cd279067daf4e43578d4c3f759e5490958f58cf6",
      upgradeMultisigHash: "2bb086c379276cbdd8571eecbc16c33512a93068d6a2359ab63b2e1b",
    },
  },
  mainnet: {
    bootstrapTx: "bfefbd222e40d88f5d4454e92b24062533070f41a3e25c0a23383264650cdb72",
    config: {
      networkId: 1,
      maxInlineDatumBytes: 1024,
      alwaysFailNonce: "b39cf512c7e73fcdff5c3c2cc99bb1b1e9a15e3d0fac1e36f44730c2",
      protocolParamsRef: ref("d377232b00dd7c421f50ba2d0de9251945947d8e5df579a6ffc87c4e2fce98ac", 3),
      registryRef: ref("d377232b00dd7c421f50ba2d0de9251945947d8e5df579a6ffc87c4e2fce98ac", 3),
      cborHexRef: ref("d377232b00dd7c421f50ba2d0de9251945947d8e5df579a6ffc87c4e2fce98ac", 0),
      upgradeConfigRef: ref("d377232b00dd7c421f50ba2d0de9251945947d8e5df579a6ffc87c4e2fce98ac", 1),
    },
    hashes: {
      alwaysFailHash: "75ca74b539789793532627e82c9a2368a9ebad577d797597a9f9a0d5",
      paramsPolicy: "3a511ec25af655c1aef31d0d9c0c6154eae7321045b1fa46fac55ecd",
      cborHexCs: "8151b7a3d4c17bfd1d3779c2726e76a06db47e36ba6c160d9a2d60f6",
      registryNodeCs: "484e733d122af44e6101988bcc47ed261a7af5c43c797e89d60e3075",
      programmableLogicBase: "d91d08e381f8ef95ffbb3f8048f020d7361ded8f3abfdf66c25fa838",
      transferHash: "cb418959c00d6779e176fcf6227824a6ac3b5bea7a672ef66a216dae",
      thirdPartyHash: "92e307862c5374ee78f3cfdaaa45447f7f0db6776d54fa5f8df1a85c",
      unfrackingHash: "d431d4cba00d664acb127bb391c211086ca72fe570fd85f139af578e",
      issuanceLogicHash: "ed3fb7e046b4f3387e0749fb46847dbc15e85e61aaa76558f968136d",
      programmableLogicGlobalHash: "46b61f0584f21481b22ea18f945e48ac4148f50fc3ade494a7762440",
      upgradeMultisigHash: "2ab871806b01d07fe7d93bf45ff4ce97bd156d168d7a08078ac8a517",
    },
  },
};

/** A network's official core, applied here and checked hash by hash against its record. */
export function officialCoreScripts(network: string): { official: Official; core: CoreScripts } {
  const official = OFFICIAL_CORES[network as "preprod" | "mainnet"];
  if (!official) throw new Error(`No official CIP-113 core on ${network}: a bond needs preprod or mainnet (or a core file of its own)`);
  const core = applyCore(official.config, { unfracking: ZERO_UNFRACKING });
  const derived: Record<string, string> = { ...core, programmableLogicBase: core.programmableLogicBaseCred.hash } as never;
  const wrong = Object.entries(official.hashes).filter(([name, hash]) => derived[name] !== hash);
  if (wrong.length > 0) throw new Error(`The vendored core doesn't match ${network}'s record: ${wrong.map(([n]) => n).join(", ")}`);
  return { official, core };
}

/** The one UTxO holding `unit` (a core's NFTs are one of a kind). */
async function holding(fetcher: IFetcher, unit: string, what: string): Promise<UTxO> {
  for (const { address } of await fetcher.fetchAssetAddresses(unit)) {
    const [utxo] = await fetcher.fetchAddressUTxOs(address, unit);
    if (utxo) return utxo;
  }
  throw new Error(`The core's ${what} (${unit}) is not on chain`);
}

/** A network's official core with its reference UTxOs as they stand now. */
export async function officialCore(fetcher: IFetcher, network: string): Promise<CoreDeployment> {
  const { official, core } = officialCoreScripts(network);
  const [protocolParams, cborHex, originNode] = await Promise.all([
    holding(fetcher, core.paramsPolicy + stringToHex("ProtocolParams"), "protocol parameters"),
    holding(fetcher, core.cborHexCs + stringToHex("IssuanceCborHex"), "issuance template"),
    holding(fetcher, core.registryNodeCs, "registry's origin node"),
  ]);
  return { config: official.config, core, refs: { protocolParams, cborHex, originNode }, issuanceMintCode: issuanceMintCompiledCode };
}
