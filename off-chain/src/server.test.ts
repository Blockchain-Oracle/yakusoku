// The two server-side checks a person's money depends on: who signed in, and
// whose signatures a payment holds once a co-signer's witnesses are merged.

import { describe, expect, it } from "vitest";
import { DEFAULT_PROTOCOL_PARAMETERS, guard, MeshWallet, output, TxBuilder } from "@meshsdk/core";

import { mergeWitness, paymentKeyOf, verifySignIn } from "./server.js";

const toHex = (s: string) => Buffer.from(s, "utf8").toString("hex");

async function wallet() {
  const w = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: MeshWallet.brew() as string[] } });
  await w.init();
  return { w, address: await w.getChangeAddress() };
}

describe("sign-in", () => {
  const message = "yakusoku.test wants you to sign in on preprod\nnonce 4f9c2a71b0d34e8a\n2026-12-11T15:02:00Z";

  it("accepts the address's payment key signing the message", async () => {
    const { w, address } = await wallet();
    const signed = await w.signData(toHex(message), address);
    expect(await verifySignIn(message, signed, address)).toBe(true);
  });

  it("refuses another message, another address, and the stake key", async () => {
    const { w, address } = await wallet();
    const other = await wallet();
    const signed = await w.signData(toHex(message), address);
    expect(await verifySignIn(message.replace("preprod", "mainnet"), signed, address)).toBe(false);
    expect(await verifySignIn(message, signed, other.address)).toBe(false);
    const reward = (await w.getRewardAddresses())[0]!;
    const byStake = await w.signData(toHex(message), reward);
    expect(await verifySignIn(message, byStake, address)).toBe(false);
  });
});

describe("witness merge", () => {
  it("adds each co-signer's witness to the stored bytes and reads back who signed", async () => {
    const a = await wallet();
    const b = await wallet();
    const builder = new TxBuilder({ network: "preprod", params: DEFAULT_PROTOCOL_PARAMETERS });
    const utxo = { input: { txHash: "ab".repeat(32), outputIndex: 0 }, output: { address: a.address, amount: [{ unit: "lovelace", quantity: "20000000" }] } };
    const built = await builder.build(
      [guard.pubKey({ keyHash: paymentKeyOf(b.address) }), output({ address: b.address, value: { lovelace: 3_000_000n } })],
      { payer: { changeAddress: a.address, utxos: [utxo] } },
    );
    const unsigned = built.tx;

    const first = await mergeWitness(unsigned, await b.w.signTx(unsigned, true, false));
    expect(first.added).toEqual([paymentKeyOf(b.address)]);

    const second = await mergeWitness(first.tx, await a.w.signTx(unsigned, true, false));
    expect(second.signed.sort()).toEqual([paymentKeyOf(a.address), paymentKeyOf(b.address)].sort());
    expect(second.added).toEqual([paymentKeyOf(a.address)]);

    // The same witness again adds nobody; a witness over another body is refused.
    expect((await mergeWitness(second.tx, await b.w.signTx(unsigned, true, false))).added).toEqual([]);
    const other = await builder.build([output({ address: b.address, value: { lovelace: 4_000_000n } })], { payer: { changeAddress: a.address, utxos: [utxo] } });
    await expect(mergeWitness(unsigned, await a.w.signTx(other.tx, true, false))).rejects.toThrow();
  });
});
