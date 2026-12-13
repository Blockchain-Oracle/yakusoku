import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Vesting } from "yakusoku-off-chain";
import { hexToBech32 } from "../address";
import type { ProjectRow } from "./accounts";
import { draftVesting, fundsSchedule, schedulesOf } from "./vesting";

const mocks = vi.hoisted(() => ({
  chainNow: vi.fn(),
  vestings: vi.fn(),
  streams: vi.fn(),
  origin: vi.fn(),
  metadata: vi.fn(),
  project: vi.fn(),
  draft: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("../db", () => ({}));
vi.mock("./changes", () => ({}));
vi.mock("./opening", () => ({}));
vi.mock("./accounts", () => ({ loadProject: mocks.project }));
vi.mock("./payments", () => ({ draftPaymentItem: mocks.draft }));
vi.mock("./chain", () => ({
  chainNow: mocks.chainNow,
  getChain: async () => ({
    builder: { chain: async () => ({ params: { coinsPerUtxoSize: 4310 } }) },
    horizonMs: 240_000,
    provider: { get: mocks.metadata },
  }),
}));
vi.mock("./offchain", () => ({
  offchain: async () => ({
    ...(await import("yakusoku-off-chain")),
    loadVestings: mocks.vestings,
    loadStreams: mocks.streams,
  }),
}));
vi.mock("./schedule-ledger", () => ({
  scheduleLedger: async () => ({
    origin: mocks.origin,
    vestingOf: (v: Vesting) => v.record,
  }),
}));

const project = { network: "devnet", slug: "studio" } as ProjectRow;
const hash = "01".repeat(28);
const recipient = hexToBech32("60" + hash);
const address = hexToBech32("70" + "02".repeat(28));
const start = 1_797_000_010_000;
const end = start + 100_000;
const recovery = end + 100_000;
const loaded = { scripts: { scripts: { home: { hash } }, addresses: { vesting: address } } };
const view = { members: [], payees: [{ address: recipient, key: hash, label: "Recipient" }] };

function leg(total: bigint, held = total, startTime = start, endTime = end, outputIndex = 0): Vesting {
  return {
    record: {
      startTime,
      endTime,
      recoveryTime: recovery,
      locker: { kind: "script", hash },
      beneficiary: { kind: "key", hash },
      vesting: [{ policyId: "", assetName: "", total }],
    },
    utxo: {
      input: { txHash: "aa".repeat(32), outputIndex },
      output: { address, amount: [{ unit: "lovelace", quantity: String(held) }] },
    },
  };
}

function display(primary: Vesting, lock?: Vesting, live = lock ? [lock, primary] : [primary]) {
  mocks.vestings.mockResolvedValue(live);
  mocks.origin.mockResolvedValue({ id: "agreement", primary, parts: lock ? [lock, primary] : [primary], legacyIds: [] });
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.metadata.mockResolvedValue([]);
  mocks.project.mockResolvedValue({ loaded, view });
  mocks.streams.mockResolvedValue([]);
  // Stop immediately after checking the draft terms, before building a payment.
  mocks.draft.mockImplementation((_n, _s, _d, _signers, _payer, make) => make(loaded, view));
});

describe("ADA vesting balances", () => {
  it("waits for a block at the real Mainnet lock's unlock time before making 2 ADA claimable", async () => {
    // Public output b30860e1766f8e389bef12f5f2870be5739a02103fb9b5c35591ac76aa3ccafe#0.
    // The successful claim's lower validity bound was 13:56:42 UTC, 42 seconds after unlock.
    const mainnet = { ...project, network: "mainnet", slug: "yakusoku" } as ProjectRow;
    const unlock = Date.parse("2026-12-13T13:56:00Z");
    const lock = leg(2_000_000n, 2_000_000n, unlock - 1000, unlock);
    lock.record.recoveryTime = 0x1a274d13f40;
    display(lock);
    const wall = vi.spyOn(Date, "now").mockReturnValue(unlock - 10_000);
    try {
      mocks.chainNow.mockResolvedValue(unlock - 20_000);
      expect((await schedulesOf(mainnet)).found[0].view).toMatchObject({ waitingForBlock: false, claimable: "0" });
      wall.mockReturnValue(unlock + 10_000);
      const delayed = await schedulesOf(mainnet);
      expect(delayed.asOf).toBe(unlock - 20_000);
      expect(delayed.found[0].view).toMatchObject({ waitingForBlock: true, next: unlock, vested: "0", claimable: "0" });
      for (const tip of [unlock, unlock + 42_000]) {
        wall.mockReturnValue(tip + 10_000);
        mocks.chainNow.mockResolvedValue(tip);
        expect((await schedulesOf(mainnet)).found[0].view).toMatchObject({
          waitingForBlock: false, state: "released", vested: "2000000", claimable: "2000000",
        });
      }
    } finally {
      wall.mockRestore();
    }
  });

  it("uses the actual start of a custom first unlock and checks the signed split", async () => {
    const cliff = start + 30_000;
    display(leg(9_000_000n, 9_000_000n, cliff, end), leg(3_000_000n, 3_000_000n, cliff - 1000, cliff, 1));
    const entry = (bps: string) => [{ label: "" + 0x594b5643, json_metadata: ["yakusoku-cliff-v1", String(start), bps] }];
    mocks.metadata.mockResolvedValue(entry("2500"));
    expect((await schedulesOf(project, cliff)).found[0].view).toMatchObject({
      start,
      cliff,
      atCliff: "3000000",
      total: "12000000",
      claimable: "3000000",
    });
    mocks.metadata.mockResolvedValue(entry("3500"));
    expect((await schedulesOf(project, cliff)).found).toHaveLength(0);
  });
  it("does not turn minimum ADA on an older small lock into early pay or negative claims", async () => {
    display(leg(100_000n, 1_450_000n, end - 1000, end));
    const before = await schedulesOf(project, start);
    expect(before.found[0].view).toMatchObject({ claimed: "0", claimable: "0", total: "100000" });
    expect((await schedulesOf(project, end)).found[0].view.claimable).toBe("100000");
  });

  it("caps each continuing leg independently and releases its floor at the end", async () => {
    const cliff = leg(4_000_000n, 4_000_000n, start - 1000, start, 1);
    const line = leg(10_000_000n, 2_000_000n);
    display(line, cliff);
    expect((await schedulesOf(project, end - 1)).found[0].view).toMatchObject({ claimed: "8000000", claimable: "4500000" });
    display(line, cliff, [line]);
    expect((await schedulesOf(project, end - 1)).found[0].view).toMatchObject({ claimed: "12000000", claimable: "500000" });
    expect((await schedulesOf(project, end)).found[0].view.claimable).toBe("2000000");
  });

  it("keeps independent schedules available when bundles and unreadable records coexist", async () => {
    const supported = leg(8_000_000n);
    const bundle = leg(2_000_000n);
    bundle.record.vesting.push({ policyId: hash, assetName: "", total: 123n });
    display(supported, undefined, [bundle, leg(1_800_000n), supported]);
    mocks.origin.mockRejectedValueOnce(new Error("Missing predecessor"));
    mocks.streams.mockResolvedValue([{ record: { assets: [] } }, { record: { assets: [{}, {}] } }]);
    const result = await schedulesOf(project, start + 50_000);
    expect(result.skipped).toBe(4);
    expect(result.found.map((f) => f.view.claimable)).toEqual(["4000000"]);
  });

  it("rejects small ADA outputs before signing, including either half of a split cliff", async () => {
    const draft = (amount: string, cliff: number | null) =>
      draftVesting(
        "devnet",
        "studio",
        { keyHash: hash, address: recipient },
        {
          amount,
          start,
          cliff,
          end,
          recovery,
          recipient,
          label: "Recipient",
          unit: "lovelace",
          reason: "",
          signers: [hash],
          stoppable: false,
        },
        { kind: "browser", address: recipient, utxos: [] },
      );
    await expect(draft("100000", null)).rejects.toMatchObject({ label: "minimum ADA" });
    await expect(draft("10000000", start + 1000)).rejects.toThrow(/cliff payment/);
    await expect(draft("10000000", end - 1000)).rejects.toThrow(/after the cliff/);
    await expect(draft("10000000", start + 50_000)).resolves.toMatchObject({
      payouts: [{ assets: { lovelace: 5_000_000n } }, { assets: { lovelace: 5_000_000n } }],
    });
  });
});

it("includes vested milestone releases in schedule history after the last claim", () => {
  expect(fundsSchedule({ kind: "release", detail: { vested: true } })).toBe(true);
  expect(fundsSchedule({ kind: "release", detail: { vested: false } })).toBe(false);
  expect(fundsSchedule({ kind: "recovery", detail: { vested: true } })).toBe(false);
  expect(fundsSchedule({ kind: "vesting", detail: null })).toBe(true);
});
