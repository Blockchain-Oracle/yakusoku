// Deploys a CIP-113 core on the local devnet, in the core's genesis order
// (the same order as the contracts-library's e2e bootstrap), with Mesh's
// TxBuilder parts. Test tooling: preprod and mainnet use the Foundation's core.

import {
  type CoreConfig,
  type CoreDeployment,
  registryNodeToData,
  scriptAddressOf,
  scriptHashOf,
} from "@contracts-library/meshjs";
import {
  type BuiltTx,
  certificate,
  guard,
  mConStr0,
  type MeshWallet,
  mint,
  output,
  type PartEntry,
  referenceInput,
  spend,
  stringToHex,
  type TxBuilder,
  type UTxO,
  withdrawal,
} from "@meshsdk/core";

import { issuanceMintCompiledCode } from "../src/account/cip113/blueprint.js";
import { issuanceCborHexToData, multisigSignature, multisigToData, protocolParamsToData } from "./data.js";
import { applyCoreScripts } from "./scripts.js";
import { issuanceTemplate } from "./template.js";

const NETWORK_ID = 0 as const;
/** The IssuanceCborHex datum is most of the applied issuance_mint program: its output needs well over the usual minimum. */
const TEMPLATE_LOCK = 15_000_000n;
const SENTINEL_NEXT = "ff".repeat(30);
const EMPTY_VKEY = { kind: "key" as const, hash: "" };
const ISSUANCE_CBOR_HEX = stringToHex("IssuanceCborHex");
const PROTOCOL_PARAMS = stringToHex("ProtocolParams");
const UPGRADE_MULTISIG = stringToHex("UpgradeMultisig");
const UNIT = mConStr0([]);

const key = (u: UTxO) => `${u.input.txHash}#${u.input.outputIndex}`;
const plutus = (s: { code: string; version: "V1" | "V2" | "V3" }) => ({ code: s.code, version: s.version });

