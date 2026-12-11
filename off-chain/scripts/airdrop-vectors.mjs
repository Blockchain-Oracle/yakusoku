// Prints the Merkle Patricia Forestry roots and proofs the on-chain airdrop
// tests use (on-chain/validators/airdrop.ak): a list of Bob ₳50, Carol ₳30 and
// Ngozi ₳20, keyed and valued exactly as the scripts read them (an address's
// CIP-19 bytes with network nibble 0; a 16-byte big-endian amount). A batch
// claim deletes Bob, then Carol from the tree without Bob.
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

const list = await Trie.fromList([
  { key: bob, value: amount(50 * ada) },
  { key: carol, value: amount(30 * ada) },
  { key: ngozi, value: amount(20 * ada) },
]);
const out = { list_root: list.hash.toString("hex"), bob_in_list: (await list.prove(bob)).toAiken() };
await list.delete(bob);
out.without_bob_root = list.hash.toString("hex");
out.carol_without_bob = (await list.prove(carol)).toAiken();
await list.delete(carol);
out.without_bob_and_carol_root = list.hash.toString("hex");
for (const [k, v] of Object.entries(out)) console.log(`${k}:\n${v}\n`);
