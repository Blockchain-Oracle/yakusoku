// Cards: an allowance one person spends alone, within a cap per period. The
// team issues it (three transactions), funds it from the account in a payment,
// can freeze it on one signer, and revokes it with everything home.

import { buildCardPayment, buildCardRevoke, type CardRef, cardTopUp, loadCard, type LoadedCard, planCard } from "../account/cards.js";
import { buildControlChange } from "../account/control.js";
import { buildPayment, Refused } from "../account/pay.js";
import type { Loaded } from "../account/state.js";
import { ada, amount, date, finish, finishPlan, keyOf, load, lovelace, now, parse, parseDuration, readFile, type Session, signers, when, writeFile } from "./kit.js";

type Cards = Record<string, CardRef>;
const cardsOf = (name: string) => readFile<Cards>(name, "cards") ?? {};

async function card(s: Session, loaded: Loaded, name: string, label: string | undefined): Promise<LoadedCard> {
  const cards = cardsOf(name);
  const ref = label ? cards[label] : undefined;
  if (!ref) throw new Error(`No card "${label ?? ""}" on ${name}. Cards: ${Object.keys(cards).join(", ") || "none yet"}`);
  const c = await loadCard(s.provider, loaded, ref);
  if (!c) throw new Error(`The card "${label}" isn't on chain: still being issued, or revoked`);
  return c;
}

export async function cardCommand(s: Session, command: string, args: string[]): Promise<boolean> {
  const { pos, flags, sign } = parse(args);
  const [name, label] = pos;
  switch (command) {
    case "card-issue": {
      const holder = pos[2] ?? "";
      if (!label || !holder) throw new Error("card-issue <account> <label> <holder> --cap <ada> [--every 30d] [--max-fee 1] [--until <date>]");
      if (cardsOf(name!)[label]) throw new Error(`${name} already has a card "${label}"`);
      const loaded = await load(s, name!);
      const terms = {
        holder: keyOf(holder),
        interval: parseDuration(flags.every ?? "30d"),
        cap: lovelace(flags.cap ?? fail("A card needs --cap: the most it spends a period, in ada")),
        maxFee: Number(lovelace(flags["max-fee"] ?? "1")),
        until: flags.until ? when(flags.until, await now(s)) : null,
      };
      const { plan, card: issued } = await planCard(s.builder, loaded, terms, signers(s, sign), s.wallet, { ttlMs: s.ttlMs });
      writeFile(name!, "cards", { ...cardsOf(name!), [label]: issued.ref });
      if (await finishPlan(s, plan, `card ${label}`)) {
        console.log(`Issued "${label}": ${issued.address}`);
        if (loaded.scripts.allowed && !loaded.scripts.allowed.includes(issued.address))
          console.log(`To fund it, the account's payees must include it: propose-terms ${name} with {"addPayees": ["${issued.address}"]}, apply, swap.`);
      }
      return true;
    }
    case "cards": {
      const loaded = await load(s, name!);
      const frozen = new Set(loaded.control.record.frozen);
      for (const [l, ref] of Object.entries(cardsOf(name!))) {
        const c = await loadCard(s.provider, loaded, ref);
        const t = ref.terms;
        const state = !c ? "revoked or not landed" : frozen.has(c.scripts.wallet.hash) ? "FROZEN" : "active";
        const held = c ? c.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity : "0";
        console.log(`${l}  ${state}  holder ${t.holder.slice(0, 12)}…  holds ₳${ada(held)}  spent ₳${ada(c?.spent ?? 0n)} of ₳${ada(t.cap)} per ${t.interval / 86_400_000}d${t.until ? `  until ${date(t.until)}` : ""}`);
      }
      return true;
    }
    case "card-fund": {
      const loaded = await load(s, name!);
      const c = await card(s, loaded, name!, label);
      const [unit, q] = amount(pos[2] ?? fail("Fund it with how much ada?"));
      if (unit !== "lovelace") throw new Refused("a card holds ada", "A card spends ada only.");
      const topUp = cardTopUp(c, q);
      const plan = await buildPayment({ builder: s.builder, loaded, payouts: [topUp.payout], parts: topUp.parts, signers: signers(s, sign), payer: s.wallet, from: await now(s), ttlMs: s.ttlMs });
      await finish(s, plan.tx, `fund card ${label}`);
      return true;
    }
    case "card-pay": {
      const loaded = await load(s, name!);
      const c = await card(s, loaded, name!, label);
      const payouts = pos.slice(2).map((x) => {
        const [address, value] = x.split("=");
        const [unit, q] = amount(value ?? "");
        if (!address?.startsWith("addr") || unit !== "lovelace") throw new Error(`A card payee is <address>=<ada> (got "${x}")`);
        return { address, lovelace: q };
      });
      await finish(s, await buildCardPayment(s.builder, loaded, c, payouts, s.wallet, await now(s)), `card ${label} pays`);
      return true;
    }
    case "freeze":
    case "unfreeze": {
      const loaded = await load(s, name!);
      const c = await card(s, loaded, name!, label);
      await finish(s, await buildControlChange(s.builder, loaded, { kind: command, card: c.scripts.wallet.hash }, signers(s, sign), s.wallet), `${command} ${label}`);
      return true;
    }
    case "card-revoke": {
      const loaded = await load(s, name!);
      const c = await card(s, loaded, name!, label);
      await finish(s, await buildCardRevoke(s.builder, loaded, c, signers(s, sign)[0]!, s.wallet), `revoke ${label}`);
      return true;
    }
    default:
      return false;
  }
}

const fail = (m: string): never => {
  throw new Error(m);
};
