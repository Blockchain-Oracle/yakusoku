import { assembleTxPrototype, DEFAULT_PROTOCOL_PARAMETERS, MeshWallet, output, resolveTxHash, TxBuilder } from "@meshsdk/core";
import { transactionPrototypeToHex } from "@meshsdk/core-cst";
import { describe, expect, it } from "vitest";
import { paymentEvidencePart, type PaymentEvidence } from "./account/pay.js";
import { mergeWitness } from "./server.js";

const evidence: PaymentEvidence = { kind: "file", sha256: "a".repeat(64) };

describe("Payment evidence builder", () => {
  it("uses the same committed bytes as the web verifier", () => {
    const { prototype } = assembleTxPrototype([paymentEvidencePart(evidence)], { fee: 160000n });
    expect(transactionPrototypeToHex(prototype)).toBe(
      "84a30180021a00027100075820b74d9b3363727388105e6fa5a2c9f03e872552fd6938e876dc70e3b15657ecf4a0f5a11a594b5355836b79616b75736f6b752d76316466696c657840" +
        "61".repeat(64),
    );
  });

  it("does not forward malformed evidence or private fields", () => {
    const named = { ...evidence, filename: "secret.pdf" };
    expect(() => paymentEvidencePart(named)).toThrow();
    expect(() => paymentEvidencePart({ ...evidence, sha256: "a".repeat(63) })).toThrow();
    expect(() => paymentEvidencePart({ ...evidence, sha256: "F".repeat(64) })).toThrow();
  });

  it("retains metadata through balancing and witness merging", async () => {
    const wallet = new MeshWallet({ networkId: 0, key: { type: "mnemonic", words: MeshWallet.brew() as string[] } });
    await wallet.init();
    const address = await wallet.getChangeAddress();
    const utxo = {
      input: { txHash: "ab".repeat(32), outputIndex: 0 },
      output: { address, amount: [{ unit: "lovelace", quantity: "20000000" }] },
    };
    const builder = new TxBuilder({ network: "preprod", params: DEFAULT_PROTOCOL_PARAMETERS });
    const { tx } = await builder.build(
      [
        output({ address, value: { lovelace: 3_000_000n } }),
        output({ address, value: { lovelace: 5_000_000n } }),
        paymentEvidencePart({ kind: "link", sha256: evidence.sha256 }),
      ],
      { payer: { changeAddress: address, utxos: [utxo] } },
    );
    const signed = await mergeWitness(tx, await wallet.signTx(tx, true, false));
    expect(resolveTxHash(signed.tx)).toBe(resolveTxHash(tx));
    for (const bytes of [tx, signed.tx]) {
      expect(bytes).toContain("07582075e33faa4ede18d242c4488566d0d4760b7e622e3f488ad2cb25742c074d88de");
      expect(bytes.endsWith("f5a11a594b5355836b79616b75736f6b752d7631646c696e6b7840" + "61".repeat(64))).toBe(true);
    }
  });
});
