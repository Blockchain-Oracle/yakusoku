import { describe, expect, it } from "vitest";
import { matchScheduleIds, scheduleCsv, schedulePath, type ScheduleLine } from "./schedule-list";
import { TUSDM } from "./networks";

const first = "a".repeat(64) + "-0";
const second = "a".repeat(64) + "-1";
const legacy = "b".repeat(16);
const terms = {
  stoppable: false,
  unit: TUSDM,
  total: "1000000000000001234",
  start: 1_000,
  cliff: null,
  atCliff: null,
  end: 2_000,
  recovery: 10_000,
  reserve: null,
  recipientKey: "original",
};

describe("the public schedule list", () => {
  it("does not attach one historical stop to two matching agreements", () => {
    const match = matchScheduleIds(
      [{ id: first, legacyId: legacy }],
      [
        { id: first, legacyIds: [legacy] },
        { id: second, legacyIds: [legacy] },
      ],
    );
    expect(match(first)).toBe(first);
    expect(match(second)).toBe(second);
    expect(match(legacy)).toBeNull();
    expect(matchScheduleIds([{ id: first, legacyId: legacy }], [])(legacy)).toBe(first);
  });

  it("exports the actual output identities and exact quantities, with no invented live balance on completed locks", () => {
    const rows: ScheduleLine[] = [first, second].map((id) => ({
      id,
      terms,
      status: "claimed",
      fundingTx: "a".repeat(64),
      finalTx: "c".repeat(64),
      finalAt: 4000,
      finalOutput: 0,
    }));
    const text = scheduleCsv("preprod", "project", 5000, rows);
    const [header, ...data] = text.trim().split("\r\n");
    expect(data).toHaveLength(2);
    for (const [ix, line] of data.entries()) {
      const record = Object.fromEntries(header.split(",").map((key, k) => [key, line.split(",")[k]]));
      expect(record["agreement id"]).toBe(rows[ix].id);
      expect(record["asset id"]).toBe(TUSDM);
      expect(record["funded"]).toBe("1000000000000.001234");
      expect(record["funded base units"]).toBe(terms.total);
      expect(record["cliff base units"]).toBe(terms.total);
      expect(record["claimable base units"]).toBe("");
      expect(record["final output index"]).toBe("0");
      expect(record["final UTC"]).toBe("1970-01-01T00:00:04.000Z");
      expect(record["schedule path"]).toBe("/preprod/project/vesting/" + rows[ix].id);
      expect(record["funding explorer"]).toBe("https://preprod.cexplorer.io/tx/" + rows[ix].fundingTx);
      expect(record["final explorer"]).toBe("https://preprod.cexplorer.io/tx/" + rows[ix].finalTx);
    }
  });

  it("totals every closed release, return and fee without adding signer change or counting wallet moves", () => {
    const shared = { tx: "c".repeat(64), at: 20, to: null, home: [], toRecipient: [] };
    const text = scheduleCsv("devnet", "project", 100, [
      {
        id: first,
        terms: { ...terms, unit: "lovelace" },
        status: "stopped",
        events: [
          { ...shared, how: "claimed", fee: "5", toRecipient: [{ unit: "lovelace", quantity: "123" }] },
          { ...shared, how: "moved", fee: "4" },
          {
            ...shared,
            how: "stopped",
            fee: "3",
            toRecipient: [{ unit: "lovelace", quantity: "100" }],
            home: [{ unit: "lovelace", quantity: "44" }],
          },
        ],
      },
    ]);
    expect(text.trim().split(",").slice(-6)).toEqual(["223", "44", "44", "12", "", ""]);
  });

  it("links the funding transaction and exact closing output on the local network", () => {
    const base = "http://127.0.0.1:4632";
    const rows = [{ id: first, terms, status: "claimed", fundingTx: "a".repeat(64), finalTx: "c".repeat(64), finalOutput: 0 }];
    const text = scheduleCsv("devnet", "project", 5000, rows, base);
    const explorer = base + "/devnet/explore/transaction/";
    expect(text.trim().split(",").slice(-2)).toEqual([explorer + rows[0].fundingTx, explorer + rows[0].finalTx + "#0"]);
    expect(scheduleCsv("devnet", "project", 5000, rows, "https://elsewhere.example")).not.toContain("elsewhere.example");
  });

  it("keeps user text inert, contact labels private and wallet moves traceable", () => {
    const live = {
      ...terms,
      id: first,
      kind: "stream" as const,
      state: "releasing" as const,
      stoppable: true,
      end: 12_000,
      recovery: null,
      reserve: "2000000",
      refs: ["moved#1"],
      legacyIds: [legacy],
      claimed: "9",
      claimable: "11",
      vested: "20",
      recipient: { key: "current", address: null, named: true, label: "Private label" },
      next: null,
      stopNow: null,
    };
    const text = scheduleCsv("devnet", "  =3*4", 2_000, [
      {
        id: first,
        terms: live,
        live,
        status: "releasing",
        fundingTx: "a".repeat(64),
      },
    ]);
    expect(text).toContain("'=3*4");
    expect(text).not.toContain("Private label");
    expect(text).toContain(",20,9,11,");
    expect(text).toContain(",original,current,moved#1,");
    expect(schedulePath("devnet", "team", first)).toBe("/devnet/team/vesting/" + first);
  });
});
