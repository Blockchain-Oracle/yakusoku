// How money, addresses and time read, on the server and in the browser alike.
// Amounts: unit first, tabular (DESIGN.md → Components → Amount). Dates: human, with the duration
// beside them (SHELL-09). Untrusted text: control and bidi characters stripped (SEC-04).

import { NETWORK, TUSDM, USDM, type Network } from "./networks";

export type Token = { unit: string; ticker: string; decimals: number; name: string };

const KNOWN: Record<string, Token> = {
  lovelace: { unit: "lovelace", ticker: "₳", decimals: 6, name: "ada" },
  [TUSDM]: { unit: TUSDM, ticker: "tUSDM", decimals: 6, name: "USDM (test)" },
  [USDM]: { unit: USDM, ticker: "USDM", decimals: 6, name: "USDM" },
};

/**
 * Tokens an account made itself (its governance token): their ticker and decimals, by unit. A unit is
 * one asset on chain for everyone, so the server and each browser keep one shared list; the account's
 * view names them (`nameTokens`) before anything renders an amount.
 */
const NAMED = new Map<string, Token>();
export function nameTokens(ts: Token[] | undefined) {
  for (const t of ts ?? []) NAMED.set(t.unit, t);
}

/** What we know of a unit without asking the chain: ada, USDM and tUSDM, tokens an account named; others by their name bytes. */
export function tokenOf(unit: string, extra?: Partial<Token>): Token {
  const k = KNOWN[unit];
  if (k) return k;
  const n = NAMED.get(unit);
  if (n) return { ...n, ...(extra?.ticker ? { ticker: clean(extra.ticker) } : {}), ...(extra?.decimals !== undefined ? { decimals: extra.decimals } : {}) };
  const name = hexToText(unit.slice(56));
  return { unit, ticker: clean(extra?.ticker ?? name ?? `${unit.slice(0, 6)}…`), decimals: extra?.decimals ?? 0, name: clean(extra?.name ?? name ?? "token") };
}

function hexToText(hex: string): string | null {
  if (!hex) return null;
  // CIP-68 user tokens carry a 4-byte label before the name.
  const h = /^000de140|^0014df10/.test(hex) ? hex.slice(8) : hex;
  let s = "";
  for (let i = 0; i < h.length; i += 2) s += String.fromCharCode(parseInt(h.slice(i, i + 2), 16));
  return /^[\x20-\x7e]+$/.test(s) ? s : null;
}

/** Strip control and bidirectional characters from text someone else wrote (SEC-04). */
/** "1 agreement", "3 agreements": a count with its noun in the right number. */
export function counted(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function clean(text: string, max = 120): string {
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g, "")
    .trim()
    .slice(0, max);
}

const toBig = (q: bigint | string | number) => (typeof q === "bigint" ? q : BigInt(q));

/** "1,200.5" for 1_200_500_000 lovelace. Trailing zeros dropped; up to `decimals` places. */
export function quantity(q: bigint | string | number, decimals: number, maxPlaces = decimals): string {
  const v = toBig(q);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  let frac = decimals ? (abs % base).toString().padStart(decimals, "0").slice(0, maxPlaces) : "";
  frac = frac.replace(/0+$/, "");
  return `${neg ? "−" : ""}${whole.toLocaleString("en")}${frac ? `.${frac}` : ""}`;
}

/** Unit and value apart, so the unit can sit in ink-3 before the value. */
export function money(unit: string, q: bigint | string | number, extra?: Partial<Token>): { unit: string; value: string; text: string } {
  const t = tokenOf(unit, extra);
  const value = quantity(q, t.decimals, unit === "lovelace" ? 6 : t.decimals);
  return { unit: t.ticker, value, text: unit === "lovelace" ? `₳\u00a0${value}` : `${t.ticker}\u00a0${value}` };
}

/**
 * For summaries (balances on cards, lists, meters): rounded to two places, so ₳ 344.144159 reads
 * ₳ 344.14. What gets signed, proved or exported stays exact (money).
 */
export function moneyShort(unit: string, q: bigint | string | number, extra?: Partial<Token>): { unit: string; value: string; text: string } {
  const t = tokenOf(unit, extra);
  if (t.decimals <= 2) return money(unit, q, extra);
  const step = 10n ** BigInt(t.decimals - 2);
  const v = toBig(q);
  const rounded = ((v < 0n ? v - step / 2n : v + step / 2n) / step) * step;
  const short = quantity(rounded, t.decimals, 2);
  const value = rounded===0n && v!==0n ? (v<0n?"−":"")+"<0.01" : short.includes(".") ? (/\.\d$/.test(short) ? short+"0":short) : short+".00";
  return { unit: t.ticker, value, text: unit === "lovelace" ? `₳\u00a0${value}` : `${t.ticker}\u00a0${value}` };
}

/**
 * Several payouts as one figure per token, for lists: eleven LEAF payouts read "LEAF 248,050.00",
 * not eleven amounts joined with "+". Rounded like moneyShort; receipts keep every payout exact.
 */
