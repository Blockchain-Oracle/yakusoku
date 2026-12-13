// Operator CLI, deliberately outside the HTTP app. Pipe one confirmed public manifest from
// preprod-community.mjs index. Never pass a wallet file or open this as a web endpoint.
import postgres from "postgres";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deriveAccount } from "yakusoku-off-chain";
import { paymentKeyOf, resolveTxHash } from "yakusoku-off-chain/server";

const row = JSON.parse(readFileSync(0, "utf8"));
const { network, slug, name, origin, ref, people, setup, leadKey, logo, template, color } = row;
assert(network === "preprod" && ["canopy-commons", "lumen-works", "canopy-plot"].includes(slug));
assert(ref.settings.networkId === 0 && setup.slug === slug && setup.purpose.startsWith("Preprod demonstration"));
assert(logo.startsWith("data:image/png;base64,iVBOR") && logo.length < 50000);
const keys = Object.keys(setup.addresses);
assert(keys.includes(leadKey) && keys.every((k) => paymentKeyOf(setup.addresses[k]) === k));
const scripts = deriveAccount(ref.seeds, ref.settings);
assert(scripts.addresses.wallet.startsWith("addr_test1"));
const sql = postgres(process.env.DATABASE_URL, { max: 1, prepare: false });
try {
  await sql.begin(async (db) => {
    await db`select pg_advisory_xact_lock(hashtext(${network + "/" + slug}))`;
    const [prior] = await db`select lead_key, setup, ref from projects where network=${network} and slug=${slug} for update`;
    if (prior) {
      assert.equal(prior.lead_key, leadKey);
      assert.deepEqual(prior.ref.seeds, ref.seeds);
      const before = prior.setup.govern ?? {};
      if (before.token?.unit) assert.equal(before.token.unit, setup.govern.token?.unit);
      const proposals = { ...before.proposals };
      for (const [id, note] of Object.entries(setup.govern.proposals ?? {})) {
        const priorNote = proposals[id];
        if (!priorNote) {
          proposals[id] = note;
          continue;
        }
        assert.equal(priorNote.by, note.by);
        const votes = new Map((priorNote.votes ?? []).map((x) => [x.ref, x]));
        for (const v of note.votes ?? []) if (!votes.has(v.ref)) votes.set(v.ref, v);
        proposals[id] = { ...note, ...priorNote, times: { ...note.times, ...priorNote.times }, votes: [...votes.values()] };
      }
      const merged = { ...prior.setup, govern: { ...before, ...setup.govern, proposals } };
      if (before.token) merged.govern.token = { ...before.token, ...setup.govern.token };
      await db`update projects set ref=${db.json(ref)},setup=${db.json(merged)},template=${template} where network=${network} and slug=${slug}`;
    } else {
      const brand = { name, description: setup.purpose, links: {} };
      await db`insert into projects (network,slug,name,ref,people,setup,keys,template,state,color,logo,brand,lead_key,opened_at)
   values (${network},${slug},${name},${db.json(ref)},${db.json(people)},${db.json(setup)},${db.json(keys)},${template},'open',${color},${logo},${db.json(brand)},${leadKey},${new Date(origin.at)})`;
    }
    for (const key of keys)
      await db`insert into voters (network,key_hash,address) values (${network},${key},${setup.addresses[key]}) on conflict do nothing`;
    for (const item of row.entries) {
      assert(["membership", "campaign", "payment", "pool"].includes(item.kind) && item.id === "preprod-" + item.hash.slice(0, 24));
      assert.equal(resolveTxHash(item.tx), item.hash);
      const at = new Date(item.at),
        signers = db.json([leadKey]);
      const [{ n }] = await db`select coalesce(max(number),0)+1 as n from payments where network=${network} and project=${slug}`;
      await db`insert into payments (id,network,project,number,state,payouts,reason,drafter_key,drafter_address,signers,signed,tx,tx_hash,spends,fee,valid_from,valid_until,created_at,confirmed_at,kind,detail)
    values(${item.id},${network},${slug},${n},'confirmed',${db.json(item.payouts ?? [])},${item.reason},${leadKey},${setup.addresses[leadKey]},${signers},${signers},${item.tx},${item.hash},${JSON.stringify(item.spends ?? {})},${item.fee},${item.from ?? item.at},${item.until ?? item.at},${at},${at},${item.kind},${db.json(item.detail)}) on conflict (id) do update set spends=excluded.spends where payments.network=excluded.network and payments.project=excluded.project and payments.tx_hash=excluded.tx_hash`;
    }
    for (const op of row.actions) {
      assert(["member", "campaign-claim"].includes(op.kind) && /^[a-f0-9]{64}$/.test(op.hash));
      assert(Object.values(setup.addresses).includes(op.effect.address));
      const at = new Date(op.at);
      await db`insert into operations(network,hash,project,kind,state,effect,submitted_at,confirmed_at,applied_at,created_at)
     values(${network},${op.hash},${slug},${op.kind},'confirmed',${db.json(op.effect)},${at},${at},${at},${at}) on conflict do nothing`;
    }
  });
  console.log(
    "Indexed",
    network,
    slug,
    template,
    setup.govern.token?.terms.ticker ?? "opening",
    Object.keys(setup.govern.proposals ?? {}).length,
    "proposals",
  );
} catch (e) {
  console.error("Could not index", slug, e.code ?? e.name);
  process.exitCode = 1;
} finally {
  await sql.end();
}
