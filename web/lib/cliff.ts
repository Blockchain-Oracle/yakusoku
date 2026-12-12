// The editor accepts two decimal places in a percentage. Keep all money
// arithmetic integral, including per-recipient rounding on CSV imports.
export function parseCliffShare(text: string): number | null {
  const parts = /^(\d{1,2})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!parts) return null;
  const bps = Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0"));
  return bps >= 1 && bps <= 9999 ? bps : null;
}

export type CliffTerms = { start: number; end: number; cliff: number | null; cliffBps?: number; stoppable: boolean };
export function validShare(t: CliffTerms) {
  const bps = t.cliffBps;
  return (
    bps === undefined ||
    (!t.stoppable &&
      t.cliff !== null &&
      t.start > 0 &&
      [t.start, t.cliff, t.end].every(Number.isSafeInteger) &&
      t.cliff - t.start >= 1000 &&
      t.end - t.cliff > 1000 &&
      Number.isInteger(bps) &&
      bps >= 1 &&
      bps <= 9999)
  );
}

export function firstUnlock(total: bigint, t: CliffTerms) {
  if (t.cliff === null || !(t.start < t.cliff && t.cliff < t.end) || !validShare(t)) return null;
  return t.cliffBps === undefined ? (total * BigInt(t.cliff - t.start)) / BigInt(t.end - t.start) : (total * BigInt(t.cliffBps)) / 10_000n;
}

export const cliffLabel = 0x594b5643;

// A plan date is descriptive only. The two actual outputs determine the
// unlock amount, beneficiary and dates. Never project an earlier start from
// the relative sizes of two outputs with an independently chosen share.
export function planStart(record: unknown, locked: bigint, rest: bigint, cliff: number, end: number) {
  if (
    !Array.isArray(record) ||
    record.length !== 3 ||
    record[0] !== "yakusoku-cliff-v1" ||
    typeof record[1] !== "string" ||
    !/^[1-9]\d{0,14}$/.test(record[1]) ||
    typeof record[2] !== "string" ||
    !/^[1-9]\d{0,3}$/.test(record[2])
  )
    return null;
  const start = Number(record[1]);
  const t = { start, cliff, end, stoppable: false, cliffBps: Number(record[2]) };
  return locked > 0n && rest > 0n && firstUnlock(locked + rest, t) === locked ? start : null;
}
