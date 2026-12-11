import { describe, expect, it } from "vitest";
import { ChainError, ChainHttp, scrub } from "./http.js";

const KEY = "fake_port_key_1234567890abcdef";

// A fake clock: sleep advances time instead of waiting.
function clock() {
  let t = 1_000_000;
  return {
    now: () => t,
    sleep: async (ms: number) => {
      t += ms;
    },
    get t() {
      return t;
    },
  };
}

function respond(status: number, body = "") {
  return new Response(body, { status });
}

describe("scrub", () => {
  it("removes the key wherever it appears", () => {
    expect(scrub(`getaddrinfo ENOTFOUND ${KEY}.cardano-preprod.blockfrost-m1.demeter.run`, [KEY])).toBe(
      "getaddrinfo ENOTFOUND •••.cardano-preprod.blockfrost-m1.demeter.run",
    );
  });
});

describe("ChainHttp", () => {
  it("spaces calls to the sustained rate once the burst is spent", async () => {
    const c = clock();
    const stamps: number[] = [];
    const http = new ChainHttp({
      baseUrl: "https://x/api/v0",
      ratePerSecond: 1,
      burst: 2,
      now: c.now,
      sleep: c.sleep,
      fetchImpl: async () => {
        stamps.push(c.t);
        return respond(200, "{}");
      },
    });
    for (let i = 0; i < 4; i++) await http.get("/blocks/latest");
    const start = stamps[0];
    expect(stamps.map((s) => s - start)).toEqual([0, 0, 1000, 2000]);
  });

  it("backs off on 429 and pauses before trying again", async () => {
    const c = clock();
    const stamps: number[] = [];
    let n = 0;
    const http = new ChainHttp({
      baseUrl: "https://x/api/v0",
      burst: 10,
      now: c.now,
      sleep: c.sleep,
      random: () => 1,
      fetchImpl: async () => {
        stamps.push(c.t);
        return ++n < 3 ? respond(429) : respond(200, '{"height":7}');
      },
    });
    await expect(http.get<{ height: number }>("/blocks/latest")).resolves.toEqual({ height: 7 });
    // 1 s after the first refusal, 2 s after the second
    expect(stamps[1] - stamps[0]).toBe(1000);
    expect(stamps[2] - stamps[1]).toBe(2000);
    expect(http.refusals).toBe(2);
  });

  it("never retries a 400 and never leaks the key in the error", async () => {
    const c = clock();
    const http = new ChainHttp({
      baseUrl: `https://${KEY}.cardano-preprod.blockfrost-m1.demeter.run/api/v0`,
      secrets: [KEY],
      now: c.now,
      sleep: c.sleep,
      fetchImpl: async () => respond(400, `bad request for ${KEY}`),
    });
    const err = (await http.get("/blocks/nope").catch((e: unknown) => e)) as ChainError;
    expect(err).toBeInstanceOf(ChainError);
    expect(err.status).toBe(400);
    expect(err.message).not.toContain(KEY);
  });

  it("scrubs network errors, which can name the host", async () => {
    const c = clock();
    const http = new ChainHttp({
      baseUrl: `https://${KEY}.cardano-preprod.blockfrost-m1.demeter.run/api/v0`,
      secrets: [KEY],
      maxRetries: 1,
      now: c.now,
      sleep: c.sleep,
      fetchImpl: async () => {
        throw new Error(`getaddrinfo ENOTFOUND ${KEY}.cardano-preprod.blockfrost-m1.demeter.run`);
      },
    });
    const err = (await http.get("/blocks/latest").catch((e: unknown) => e)) as Error;
    expect(err.message).not.toContain(KEY);
    expect(err.message).toContain("•••");
  });

  it("does not retry a submit that timed out at the gateway (it may have gone through)", async () => {
    const c = clock();
    let calls = 0;
    const http = new ChainHttp({
      baseUrl: "https://x/api/v0",
      now: c.now,
      sleep: c.sleep,
      fetchImpl: async () => {
        calls++;
        return respond(504);
      },
    });
    await expect(http.submitCbor("/tx/submit", "84a0")).rejects.toMatchObject({ status: 504 });
    expect(calls).toBe(1);
  });
});