export function moneyTotal(xs: { unit: string; quantity?: bigint | string | number; amount?: bigint | string | number }[]): string {
  const sums = new Map<string, bigint>();
  for (const x of xs) sums.set(x.unit, (sums.get(x.unit) ?? 0n) + toBig(x.quantity ?? x.amount ?? 0));
  return [...sums].map(([u, q]) => moneyShort(u, q).text).join(" + ");
}

/** Whole units typed by a person ("1,200.5") into base units; null when it isn't a number of that precision. */
export function parseAmount(text: string, decimals: number): bigint | null {
  const s = text.replace(/[,\s_]/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [w, f = ""] = s.split(".");
  if (f.length > decimals) return null;
  return BigInt(w!) * 10n ** BigInt(decimals) + BigInt(f.padEnd(decimals, "0") || "0");
}

/** ≈ USD for an amount of ada (or a USD stablecoin), or null without a price. */
export function usd(unit: string, q: bigint | string | number, adaUsd: number | null): string | null {
  const t = tokenOf(unit);
  const n = Number(toBig(q)) / 10 ** t.decimals;

  if (unit !== "lovelace" || adaUsd === null) return null;
  return `≈\u00a0$${(n * adaUsd).toLocaleString("en", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export const shortHash = (h: string) => (h.length > 16 ? `${h.slice(0, 8)}…${h.slice(-6)}` : h);

/** Keep the exact step duration. A rounded month could change the promise. */
export function memberInterval(minutes: number) {
  if(!Number.isSafeInteger(minutes)||minutes<1) return "—";
  return minutes%1440===0 ? plural(minutes/1440,"day") : minutes%60===0 ? plural(minutes/60,"hour") : plural(minutes,"minute");
}

const DAY = 86_400_000;

/** "12 days", "3 hours", "4 minutes", "under a minute". */
export function duration(ms: number): string {
  const a = Math.abs(ms);
  if (a < 60_000) return "under a minute";
  if (a < 3_600_000) return plural(Math.round(a / 60_000), "minute");
  if (a < 2 * DAY) return plural(Math.round(a / 3_600_000), "hour");
  if (a < 60 * DAY) return plural(Math.round(a / DAY), "day");
  if (a < 730 * DAY) return plural(Math.round(a / (30 * DAY)), "month");
  return plural(Math.round(a / (365 * DAY)), "year");
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** "11 Dec 2026", or "11 Dec" this year. */
export function day(t: number | Date, opts: { year?: boolean } = {}): string {
  const d = typeof t === "number" ? new Date(t) : t;
  const year = opts.year ?? d.getUTCFullYear() !== new Date().getUTCFullYear();
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: year ? "numeric" : undefined, timeZone: "UTC" });
}

/** "11 Dec, 14:05 UTC" */
export function moment(t: number | Date): string {
  const d = typeof t === "number" ? new Date(t) : t;
  return `${day(d)}, ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;
}

/** Stream earnings change every second. A minute-only deadline can understate the payout. */
export function exactMoment(t: number): string {
  const date = new Date(t);
  return `${day(date)}, ${date.toISOString().slice(11, 19)} UTC`;
}

/** "14:05 UTC": the time alone, for a step on a day already named. */
export function clock(t: number | Date): string {
  const d = typeof t === "number" ? new Date(t) : t;
  return `${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;
}

/** "in 12 days (1 Jan)" or "12 days ago (1 Jan)". */
export function relative(t: number, now = Date.now()): string {
  const d = t - now;
  return d >= 0 ? `in ${duration(d)} (${day(t)})` : `${duration(d)} ago (${day(t)})`;
}

/** The network's ada ticker on screen: ₳ everywhere, the network word says test or not. */
export const adaUnit = (_n: Network) => "₳";

export const networkLabel = (n: Network) => NETWORK[n].label;

/** A spreadsheet cell that can't run as a formula (SEC-04): =, +, -, @, tab, CR lead with a quote. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  // A cell a spreadsheet would run as a formula is kept as text (SEC-04); a plain number, negative
  // included, stays a number.
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const csv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";

/** "ada", "ada and tUSDM", "ada, tUSDM and DJED". */
export function listWords(xs: string[], join: "and" | "or"): string {
  return xs.length <= 1 ? (xs[0] ?? "") : `${xs.slice(0, -1).join(", ")} ${join} ${xs[xs.length - 1]}`;
}

/** A token amount in its own ticker and decimals: server and client both call it. */
export const tokenAmount = (t: { unit: string; ticker: string; decimals: number }, q: string | bigint) => money(t.unit, q, { ticker: t.ticker, decimals: t.decimals }).text;

/** "Kojo's", and "Shea growers'" for a name that ends in s. */
export const possessive = (name: string) => (/s$/i.test(name.trim()) ? `${name}'` : `${name}'s`);
