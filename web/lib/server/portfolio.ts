import "server-only";

import { and, desc, eq, sql } from "drizzle-orm";
import { decodeAddress } from "../address";
import { getDb } from "../db";
import { cards, operations, payments } from "../db/schema";
import { day, moment, money, moneyShort } from "../format";
import { NETWORK, type Network } from "../networks";
import { membershipView, mySeasons } from "./memberships";
import { campaignView } from "./campaigns";
import { governOf, governView } from "./govern";
import { listPayments } from "./payments";
import { allProjects, loadProject } from "./accounts";
import { needsYou } from "./home";
import { schedulesOf } from "./vesting";

export type Entry = {
  title: string;
  line: string;
  value: string;
  href: string;
  at?: number;
  refreshAt?: number;
  art?: string;
  claim?: { account: string; slug: string; id: string };
};

/** A moved schedule may still pay a key that has disappeared from the project's people list.
 * Scan all open accounts until the follower has a historical index of beneficiaries. */
export async function portfolio(network: Network, key: string, signedIn: boolean, address: string, scope: "wallet" | "rewards" = "wallet") {
  const { db } = await getDb();
  const [projects, held, actions, settled, releases] = await Promise.all([
    allProjects(network),
    db
      .select({ id: cards.id, label: cards.label, slug: cards.project, state: cards.state })
      .from(cards)
      .where(and(eq(cards.network, network), eq(cards.holderKey, key), eq(cards.state, "issued"))),
    signedIn && scope === "wallet" ? needsYou(network, key) : Promise.resolve([]),
    db
      .select({
        id: payments.id,
        slug: payments.project,
        payouts: payments.payouts,
        detail: payments.detail,
        at: payments.confirmedAt,
        kind: payments.kind,
        number: payments.number,
      })
      .from(payments)
      .where(and(eq(payments.network, network), eq(payments.state, "confirmed")))
      .orderBy(desc(payments.confirmedAt)),
    db.select({ hash: operations.hash, slug: operations.project, effect: operations.effect, at: operations.confirmedAt })
      .from(operations)
      .where(and(eq(operations.network, network), eq(operations.kind, "schedule"), eq(operations.state, "confirmed"),
        sql`${operations.effect}->>'recipient' = ${key}`)),
  ]);
  const active = projects.filter((p) => p.state === "open");
  const names = new Map(active.map((p) => [p.slug, p.name]));
  const issued = new Map(projects.flatMap(p => {
    const t = governOf(p).token;
    return t?.unit ? [[t.unit, {ticker:t.terms.ticker, decimals:t.terms.decimals}] as const] : [];
  }));
  const ready: Entry[] = [],
    upcoming: Entry[] = [],
    receipts: Entry[] = [],
    missing: string[] = [];
  const stakes: Entry[] = [],
    votes: Entry[] = [],
    positions: Entry[] = [];
  const checking = new Map<string, { account: string; slug: string }>();
  const totals = new Map<string, bigint>();
  // Bound concurrent provider work. A failed project must not produce a zero balance.
  const workP = scope === "wallet" && signedIn ? import("./work-inbox").then((m) => m.myWork(network, key)) : Promise.resolve([]);
  // Projects and memberships read side by side; each project's reads run four at a time.
  const projectWork = (async () => {
  for (let i = 0; i < active.length; i += 4) {
    await Promise.all(
      active.slice(i, i + 4).map(async (row) => {
        // Governance, campaigns and schedules are separate reads: run them side by side.
        await Promise.all([(async () => {
        if (scope === "wallet" && signedIn && governOf(row).dao) {
          try {
            const [{ loaded, view }, items] = await Promise.all([loadProject(row), listPayments(network, row.slug)]);
            const gov = await governView(network, row, loaded, view, items);
            const href = "/" + network + "/" + row.slug + "/govern";
            const token = gov.token;
            if (token?.unit) {
              const label = (q: bigint) => money(token.unit!, q, { decimals: token.decimals, ticker: token.ticker }).text;
              const mine = gov.stakes.filter((s) => s.owner === key);
              const power = gov.stakes.filter((s) => (s.delegate ?? s.owner) === key);
              if (mine.length)
                stakes.push({
                  href,
                  title: "Voting stake",
                  line: row.name,
                  value: label(mine.reduce((n, s) => n + BigInt(s.amount), 0n)),
                  art: "vote",
                });
              for (const p of gov.proposals) {
                if (p.phase !== "voting" || p.bounds.votingEnd <= gov.now) continue;
                // The builder uses one qualifying position per vote.
                const available = power.filter(
                  (s) => !s.locks.some((l) => l.proposal === p.id) && BigInt(s.amount) >= BigInt(p.thresholds.vote),
                );
                if (!available.length) continue;
                const stake = BigInt(available[0].amount);
                votes.push({
                  title: p.title,
                  line: row.name + " · Vote by " + moment(p.bounds.votingEnd),
                  href: href + "/" + p.id,
                  at: p.bounds.votingEnd,
                  refreshAt: p.bounds.votingEnd,
                  value: label(stake),
                });
              }
            }
          } catch {
            missing.push(row.name);
          }
        }
        })(), (async () => {
        if (settled.some((p) => p.slug === row.slug && p.kind === "campaign")) {
          try {
            const { campaigns } = await campaignView(network, row.slug, address, signedIn);
            const href = "/" + network + "/" + row.slug + "/campaigns" + (signedIn ? "" : "?address=" + encodeURIComponent(address));
            for (const c of campaigns) {
              if (c.checking) checking.set(c.checking, { account: row.name, slug: row.slug });
              else if (!c.due && !missing.includes(row.name)) missing.push(row.name);
              const due = BigInt(c.due ?? "0");
              if (c.eligible && !c.checking) {
                totals.set(c.unit, (totals.get(c.unit) ?? 0n) + due);
                ready.push({
                  title: c.title,
                  line: row.name + " · Claim by " + moment(c.ends),
                  refreshAt: c.ends,
                  value: money(c.unit, due,issued.get(c.unit)).text,
                  href,
                  art: "gift",
                  claim: signedIn ? { account: row.name, slug: row.slug, id: c.id } : undefined,
                });
              } else if (c.state === "Under review" && due > 0n) {
                upcoming.push({
                  title: c.title,
                  line: row.name + " · Opens " + moment(c.opens),
                  at: c.opens,
                  refreshAt: c.opens,
                  value: money(c.unit, due,issued.get(c.unit)).text,
                  href,
                  art: "gift",
                });
              }
              for (const r of c.receipts)
                receipts.push({
                  title: c.title,
                  at: r.at,
                  line: row.name + " · " + r.hash.slice(0, 8) + "…#" + r.index,
                  value: money(c.unit, r.paid,issued.get(c.unit)).text,
                  art: "gift",
                  href: href + "#receipt-" + r.hash + "-" + r.index,
                });
            }
          } catch {
            missing.push(row.name);
          }
        }
        })(), (async () => {
        try {
          const { found, skipped } = await schedulesOf(row);
          if (skipped) missing.push(row.name);
          for (const { view: v } of found) {
            if (v.recipient.key !== key) continue;
            const href = "/" + network + "/" + row.slug + "/vesting/" + v.id;
            const lock=v.cliff===v.end;
            const title = v.kind === "stream" ? "Continuous payment" : lock?"Timed lock":"Vesting";
            const show=(q:bigint)=>moneyShort(v.unit,q,issued.get(v.unit)).text;
            const minimumHeld = v.kind === "vesting" && v.unit === "lovelace" && BigInt(v.vested) > BigInt(v.claimed) + BigInt(v.claimable);
            const next=lock || minimumHeld ? v.end : Math.min(v.next??v.end,v.end);
            const available = BigInt(v.claimable);
            if (available > 0n) {
              totals.set(v.unit, (totals.get(v.unit) ?? 0n) + available);
              ready.push({ title, line: row.name, value: show(available), href, art: "payroll" });
            }
            const locked = BigInt(v.total) - BigInt(v.claimed) - available;
            const heldLabel = show(locked) + (minimumHeld ? " until final unlock" : " locked");
            if (locked > 0n) positions.push({ title, line: row.name, href, value: heldLabel, art: "payroll" });
            if (locked > 0n)
              upcoming.push({
                title,
                line: row.name + " · " + (lock || minimumHeld ? "Unlocks " : v.next?"Next release ":"Ends ")+moment(next),
                at: next,
                refreshAt:next,
                value: heldLabel,
                href,
              });
          }
        } catch {
          missing.push(row.name);
        }
        })()]);
      }),
    );
  }
  })();
  const memberships: Entry[] = [];
  // Personal vouchers are distinct from paid receipts. Only count a payout once
  // the current vault can actually cover the selected vouchers in one action.
  const memberWork = (async () => {
  if (signedIn && settled.some((p) => p.kind === "membership")) {
    const seasons = await mySeasons(network, address).catch(() => {
      missing.push("Memberships");
      return [];
    });
    await Promise.all(seasons.map(async ({ slug, id, name }) => {
      if (!names.has(slug)) return;
      try {
        const pass = await membershipView(network, slug, id, address);
        const base = { href: "/" + network + "/" + slug + "/membership?season=" + id, art: "medal" };
        const org = names.get(slug)!;
        for (const c of pass.certificates) {
          const step = c.step + " of " + pass.terms.amounts.length + " rewards collected";
          const next = c.mature ? "Request deposit" : c.ready ? "Collect reward" : "Next reward " + moment(c.due);
          memberships.push({
            ...base,
            title: name,
            line: org + " · " + step,
            value: c.mature ? "Mature" : c.ready ? "Reward ready" : "Active",
          });
          const entry = {
            ...base,
            title: name,
            line: org + " · " + next,
            value: money("lovelace", c.amount).text,
            at: c.due,
            refreshAt: c.due,
          };
          if (!c.ready) upcoming.push(entry);
          else memberships.push(entry);
        }
        const vouchers = pass.coupons.reduce((sum, v) => sum + BigInt(v.amount), 0n);
        if (vouchers > 0n) {
          const covered = pass.vaults.some((v) => BigInt(v.available) >= vouchers);
          const entry = {
            ...base,
            title: name,
            line: org + (covered ? " · Redeem rewards" : " · Awaiting reward funds"),
            value: money("lovelace", vouchers).text,
          };
          memberships.push(entry);
          if (covered) {
            ready.push(entry);
            totals.set("lovelace", (totals.get("lovelace") ?? 0n) + vouchers);
          }
        }
        for (const r of pass.receipts)
          if (r.kind === "redeem") {
            receipts.push({
              ...base,
              title: name,
              line: org + " · Vault payout · " + day(r.at, { year: true }),
              value: money("lovelace", r.amount).text,
              href: base.href + "#receipt-" + r.hash,
              at: r.at,
            });
          }
      } catch {
        missing.push(name);
      }
    }));
  }
  })();
  await Promise.all([projectWork, memberWork]);
  for (const r of releases) {
    const e = r.effect as import("./vesting").ScheduleEffect;
    if (e?.area !== "schedule" || e.recipient !== key) continue;
    receipts.push({
      art: "payroll",
      title: "Schedule release",
      line: (names.get(r.slug) ?? r.slug) + (r.at ? " · " + moment(r.at.getTime()) : ""),
      value: money(e.unit, e.released, issued.get(e.unit)).text,
      at: r.at?.getTime(),
      href: e.schedule ? `/${network}/${r.slug}/vesting/${e.schedule}#release-${r.hash}` : "/" + network + "/explore/proof?receipt=" + r.hash,
    });
  }
  for (const p of settled) {
    if(p.kind==="stop"){
      const d=p.detail as {recipientAddress:string;toRecipient:string;schedule:string;unit:string};
      if(d?.recipientAddress && decodeAddress(d.recipientAddress)?.paymentHash===key && BigInt(d.toRecipient)>0n)
        receipts.push({title:"Continuous pay stopped",art:"payroll",line:names.get(p.slug)??p.slug,
          at:p.at?.getTime(),value:money(d.unit,d.toRecipient,issued.get(d.unit)).text,
          href:`/${network}/${p.slug}/vesting/${d.schedule}`});
      continue;
    }
    if (!["payment", "execute"].includes(p.kind)) continue;
    const mine = (p.payouts as { address: string; unit: string; amount: string }[]).filter(
      (o) => decodeAddress(o.address)?.paymentHash === key,
    );
    if (mine.length)
      receipts.push({
        title: names.get(p.slug) ?? p.slug,
        at: p.at?.getTime(),
        art:"proof",
        line: "Payment #" + p.number + (p.at ? " · " + day(p.at, { year: true }) : ""),
        value: mine.map((o) => money(o.unit, o.amount, issued.get(o.unit)).text).join(" + "),
        href: "/" + network + "/sign/" + p.id,
      });
  }
  return {
    work: await workP,
    // Reads finish in any order: sort so the page reads the same on every load.
    memberships: memberships.sort(byPlace),
    stakes: stakes.sort(byPlace),
    positions: positions.sort(byPlace),
    votes: votes.sort((a, b) => a.at! - b.at!),
    ready: ready.sort(byPlace),
    upcoming: upcoming.sort((a, b) => a.at! - b.at!),
    checking: Array.from(checking, ([hash, item]) => ({ hash, ...item })),
    receipts: receipts.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)),
    missing: [...new Set(missing)],
    amounts: Array.from(totals, ([unit, q]) => {
      const a = money(unit, q,issued.get(unit));
      return { value: a.value, ticker: unit === "lovelace" ? NETWORK[network].ada : a.unit };
    }),
    cards: held.map((c) => ({
      title: c.label,
      line: names.get(c.slug) ?? c.slug,
      value: "View allowance",
      href: "/" + network + "/" + c.slug + "/cards/" + c.id,
    })),
    approvals: actions
      .filter((a) => a.validUntil > Date.now())
      .map((a) => ({
        title: a.reason || "Item #" + a.number,
        line: a.projectName,
        value: a.step?.button ?? "Review",
        href: a.step?.href ?? "/" + network + "/sign/" + a.id,
      })),
  };
}

const byPlace = (a: { line?: string; title: string }, b: { line?: string; title: string }) =>
  (a.line ?? "").localeCompare(b.line ?? "") || a.title.localeCompare(b.title);
