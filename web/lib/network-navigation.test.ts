import { expect, test } from "vitest";
import { landingNetwork, networkDestination } from "./network-navigation";

test("a saved preference only chooses an available landing network", () => {
  expect(landingNetwork("mainnet", ["preprod", "mainnet"])).toBe("mainnet");
  expect(landingNetwork("mainnet", ["preprod"])).toBe("preprod");
  expect(landingNetwork("garbage", ["preprod", "mainnet"])).toBe("preprod");
  expect(landingNetwork(undefined, [])).toBe("preprod");
});
test("public sections follow a visitor without a wallet", () => {
  expect(networkDestination("mainnet", "/")).toBe("/mainnet");
  expect(networkDestination("preprod", "/mainnet")).toBe("/preprod");
  for (const page of ["home", "map", "settings", "projects", "explore/wallet", "explore/rewards"]) {
    expect(networkDestination("mainnet", "/preprod/" + page)).toBe("/mainnet/" + page);
  }
  expect(networkDestination("preprod", "/mainnet/explore/governance", "daos")).toBe("/preprod/explore/governance?view=projects");
  expect(networkDestination("mainnet", "/preprod/explore/launch", "locks", true)).toBe("/mainnet/explore/launch?view=locks&connect=1");
});
test("switches never replay account, payment, invite, draft or receipt identifiers", () => {
  for (const [from, dest] of [
    ["sign/abc", "explore/proof"], ["join/member/private", "projects"], ["new?d=private", "new"],
    ["explore/proof?receipt=transaction", "explore/proof"], ["canopy/govern/42", "explore/governance?view=projects"],
    ["explore/wallet/pay", "explore/wallet"], ["try", "home"], ["yakusoku/pay/new", "projects"],
  ]) expect(networkDestination("preprod", "/mainnet/" + from)).toBe("/preprod/" + dest);
});
