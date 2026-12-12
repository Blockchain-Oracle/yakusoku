import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { zipSync, strToU8 } from "fflate";
import { isNetwork } from "@/lib/networks";
import { projectContext } from "@/lib/server/project";
import { repoRoot } from "@/lib/server/config";
import { loadProject } from "@/lib/server/accounts";

export const dynamic = "force-dynamic";

const json = (value: unknown) => strToU8(JSON.stringify(value, (_, v) => (typeof v === "bigint" ? String(v) : v), 2) + "\n");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

// Serve only the compiled client and its pinned dependency graph. No project
// directories, configuration, app storage, account labels or wallet files.
async function addCli(files: Record<string, Uint8Array>) {
  const root = path.join(repoRoot(), "off-chain");
  const pkg = JSON.parse(await readFile(path.join(/*turbopackIgnore: true*/ root, "package.json"), "utf8"));
  files["package.json"] = json({ ...pkg, private: true, scripts: { start: "node dist/cli.js", verify: "node verify.mjs" } });
  files["package-lock.json"] = await readFile(path.join(/*turbopackIgnore: true*/ root, "package-lock.json"));
  async function collect(dir: string) {
    for (const file of await readdir(path.join(/*turbopackIgnore: true*/ root, dir), { withFileTypes: true })) {
      const relative = dir + "/" + file.name;
      if (file.isDirectory()) await collect(relative);
      else if (file.isFile() && file.name.endsWith(".js") && !file.name.endsWith(".test.js"))
        files[relative] = await readFile(path.join(/*turbopackIgnore: true*/ root, relative));
    }
  }
  await collect("dist");
  if (!files["dist/cli.js"] || !files["dist/blueprint.generated.js"]) throw Error("Missing CLI");
}

export async function GET(_req: Request, { params }: { params: Promise<{ network: string; project: string }> }) {
  const { network, project } = await params;
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  const missing = () => new Response(null, { status: 404, headers });
  if (!isNetwork(network)) return missing();
  const ctx = await projectContext(network, project);
  if (ctx.kind !== "open" || !ctx.viewer || !(ctx.role === "signer" || ctx.role === "overseer")) return missing();
  try {
    const { loaded, view } = await loadProject(ctx.row, { fresh: true });
    if (![...view.members, ...view.overseers].some((x) => x.key === ctx.viewer?.keyHash)) return missing();
    const files: Record<string, Uint8Array> = {};
    await addCli(files);
    const scripts = Object.entries(loaded.scripts.scripts).flatMap(([name, s]) => {
      if (!s) return [];
      const file = "scripts/" + name + ".cbor";
      files[file] = Buffer.from(s.code, "hex");
      return [{ name, hash: s.hash, version: s.version, file }];
    });
    const records = ["control", "terms", "signers", "wallet"] as const;
    const outputs = records.flatMap((name) => {
      const u = loaded[name]?.utxo;
      if (!u) return [];
      if (!u.output.plutusData) throw Error("Incomplete datum");
      const file = "datums/" + name + ".cbor";
      files[file] = Buffer.from(u.output.plutusData, "hex");
      return [
        { name, file, txHash: u.input.txHash, index: u.input.outputIndex, address: u.output.address, assets: u.output.amount },
      ];
    });
    files["accounts/treasury.json"] = json({ seeds: view.ref.seeds, settings: view.ref.settings });
    files["snapshot.json"] = json({
      network,
      project,
      capturedAt: new Date().toISOString(),
      scripts,
      outputs,
      addresses: loaded.scripts.addresses,
    });
    files["verify.mjs"] = strToU8(`import {readFileSync} from "node:fs";
import {createHash} from "node:crypto";
import assert from "node:assert/strict";
const read=file=>JSON.parse(readFileSync(file,"utf8"));
for(const [file,hash] of Object.entries(read("checksums.json"))){
 assert.equal(createHash("sha256").update(readFileSync(file)).digest("hex"),hash,file);
}
const {deriveAccount}=await import("./dist/account/scripts.js");
const {seeds,settings}=read("accounts/treasury.json");
const account=deriveAccount(seeds,settings);
const snapshot=read("snapshot.json");
assert.deepEqual(account.addresses,snapshot.addresses);
for(const {file,hash,name} of snapshot.scripts){
 assert.equal(account.scripts[name].hash,hash,name);
 assert.equal(readFileSync(file).toString("hex"),account.scripts[name].code,name);
}
console.log(snapshot.network,snapshot.project,snapshot.scripts.length,"scripts, addresses and checksums match");
`);
    files["README.md"] = strToU8(
      [
        "# Yakusoku account kit · " + network,
        "This snapshot includes public wallet addresses and on-chain records. Keep it with your project records. You need Node.js 22 or later and npm.",
        "## Check the export",
        "In a clean folder, extract the ZIP and run the following commands from the folder containing this file.",
        "    npm ci --omit=dev\n    node verify.mjs\n    node dist/cli.js help",
        "Installation requires the npm registry or cached dependencies. Verification runs offline. It recomputes the account addresses and script hashes. Checksums detect changes to the supplied files. Compare the addresses against an independent chain explorer before use.",
        "## Read the live account",
        "The CLI reads accounts/treasury.json and finds the current records on chain. Use a clean working directory with no inherited wallet settings. Select " +
          network +
          " and supply your own provider and signing environment locally. Never give wallet recovery words to a website or another person.",
        network === "devnet"
          ? "The devnet CLI uses your local INDEXER_URL and local development wallet."
          : "Set CARDANO_NETWORK=" +
            network +
            " and DEMETER_API_KEY for that network. The signing CLI also expects MNEMONIC for the operator’s own CLI wallet. The offline checker needs neither.",
        "    node dist/cli.js show treasury",
        "Check the network, signers, current balances and rule changes before proceeding. The CLI help describes payments, approval files and submission. Anyone with the kit still needs all required wallet signatures. A hosted practice signer cannot be recreated from this kit.",
        "## What is here",
        "snapshot.json lists script hashes, addresses and the source transaction and output index of each record. The CBOR files contain the scripts and inline datums as they were when exported. Get a fresh kit after rule changes. Private documents, off-chain invitations, wallet keys and pending approval files are excluded.",
      ].join("\n\n"),
    );
    files["checksums.json"] = json(Object.fromEntries(Object.entries(files).map(([file, b]) => [file, sha(b)])));
    return new Response(new Uint8Array(zipSync(files, { level: 5 })), {
      headers: {
        ...headers,
        "Content-Type": "application/zip",
        "Content-Disposition":
          'attachment; filename="yakusoku-' + network + "-" + view.ref.seeds.control.txHash.slice(0, 10) + '.zip"',
      },
    });
  } catch {
    return new Response("Could not collect the complete account. Refresh Proof and try again.", { status: 503, headers });
  }
}
