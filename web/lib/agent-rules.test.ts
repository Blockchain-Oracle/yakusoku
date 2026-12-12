import { expect, it } from "vitest";
import { transferCheck } from "./agent-rules";
import { authRequest } from "./agent-oauth";
const card = { state: "active", until: 200, spendable: "150000000", payees: [{ address: "Kojo" }] };
it("refuses expired, unauthorised, unlimited and over-budget payments before signing", () => {
  expect(transferCheck(card, "Kojo", "50", 100).lovelace).toBe("50000000");
  expect(transferCheck(card, "Kojo", "500", 100).code).toBe("allowance");
  expect(transferCheck(card, "Kojo", "150.000001", 100).code).toBe("allowance");
  expect(transferCheck(card, "Kojo", "50", 200).code).toBe("inactive");
  expect(transferCheck(card, "Kofi", "2", 100).code).toBe("recipient");
  expect(transferCheck({ ...card, payees: null }, "Kojo", "2", 100).code).toBe("card_required");
  expect(transferCheck(card, "Kojo", "1e2", 100).code).toBe("amount");
});
it("binds consent to the registered loopback client, resource, PKCE and permission list", () => {
  const q = {
    agent: "a".repeat(36),
    client_id: "yakusoku-local",
    response_type: "code",
    redirect_uri: "http://127.0.0.1:51010/callback",
    scope: "read propose",
    code_challenge: "a".repeat(43),
    code_challenge_method: "S256",
    resource: "https://example.org/api/mcp",
    state: "b".repeat(32),
  };
  const read = (changes = {}) => authRequest({ ...q, ...changes }, "https://example.org");
  expect(read()).toEqual(q);
  for (const bad of [
    { code_challenge_method: "plain" },
    { resource: "other" },
    { redirect_uri: "https://example.org/callback" },
    { scope: "read admin" },
  ])
    expect(read(bad)).toBeNull();
});
