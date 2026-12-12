import { it, expect } from "vitest";
import { registeredModules } from "./registration.js";
it("checks every page and skips credentials that were later deregistered", async () => {
  const row = (credential: string, block_number: number) => ({ credential, block_number, credential_type: "SCRIPTHASH" });
  const get = async (path: string) =>
    path.includes("deregistrations")
      ? [row("again", 15), row("ended", 20)]
      : path.endsWith("page=0")
        ? Array(100).fill(row("again", 16))
        : [row("shared", 1), row("ended", 8)];
  expect(await registeredModules({ get, devnet: true }, ["again", "ended", "shared", "new"], 0)).toEqual(new Set(["again", "shared"]));
});
it("only treats a confirmed missing public account as new", async () => {
  const h = "1a".repeat(28);
  const read = (status: number) =>
    registeredModules(
      {
        devnet: false,
        get: async () => {
          throw JSON.stringify({ status });
        },
      },
      [h],
      0,
    );
  await expect(read(404)).resolves.toEqual(new Set());
  await expect(read(503)).rejects.toThrow("verify");
});
