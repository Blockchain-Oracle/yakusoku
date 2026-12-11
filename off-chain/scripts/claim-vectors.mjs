// Prints the Merkle Patricia Forestry roots and proofs the on-chain claim
// tests use (on-chain/validators/claims.ak), from the same key and value
// encoding as the scripts: an address's CIP-19 bytes (network nibble 0) and a
// 16-byte big-endian amount.
import { Trie } from "@aiken-lang/merkle-patricia-forestry";

const enterprise = (hash) => Buffer.from("60" + hash, "hex");
const amount = (n) => {
  const b = Buffer.alloc(16);
  b.writeBigUInt64BE(BigInt(n), 8);
  return b;
};

const bob = enterprise("b0000000000000000000000000000000000000000000000000000002");
const carol = enterprise("c0000000000000000000000000000000000000000000000000000003");
const ngozi = enterprise("9a000000000000000000000000000000000000000000000000000006");
const ada = 1_000_000;

const entitled = await Trie.fromList([
  { key: bob, value: amount(500 * ada) },
  { key: carol, value: amount(300 * ada) },
  { key: ngozi, value: amount(200 * ada) },
]);
const lowered = await Trie.fromList([
  { key: bob, value: amount(150 * ada) },
  { key: carol, value: amount(300 * ada) },
]);
const empty = new Trie();
const firstClaimProof = await empty.prove(bob, true);
await empty.insert(bob, amount(500 * ada));

const claimed = await Trie.fromList([
  { key: bob, value: amount(200 * ada) },
  { key: carol, value: amount(100 * ada) },
]);
const claimedProof = await claimed.prove(bob);
const after = await Trie.fromList([
  { key: bob, value: amount(500 * ada) },
  { key: carol, value: amount(100 * ada) },
]);

const out = {
  entitled_root: entitled.hash.toString("hex"),
  entitled_bob: (await entitled.prove(bob)).toAiken(),
  lowered_root: lowered.hash.toString("hex"),
  lowered_bob: (await lowered.prove(bob)).toAiken(),
  first_claim_proof: firstClaimProof.toAiken(),
  after_first_claim_root: empty.hash.toString("hex"),
  claimed_root: claimed.hash.toString("hex"),
  claimed_bob: claimedProof.toAiken(),
  after_second_claim_root: after.hash.toString("hex"),
};
for (const [k, v] of Object.entries(out)) console.log(`${k}:\n${v}\n`);
