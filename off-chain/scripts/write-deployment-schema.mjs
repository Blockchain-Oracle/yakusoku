// Writes deployments/deployment.schema.json from the Zod schema, and creates an empty
// deployments/<network>.json for any network that has none yet. Run after `npm run build`.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DeploymentSchema, emptyDeployment } from "../dist/deployments.js";

const dir = join(import.meta.dirname, "..", "..", "deployments");
mkdirSync(dir, { recursive: true });
const schema = z.toJSONSchema(DeploymentSchema, { io: "input" });
writeFileSync(join(dir, "deployment.schema.json"), JSON.stringify(schema, null, 2) + "\n");
for (const network of ["preprod", "mainnet"]) {
  const file = join(dir, `${network}.json`);
  if (!existsSync(file)) writeFileSync(file, JSON.stringify(emptyDeployment(network), null, 2) + "\n");
}
console.log("deployments/: schema written; preprod.json and mainnet.json present");
