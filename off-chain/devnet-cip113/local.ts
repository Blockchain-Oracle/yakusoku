// Bootstrap the web application's membership registry on an existing local Yaci
// chain. No wallet mnemonic is read from the environment or written to disk.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { MeshWallet, YaciProvider, TxBuilder, deserializeAddress } from "@meshsdk/core";
import type { CoreDeployment } from "@contracts-library/meshjs";
import { resolveNetwork, waitForTx } from "../src/node.js";
import { deployCore } from "./deploy.js";

const dir = resolve(process.argv[2] ?? "../web/.data");
const file = resolve(dir, "devnet-membership.json");
const url = "http://127.0.0.1:8080/api/v1/";
const adminUrl = "http://127.0.0.1:10000/";
const provider = new YaciProvider(url, adminUrl);
if (existsSync(file)) {
  const existing = JSON.parse(readFileSync(file, "utf8")) as CoreDeployment;
  const u = existing.refs.protocolParams;
  const current = await provider.fetchAddressUTxOs(u.output.address);
  if (!current.some((v) => v.input.txHash === u.input.txHash && v.input.outputIndex === u.input.outputIndex))
    throw new Error("This file belongs to another devnet. Archive it before initializing a new chain.");
  console.log("Existing membership registry verified.");
} else {
  const wallet = new MeshWallet({
    networkId: 0,
    fetcher: provider,
    submitter: provider,
    key: { type: "mnemonic", words: MeshWallet.brew() as string[] },
  });
  await wallet.init();
  const address = await wallet.getChangeAddress();
  for (const [index, amount] of [200, 20, 20, 20, 20].entries()) {
    for (let attempt = 0; ; attempt++) {
      try {
        await provider.addressTopup(address, String(amount));
        break;
      } catch (e) {
        if (attempt >= 5) throw e;
        await pause(3000);
      }
    }
    for (let i = 0; i < 30 && (await provider.fetchAddressUTxOs(address)).length <= index; i++) await pause(1000);
  }
  const network = await resolveNetwork(
    { network: "preprod", networkId: 0, provider: { kind: "yaci", url, adminUrl }, mnemonic: [] },
    provider,
  );
  const registry = await deployCore(
    new TxBuilder({ network, provider }),
    wallet,
    deserializeAddress(address).pubKeyHash,
    async (name, tx) => {
      await tx.sign({ signers: [wallet], partial: false });
      await tx.submit();
      await waitForTx(provider, tx.txHash);
      console.log(name, tx.txHash);
      return tx.txHash;
    },
    (a) => provider.fetchAddressUTxOs(a),
  );
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    file,
    JSON.stringify(registry, (_, v) => (typeof v === "bigint" ? v.toString() : v)),
    { flag: "wx" },
  );
  console.log("Membership registry available to the local web app.");
}
