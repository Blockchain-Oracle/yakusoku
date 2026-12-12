import { describe, it, expect } from "vitest";
import {
  remainingSchedules,
  scheduleImport,
  scheduleProgress,
  scheduleTemplate,
  validScheduleBatch,
  type ScheduleBatch,
  type ScheduleDraft,
} from "./schedule-batch";

const people = [
  { address: "addr1", label: "A" },
  { address: "addr2", label: 'Kofi, "Jr"' },
];
const asset = { unit: "a".repeat(56) + "0102", ticker: "YRC", decimals: 2, name: "Test" };
const batch: ScheduleBatch = {
  id: "c".repeat(32),
  rows: [
    { address: "addr1", amount: "1" },
    { address: "addr2", amount: "2" },
  ],
  decimals: 2,
  terms: { unit: asset.unit, start: 1000, cliff: null, end: 2000, recovery: 4000, stoppable: false, reason: "Test", signers: ["lead"] },
};
const attempt: ScheduleDraft = { run: batch.id, index: 0, id: "first-review", unit: asset.unit, state: "sending", ...batch.rows[0] };

describe("Imported schedules", () => {
  it("uses approved addresses and exact amounts with quoted optional names", () => {
    const raw = scheduleTemplate(people).replace("addr1,,", "addr1,90071992547409.93,").replace("addr2,,", "addr2,0.01,");
    expect(scheduleImport(raw, people, asset).lines.map((r) => r.amount)).toEqual(["9007199254740993", "1"]);
    expect(scheduleImport("Address,Amount\naddr1,1.24", people, asset).lines[0].amount).toBe("124");
  });
  it("blocks the whole import on any bad row and returns a spreadsheet-safe retry", () => {
    const raw = "Address,Amount,Label\naddr1,2,A\naddr1,3,A\naddr2,0.001,\ninvalid,9,=SUM(1)";
    const preview = scheduleImport(raw, people, asset);
    expect(preview.lines).toEqual([]);
    expect(preview.errors.map((e) => e.row)).toEqual([3, 4, 5]);
    expect(preview.correction).toContain("address,amount,label\r\naddr1,2,A");
    expect(preview.correction).toContain("'=SUM(1)");
    expect(scheduleImport("label,amount\nA,2", people, asset).lines).toEqual([]);
    expect(scheduleImport("address,amount,label\naddr2,2,A", people, asset).lines).toEqual([]);
  });
  it("advances only on confirmation and reopens the pending item after reload", () => {
    expect(scheduleProgress(batch, [])?.index).toBe(0);
    for (const state of ["collecting", "ready", "sending", "unknown", "failed"]) {
      expect(scheduleProgress(batch, [{ ...attempt, state }])).toMatchObject({ index: 0, blocked: true, current: { id: "first-review" } });
    }
    const confirmed = { ...attempt, state: "confirmed" };
    expect(scheduleProgress(batch, [confirmed])).toMatchObject({ index: 1, blocked: false });
    expect(scheduleProgress(batch, [confirmed, { ...confirmed, index: 1, ...batch.rows[1] }])?.index).toBe(-1);
    expect(scheduleProgress(batch, [{ ...attempt, state: "discarded" }])).toMatchObject({ index: 0, blocked: false });
    expect(scheduleProgress(batch, [{ ...confirmed, run: "other" }])?.index).toBe(0);
    expect(scheduleProgress(batch, [{ ...confirmed, amount: "10" }])).toBeNull();
    expect(scheduleProgress(batch, [{ ...confirmed, index: 1, ...batch.rows[1] }])).toBeNull();
  });
  it("never carries funded or unresolved agreements into a correction file", () => {
    const first = { ...attempt, state: "confirmed" };
    expect(remainingSchedules(batch, [attempt])).toBeNull();
    expect(remainingSchedules(batch, [first])).toBe("Address,Amount\r\naddr2,0.02\r\n");
    expect(remainingSchedules(batch, [{ ...attempt, state: "discarded" }, first])).toBeNull();
  });
  it("rejects malformed or duplicate saved rows", () => {
    expect(validScheduleBatch(batch)).toBe(true);
    expect(validScheduleBatch({ ...batch, rows: [batch.rows[1], batch.rows[1]] })).toBe(false);
    expect(validScheduleBatch({ ...batch, terms: { ...batch.terms, end: 1 } })).toBe(false);
    expect(validScheduleBatch({ ...batch, rows: [{ address: "a", amount: "1e9" }] })).toBe(false);
  });
});
