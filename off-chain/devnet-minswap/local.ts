// Local Yaci only. This utility never reads the project wallet or provider settings.
import { mkdirSync, existsSync, readFileSync, writeFileSync, renameSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { scriptAddressOf } from "@contracts-library/meshjs";
import {
  MeshWallet,
  YaciProvider,
  deserializeAddress,
  TxBuilder,
  mConStr0,
  output,
  spend,
  mint,
  type UTxO,
  type BuiltTx,
} from "@meshsdk/core";
import { resolveNetwork, waitForTx } from "../src/node.js";
import { instantiate } from "./scripts.js";
import { verifiedBlueprint, revision } from "./source.js";

type Ref = { txHash: string; outputIndex: number };
type State = { seed: Ref; revision: string; refs: Record<string, Ref>; genesis?: string };
const dir = resolve(import.meta.dirname, "../../web/.data");
const addressOf = (hash: string) => scriptAddressOf(hash, 0);
const url = "http://127.0.0.1:8080/api/v1/",
  adminUrl = "http://127.0.0.1:10000/";
const ref = (u: Ref) => u.txHash + "#" + u.outputIndex;
const provider = new YaciProvider(url, adminUrl);
const progress = dir + "/minswap-bootstrap.json",
  walletPath = dir + "/minswap-local-wallet.json",
  manifest = dir + "/devnet-minswap.json";
const save = (file: string, value: unknown) => {
  writeFileSync(file + ".tmp", JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(file + ".tmp", file);
};
async function main() {
  const blueprint = await verifiedBlueprint();
  const network = await resolveNetwork(
    { network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl }, mnemonic: [] },
    provider,
  );
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existsSync(walletPath)) {
    if (existsSync(progress) || existsSync(manifest)) throw Error("Missing local deployer for the existing DEX.");
    writeFileSync(walletPath, JSON.stringify(MeshWallet.brew()), { mode: 0o600, flag: "wx" });
  }
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: JSON.parse(readFileSync(walletPath, "utf8")) },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  const key = deserializeAddress(address).pubKeyHash;
  const builder = new TxBuilder({ network, provider });
  let state: State;
  const live = () => provider.fetchAddressUTxOs(address);
  if (existsSync(progress)) {
    state = JSON.parse(readFileSync(progress, "utf8"));
    if (state.revision !== revision) throw Error("Source revision changed.");
  } else {
    if (existsSync(manifest)) throw Error("Deployment record exists without its bootstrap file.");
    for (const [index, amount] of [350, 30, 15].entries()) {
      if ((await live()).length > index) continue;
      for (let i = 0; ; i++)
        try {
          await provider.addressTopup(address, String(amount));
          break;
        } catch (e) {
          if (i >= 5) throw e;
          await pause(2500);
        }
      for (let i = 0; i < 30 && (await live()).length <= index; i++) await pause(1000);
    }
    const utxos = await live();
    if (utxos.length < 3) throw Error("Local faucet did not provide seed and collateral.");
    const seed = utxos.find((u) => u.output.amount[0]?.quantity === "30000000") ?? utxos[1];
    state = { revision, seed: seed.input, refs: {} };
    save(progress, state);
  }
  const scripts = instantiate(blueprint, state.seed, key);
  const names = Object.keys(scripts) as (keyof typeof scripts)[];
  const store = addressOf(scripts.order.hash);
  const submit = async (tx: BuiltTx) => {
    await tx.sign({ signers: [wallet], partial: false });
    await tx.submit();
    await waitForTx(provider, tx.txHash);
    return tx.txHash;
  };
  const saved = await provider.fetchAddressUTxOs(store);
  for (const name of names) {
    const s = scripts[name];
    const existing = saved.find((u) => u.output.scriptHash === s.hash);
    if (existing) {
      state.refs[name] = existing.input;
      save(progress, state);
      continue;
    }
    if (state.refs[name]) throw Error("A recorded reference is missing. Check the local network.");
    if (!(await live()).some((u) => ref(u.input) === ref(state.seed))) throw Error("Seed unavailable before bootstrap.");
    const tx = await builder.build([output({ address: store, value: {}, scriptRef: { code: s.code, version: "V2" } })], {
      payer: wallet,
      canSelect: (u) => ref(u) !== ref(state.seed),
    });
    await submit(tx);
    const u = (await provider.fetchAddressUTxOs(store)).find((u) => u.input.txHash === tx.txHash && u.output.scriptHash === s.hash);
    if (!u) throw Error("Cannot verify " + name + " at the script store.");
    state.refs[name] = u.input;
    save(progress, state);
    console.log("stored", name, ref(u.input));
  }
  const auth = scripts.authen.hash;
  const factoryAddress = addressOf(scripts.factory.hash);
  const globalAddress = addressOf(auth);
  const factoryUnit = auth + "4d5346",
    globalUnit = auth + "4d534753";
  const has = (unit: string) => (u: UTxO) => u.output.amount.some((a) => a.unit === unit && a.quantity === "1");
  let global = (await provider.fetchAddressUTxOs(globalAddress)).find(has(globalUnit));
  if (!global) {
    if (state.genesis) throw Error("Genesis missing from this local network.");
    const seed = (await live()).find((u) => ref(u.input) === ref(state.seed));
    if (!seed) throw Error("Seed already spent. Check earlier submissions.");
    const admin = mConStr0([key]);
    const genesis = await builder.build(
      [
        spend.pubKey({ utxo: seed }),
        mint.plutus({
          script: { reference: state.refs.authen, scriptHash: auth, version: "V2" },
          assets: { "4d5346": 1n, "4d534753": 1n },
          redeemer: { data: mConStr0([]) },
        }),
        output({
          address: factoryAddress,
          value: { [factoryUnit]: 1n, lovelace: 3000000n },
          datum: { type: "inline", data: mConStr0(["00", "ff".repeat(32) + "00"]) },
        }),
        output({
          address: globalAddress,
          value: { [globalUnit]: 1n, lovelace: 4000000n },
          datum: { type: "inline", data: mConStr0([[admin], admin, admin, admin, admin, admin]) },
        }),
      ],
      { payer: wallet },
    );
    await submit(genesis);
    global = (await provider.fetchAddressUTxOs(globalAddress)).find(has(globalUnit));
  }
  const factories = (await provider.fetchAddressUTxOs(factoryAddress)).filter(has(factoryUnit));
  if (!global || !factories.length) throw Error("Could not verify both authentication assets.");
  state.genesis = global.input.txHash;
  save(progress, state);
  save(manifest, {
    network: "devnet",
    ...state,
    factoryAddress,
    globalAddress,
    global: global.input,
    poolStakeKey: key,
    store,
    hashes: Object.fromEntries(names.map((k) => [k, scripts[k].hash])),
  });
  console.log("Verified factory and global settings", state.genesis);
}
main().catch((e) => {
  const message = e instanceof Error ? e.message : String(e);
  console.error(
    message
      .replace(/[0-9a-f]{72,}/gi, "[bytes]")
      .replace(/(mnemonic|words|seed phrase).*/gi, "[wallet]")
      .slice(0, 340),
  );
  process.exitCode = 1;
});
