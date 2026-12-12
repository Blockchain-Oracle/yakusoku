import { beforeEach, describe, expect, it, vi } from "vitest";
import { hexToBech32 } from "../address";
import { devnetTransaction } from "./devnet-transaction";

const mocks = vi.hoisted(() => ({ chain: vi.fn(), get: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./chain", () => ({ getChain: mocks.chain }));

const hash = "ab".repeat(32);
const blockHash = "bc".repeat(32);
const address = hexToBech32("60" + "0f".repeat(28));
const asset = "21".repeat(28) + "4142";
const row = (tx_hash: string, output_index: number, lovelace: string) => ({
  tx_hash,
  output_index,
  address,
  amount: [{ unit: "lovelace", quantity: lovelace }],
  data_hash: null as string | null,
  inline_datum: null as string | null,
  reference_script_hash: null as string | null,
  collateral: false,
  reference: false,
});

function fixture() {
  const input = row("01".repeat(32), 7, "6000000");
  const output = row(hash, 0, "2500000");
  // A freshly minted asset is absent from the funding input.
  output.amount.push({ unit: asset, quantity: "9007199254740993" });
  output.inline_datum = "d87980";
  const change = row(hash, 1, "3200000");
  const script = row("02".repeat(32), 4, "4000000");
  script.reference_script_hash = "ef".repeat(28);
  const collateral = row("03".repeat(32), 3, "5000000");
  const body = { hash, inputs: [input], outputs: [change, output] };
  const header = {
    ...structuredClone(body),
    block_height: 55,
    slot: 88,
    invalid: false as boolean | undefined,
    valid_contract: undefined as boolean | undefined,
    netowrk_id: 0,
    utxo_count: 1,
    total_output: 5700000,
    fees: 300000,
    reference_inputs: [script],
    collateral_inputs: [collateral],
  };
  const block = { hash: blockHash, height: 55, number: 55, slot: 88, time: 1797000100, tx_count: 1 };
  const entries = [{ tx_hash: hash, block_number: 55, slot: 88, fee: 300000, total_output: 5700000 }];
  const data: Record<string, unknown> = {
    ["txs/" + hash]: header,
    ["txs/" + hash + "/utxos"]: body,
    "blocks/55": block,
    [`blocks/${blockHash}/txs?count=100&page=1`]: entries,
  };
  mocks.get.mockImplementation(async (path: string) => structuredClone(data[path]));
  return { header, body, block, entries, data };
}

describe("Devnet transaction details", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.chain.mockResolvedValue({ network: "devnet", networkId: 0, provider: { get: mocks.get } });
  });

  it("reads exact native units and references, with unspent collateral and reference scripts separate", async () => {
    fixture();
    const tx = await devnetTransaction(hash);
    expect(mocks.chain).toHaveBeenCalledWith("devnet");
    expect(tx).toMatchObject({
      hash,
      valid: true,
      block: 55,
      blockHash,
      slot: 88,
      confirmedAt: new Date(1797000100000).toISOString(),
      fee: "300000",
      inputs: [{ hash: "01".repeat(32), index: 7 }],
      outputs: [
        {
          hash,
          index: 0,
          datum: true,
          assets: [
            { unit: "lovelace", quantity: "2500000" },
            { unit: asset, quantity: "9007199254740993" },
          ],
        },
        { hash, index: 1 },
      ],
      references: [{ hash: "02".repeat(32), index: 4, script: true }],
      collateral: [{ hash: "03".repeat(32), index: 3 }],
    });
  });

  it("does not count flagged collateral, collateral returns or reference inputs as a transfer", async () => {
    const f = fixture();
    f.body.inputs.push({ ...f.header.reference_inputs[0], reference: true }, { ...f.header.collateral_inputs[0], collateral: true });
    f.body.outputs.push({ ...row(hash, 2, "4500000"), collateral: true });
    const tx = await devnetTransaction(hash);
    expect(tx?.inputs).toHaveLength(1);
    expect(tx?.outputs).toHaveLength(2);
    expect(tx?.references).toHaveLength(1);
    expect(tx?.collateral).toHaveLength(1);
  });

  it("does not call an ordinary input unspent when the same coin also backed collateral", async () => {
    const f = fixture();
    f.header.collateral_inputs = f.header.inputs;
    const tx = await devnetTransaction(hash);
    expect(tx?.inputs).toHaveLength(1);
    expect(tx?.collateral).toEqual([]);
  });

  it("requires explicit success on the local chain", async () => {
    const f = fixture();
    f.header.invalid = undefined;
    expect(await devnetTransaction(hash)).toBeNull();
    f.header.valid_contract = true;
    expect((await devnetTransaction(hash))?.valid).toBe(true);
    f.header.invalid = true;
    expect(await devnetTransaction(hash)).toBeNull();
    f.header.invalid = false;
    f.header.valid_contract = false;
    expect(await devnetTransaction(hash)).toBeNull();
    mocks.chain.mockResolvedValue({ network: "preprod", networkId: 0, provider: { get: mocks.get } });
    fixture();
    expect(await devnetTransaction(hash)).toBeNull();
  });

  it("refuses missing data and inconsistent block, amount, address or transaction details", async () => {
    const mutations: ((f: ReturnType<typeof fixture>) => void)[] = [
      (f) => {
        f.header.hash = blockHash;
      },
      (f) => {
        f.body.hash = blockHash;
      },
      (f) => {
        f.header.netowrk_id = 1;
      },
      (f) => {
        f.block.hash = hash;
      },
      (f) => {
        f.block.slot++;
      },
      (f) => {
        f.block.height++;
      },
      (f) => {
        f.block.tx_count++;
      },
      (f) => {
        f.entries[0].tx_hash = blockHash;
      },
      (f) => {
        f.entries[0].fee++;
      },
      (f) => {
        f.header.utxo_count++;
      },
      (f) => {
        f.header.total_output++;
      },
      (f) => {
        f.body.outputs.pop();
      },
      (f) => {
        f.body.inputs[0].output_index++;
      },
      (f) => {
        f.body.outputs[0].tx_hash = blockHash;
      },
      (f) => {
        f.body.outputs[0].output_index = 0;
      },
      (f) => {
        f.body.outputs[1].amount[1].quantity = "9007199254740992";
      },
      (f) => {
        f.body.outputs[0].amount.push({ unit: "lovelace", quantity: "1" });
      },
      (f) => {
        f.header.collateral_inputs[0].address = hexToBech32("61" + "00".repeat(28));
      },
      (f) => {
        f.header.reference_inputs[0].amount[0].quantity = "2.5";
      },
    ];
    for (const mutate of mutations) {
      const f = fixture();
      mutate(f);
      expect(await devnetTransaction(hash)).toBeNull();
    }
  });

  it("rejects malformed IDs without a lookup and returns no partial data after provider failure", async () => {
    expect(await devnetTransaction(hash + "/other")).toBeNull();
    expect(mocks.chain).not.toHaveBeenCalled();
    mocks.get.mockRejectedValue(new Error("Offline"));
    expect(await devnetTransaction(hash)).toBeNull();
  });
});
