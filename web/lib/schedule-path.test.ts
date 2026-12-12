import { describe, expect, it } from "vitest";
import { streamTag, advance, ancestry, idOf, pairAtFunding, ref, returned, type Point, type Transfer } from "./schedule-path";

const p = (hash: string, index = 0, datum = "first", qty = "3000000", address = "contract"): Point => ({
  address,
  tx_hash: hash.repeat(64),
  output_index: index,
  inline_datum: datum,
  amount: [{ unit: "lovelace", quantity: qty }],
});
const transfer = (inputs: Point[], outputs: Point[]): Transfer => ({ hash: outputs[0].tx_hash, inputs, outputs });
const readFrom =
  (...txs: Transfer[]) =>
  async (hash: string) => {
    const tx = txs.find((x) => x.hash === hash);
    if (!tx) throw new Error("missing transaction");
    return tx;
  };

describe("Agreement identity and receipts", () => {
  it("binds stream payouts to both parts of the spent reference", () => {
    const hash = "a0".repeat(32);
    const data = "d8799f5820" + hash + "00ff";
    expect(streamTag(data, hash, 0)).toBe(true);
    expect(streamTag(data, hash, 1)).toBe(false);
    expect(streamTag(data, "b0".repeat(32), 0)).toBe(false);
    expect(streamTag(data.replace("d879", "d87a"), hash, 0)).toBe(false);
    expect(streamTag(null, hash, 0)).toBe(false);
    expect(streamTag("ffaa", hash, 0)).toBe(false);
  });
  it("keeps even two identical terms in one transaction separate", async () => {
    const a = p("1"),
      b = p("1", 1),
      funding = transfer([], [a, b]);
    const read = readFrom(funding);
    expect(idOf((await ancestry(a, false, read)).root)).not.toBe(idOf((await ancestry(b, false, read)).root));
    const tx = transfer([b], [p("2", 0, "", "2750000", "recipient")]);
    expect(advance([a], tx, false)).toBeNull();
    expect(advance([b], tx, false)?.open).toEqual([]);
  });
  it("follows partial claims and a new recipient back to one funding reference", async () => {
    const funding = p("1"),
      partial = p("2", 1, "first", "2000000"),
      moved = p("3", 0, "second", "2000000");
    const read = readFrom(transfer([], [funding]), transfer([funding], [partial]), transfer([partial], [moved]));
    const result = await ancestry(moved, true, read);
    expect(result.steps.map(ref)).toEqual([funding, partial, moved].map(ref));
    expect(idOf(result.root)).toBe(idOf(funding));
  });
  it("only joins the original cliff and line, even after spending the cliff", () => {
    const cliff = p("a", 0, "lock"),
      line = p("a", 1, "line");
    const tx = transfer([p("b", 1, "", "4000000", "account")], [cliff, line]);
    const decode = (o: Point) => ({
      unit: "lovelace",
      owner: "recipient",
      locker: "account",
      recovery: 9000,
      start: o.inline_datum === "lock" ? 0 : 1000,
      end: o.inline_datum === "lock" ? 1000 : 8000,
    });
    expect(pairAtFunding(cliff, tx, decode, "account").primary).toBe(line);
    expect(pairAtFunding(line, tx, decode, "account").parts).toEqual([cliff, line]);
    expect(pairAtFunding(line, tx, decode, "other account").parts).toEqual([line]);
    const continuation = p("c", 0, "line", "2000000");
    expect(advance([cliff, line], transfer([cliff, line], [continuation]), false)?.open).toEqual([continuation]);
    const separate = transfer(tx.inputs, [p("d", 0, "line")]);
    expect(pairAtFunding(separate.outputs[0], separate, decode, "account").parts).toHaveLength(1);
  });
  it("fails closed without a provable predecessor or with ambiguous continuations", async () => {
    const a = p("1"),
      b = p("2"),
      c = p("2", 1);
    await expect(ancestry(b, true, readFrom(transfer([a], [b])))).rejects.toThrow();
    expect(() => advance([a], transfer([a], [b, c]), true)).toThrow();
    const both = transfer([a, p("3")], [p("4", 0, "", "6000000", "recipient")]);
    expect(advance([a], both, false)?.mixed).toBe(true);
  });
  it("records the increase in the account, excluding the pre-existing balance and signer change", () => {
    const lock = p("1"),
      account = p("a", 0, "account", "9007199254740993", "account");
    const tx = transfer([lock, account], [p("b", 0, "account", "9007199257740993", "account"), p("b", 1, "", "8925000", "signer")]);
    expect(returned(tx, "account", [lock])).toEqual([{ unit: "lovelace", quantity: "3000000" }]);
    expect(() => returned(tx, "account", [p("1", 0, "first", "2000000")])).toThrow();
  });
});
