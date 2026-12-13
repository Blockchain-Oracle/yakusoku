import { afterEach, describe, expect, it, vi } from "vitest";
import { NETWORK } from "../networks";
import { hexToBech32 } from "../address";
import {
  checkWallet,
  consumeConnectFlag,
  enableWallet,
  fitsNetwork,
  injectedWallets,
  readNetwork,
  walletAllowed,
  walletNetwork,
  type Cip30Api,
  type InjectedWallet,
} from "./cip30";

const address = (id: number, byte = "ab") => (id === 1 ? "61" : "60") + byte.repeat(28);
function mockApi(id: number, magic?: number) {
  return {
    getNetworkId: async () => id,
    ...(magic === undefined ? {} : { cip142: { getNetworkMagic: async () => magic } }),
    getChangeAddress: vi.fn(async () => address(id)),
  } as unknown as Cip30Api;
}

describe("Cardano wallet network selection", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("requests CIP-142 and respects a declined connection", async () => {
    const enable = vi.fn().mockRejectedValue({ code: -3 });
    await expect(enableWallet({ enable } as unknown as InjectedWallet)).rejects.toMatchObject({ code: -3 });
    expect(enable).toHaveBeenCalledTimes(1);
    expect(enable).toHaveBeenCalledWith({ extensions: [{ cip: 95 }, { cip: 142 }] });
  });

  it.each([
    [1, undefined, "mainnet", "Mainnet"],
    [1, NETWORK.mainnet.magic!, "mainnet", "Mainnet"],
    [0, 1, "preprod", "Preprod"],
    [0, 42, "devnet", "Devnet"],
    [0, 2, null, "Preview"],
    [0, undefined, null, "an unidentified test network"],
    [0, 123, null, "an unsupported network"],
    [1, 1, null, "an unsupported network"],
    [0, NETWORK.mainnet.magic!, null, "an unsupported network"],
    [3, undefined, null, "an unsupported network"],
  ] as const)("resolves ID %s and magic %s to %s", async (id, magic, target, label) => {
    const read = await readNetwork(mockApi(id, magic));
    expect(read.label).toBe(label);
    expect(walletNetwork(read)).toBe(target);
    for (const n of ["mainnet", "preprod", "devnet"] as const) expect(fitsNetwork(read, n)).toBe(n === target);
  });

  it("asks before reading a CIP-30-only testnet address and keeps confirmation local to Preprod", async () => {
    const api = mockApi(0);
    expect(await checkWallet(api, "preprod")).toMatchObject({ ok: false });
    expect(await checkWallet(api, "mainnet", true)).toMatchObject({ ok: false });
    expect(await checkWallet(api, "devnet", true)).toMatchObject({ ok: false });
    expect(api.getChangeAddress).not.toHaveBeenCalled();
    expect(await checkWallet(api, "preprod", true)).toMatchObject({ ok: true, confirmedPreprod: true });
    expect(await checkWallet(api, "preprod")).toMatchObject({ ok: false });
    api.cip142 = { getNetworkMagic: async () => 2 };
    expect(await checkWallet(api, "preprod", true)).toMatchObject({ ok: false, read: { label: "Preview" } });
    expect(api.getChangeAddress).toHaveBeenCalledTimes(1);
  });

  it("rejects missing network agreement or account changes during a connection", async () => {
    const api = mockApi(1);
    const expected = hexToBech32(address(1));
    expect(await checkWallet(api, "mainnet", false, expected)).toMatchObject({ ok: true, address: expected });
    api.getChangeAddress = async () => address(1, "cd");
    await expect(checkWallet(api, "mainnet", false, expected)).rejects.toThrow("account changed");
    api.getChangeAddress = async () => address(0);
    await expect(checkWallet(api, "mainnet")).rejects.toThrow("doesn't match");
    api.getNetworkId = async () => 0;
    expect(await checkWallet(api, "mainnet")).toMatchObject({ ok: false });
  });

  it("fails closed when an available CIP-142 method fails", async () => {
    const api = mockApi(0);
    api.cip142 = { getNetworkMagic: async () => { throw new Error("Wallet unavailable"); } };
    await expect(checkWallet(api, "preprod", true)).rejects.toThrow("Wallet unavailable");
    for (const invalid of [NaN, -1, null, "1"]) {
      api.cip142 = { getNetworkMagic: vi.fn().mockResolvedValue(invalid) };
      await expect(checkWallet(api, "preprod", true)).rejects.toThrow("invalid network");
    }
    expect(api.getChangeAddress).not.toHaveBeenCalled();
  });

  it("isolates guest and devnet wallets even when browser navigation leaves a stale injection", () => {
    const enable = vi.fn();
    vi.stubGlobal("window", { cardano: {
      yakusoku: { name: "Yakusoku guest", enable },
      lace: { name: "Lace", enable },
      "devnet:Test": { name: "Test wallet", enable },
    } });
    expect(injectedWallets("mainnet").map((w) => w.id)).toEqual(["lace"]);
    expect(injectedWallets("devnet").map((w) => w.id)).toEqual(["lace"]);
    expect(injectedWallets("preprod").map((w) => w.id)).toEqual(["lace", "yakusoku"]);
    expect(walletAllowed("devnet:Test", "preprod")).toBe(false);
    expect(walletAllowed("devnet:Test", "mainnet")).toBe(false);
    expect(walletAllowed("devnet:Test", "devnet")).toBe(true);
    expect(enable).not.toHaveBeenCalled();
  });

  it("consumes the explicit connect flag once while preserving the view and anchor", () => {
    const url = new URL("https://example.org/mainnet/explore/governance?view=daos&connect=1#top");
    expect(consumeConnectFlag(url)).toBe("/mainnet/explore/governance?view=daos#top");
    expect(consumeConnectFlag(url)).toBeNull();
    expect(consumeConnectFlag(new URL("https://example.org/preprod/?connect=0"))).toBeNull();
  });
});