export async function deployCore(
  builder: TxBuilder,
  payer: MeshWallet,
  payerKey: string,
  send: (what: string, tx: BuiltTx) => Promise<string>,
  fetchAt: (address: string) => Promise<UTxO[]>,
): Promise<CoreDeployment> {
  // Four one-shot seeds, kept out of every other transaction's coin selection.
  const pure = (await payer.getUtxos()).filter((u) => u.output.amount.length === 1);
  const [paramsRef, registryRef, cborRef, configRef] = pure.sort((a, b) => Number(BigInt(a.output.amount[0]!.quantity) - BigInt(b.output.amount[0]!.quantity)));
  if (!paramsRef || !registryRef || !cborRef || !configRef) throw new Error("deployCore: the payer needs four pure-ada UTxOs");
  const reserved = new Set([paramsRef, registryRef, cborRef, configRef].map(key));
  const one = (u: UTxO) => ({ txHash: u.input.txHash, outputIndex: u.input.outputIndex });
  const config: CoreConfig = {
    networkId: NETWORK_ID,
    maxInlineDatumBytes: 1024,
    alwaysFailNonce: "ab".repeat(32),
    protocolParamsRef: one(paramsRef),
    registryRef: one(registryRef),
    cborHexRef: one(cborRef),
    upgradeConfigRef: one(configRef),
  };
  const core = applyCoreScripts(config);
  // canSelect sees the builder's own UTxO shape (txHash and outputIndex at the top).
  const build = (parts: PartEntry[], spends: UTxO[] = []) =>
    builder.build(parts, {
      payer,
      canSelect: (u) => {
        const k = `${u.txHash}#${u.outputIndex}`;
        return !reserved.has(k) || spends.some((s) => key(s) === k);
      },
    });
  // Each genesis output is found by the token it carries, never by position:
  // the always-fail address is the same for every core with this nonce, so a
  // devnet that ran earlier walks holds other cores' templates there too.
  const first = async (hash: string, unit: string) => {
    const address = scriptAddressOf(hash, NETWORK_ID);
    for (let i = 0; i < 30; i++) {
      const found = (await fetchAt(address)).find((u) => u.output.amount.some((a) => a.unit === unit));
      if (found) return found;
      await new Promise((r) => setTimeout(r, 1000));
    }
    throw new Error(`No output holding ${unit} appeared at ${address}`);
  };

  // 1. Every withdraw-0 credential the core runs (the upgrade authority before
  //    the params genesis that uses it).
  await send(
    "core: register",
    await build([
      [core.programmableLogicGlobal, core.transfer, core.thirdParty, core.unfracking, core.issuanceLogic, core.upgradeMultisig].map((s) =>
        certificate.legacyStakeRegistration({ stake: { type: "SCRIPT", value: scriptHashOf(s) } }),
      ),
    ]),
  );

  // 2. The registry's origin node.
  await send(
    "core: origin node",
    await build(
      [
        spend.pubKey({ utxo: registryRef }),
        mint.plutus({ script: plutus(core.registry), redeemer: { data: UNIT }, assets: { "": 1n } }),
        output({
          address: scriptAddressOf(core.registryNodeCs, NETWORK_ID),
          value: { [core.registryNodeCs]: 1n, lovelace: 2_000_000n },
          datum: {
            type: "inline",
            data: registryNodeToData({
              key: "",
              next: SENTINEL_NEXT,
              mintingLogic: EMPTY_VKEY,
              transferLogic: EMPTY_VKEY,
              thirdPartyLogic: EMPTY_VKEY,
              unfrackingLogic: EMPTY_VKEY,
              globalStateCs: "",
            }),
          },
        }),
      ],
      [registryRef],
    ),
  );

  // 3. The IssuanceCborHex template, locked at the always-fail address.
  const template = issuanceTemplate(issuanceMintCompiledCode, "00".repeat(28), core.paramsPolicy);
  await send(
    "core: template",
    await build(
      [
        spend.pubKey({ utxo: cborRef }),
        mint.plutus({ script: plutus(core.issuanceCborHexMint), redeemer: { data: UNIT }, assets: { [ISSUANCE_CBOR_HEX]: 1n } }),
        output({
          address: scriptAddressOf(core.alwaysFailHash, NETWORK_ID),
          value: { lovelace: TEMPLATE_LOCK, [core.cborHexCs + ISSUANCE_CBOR_HEX]: 1n },
          datum: { type: "inline", data: issuanceCborHexToData(template.prefix, template.postfix) },
        }),
      ],
      [cborRef],
    ),
  );

  // 4. The upgrade authority's config: one signature, the payer's.
  await send(
    "core: upgrade config",
    await build(
      [
        spend.pubKey({ utxo: configRef }),
        mint.plutus({ script: plutus(core.upgradeMultisig), redeemer: { data: UNIT }, assets: { [UPGRADE_MULTISIG]: 1n } }),
        output({
          address: scriptAddressOf(core.upgradeMultisigHash, NETWORK_ID),
          value: { [core.upgradeMultisigHash + UPGRADE_MULTISIG]: 1n, lovelace: 2_000_000n },
          datum: { type: "inline", data: multisigToData(multisigSignature(payerKey)) },
        }),
      ],
      [configRef],
    ),
  );
  const upgradeConfig = await first(core.upgradeMultisigHash, core.upgradeMultisigHash + UPGRADE_MULTISIG);

  // 5. The protocol params, authorised by the upgrade authority's withdraw-0.
  await send(
    "core: protocol params",
    await build(
      [
        spend.pubKey({ utxo: paramsRef }),
        referenceInput({ utxo: upgradeConfig }),
        mint.plutus({ script: plutus(core.protocolParams), redeemer: { data: UNIT }, assets: { [PROTOCOL_PARAMS]: 1n } }),
        withdrawal.plutus({ script: plutus(core.upgradeMultisig), redeemer: { data: UNIT }, amount: 0n }),
        guard.pubKey({ keyHash: payerKey }),
        output({
          address: scriptAddressOf(core.paramsPolicy, NETWORK_ID),
          value: { [core.paramsPolicy + PROTOCOL_PARAMS]: 1n, lovelace: 2_000_000n },
          datum: {
            type: "inline",
            data: protocolParamsToData({
              programmableLogicGlobalCred: { kind: "script", hash: core.programmableLogicGlobalHash },
              issuanceLogicCred: { kind: "script", hash: core.issuanceLogicHash },
              transferCred: { kind: "script", hash: core.transferHash },
              thirdPartyCred: { kind: "script", hash: core.thirdPartyHash },
              upgradeCred: { kind: "script", hash: core.upgradeMultisigHash },
              pendingUpgradeCred: null,
            }),
          },
        }),
      ],
      [paramsRef],
    ),
  );

  const [protocolParams, cborHex, originNode] = await Promise.all([
    first(core.paramsPolicy, core.paramsPolicy + PROTOCOL_PARAMS),
    first(core.alwaysFailHash, core.cborHexCs + ISSUANCE_CBOR_HEX),
    first(core.registryNodeCs, core.registryNodeCs),
  ]);
  return { config, core, refs: { protocolParams, cborHex, originNode }, issuanceMintCode: issuanceMintCompiledCode };
}
