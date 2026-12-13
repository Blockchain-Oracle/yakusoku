import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { DaoDirectory } from "@/components/app/discover/dao-directory";
import { Motions } from "@/components/app/discover/forum";
import { governanceView, mainnetDaos, searchDaos } from "./mainnet-daos";
import { NETWORKS } from "./networks";

vi.mock("@/components/app/shell", () => ({ ProjectMark: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

describe("Independent Cardano DAOs", () => {
  it("keeps the directory on Mainnet and preserves Cardano and Projects across networks", () => {
    for (const network of NETWORKS) {
      expect(governanceView(network, "daos")).toBe(network === "mainnet" ? "daos" : "cardano");
      expect(governanceView(network, "projects")).toBe("projects");
      for (const view of ["cardano", "", "unknown"]) expect(governanceView(network, view)).toBe("cardano");
      const html = renderToStaticMarkup(createElement(Motions, { network, motions: [], missing: [] }));
      expect(html.includes("/mainnet/explore/governance?view=daos")).toBe(network === "mainnet");
    }
  });

  it("keeps unique Cardano units with matching local token artwork and official sources", () => {
    for (const key of ["unit", "slug", "governance"] as const) {
      expect(new Set(mainnetDaos.map((dao) => dao[key])).size).toBe(mainnetDaos.length);
    }
    for (const dao of mainnetDaos) {
      expect(dao.unit).toMatch(/^[a-f0-9]{56}([a-f0-9]{2}){1,32}$/);
      const asset = Buffer.from(dao.unit.slice(56), "hex").toString();
      expect(asset).toBe(dao.ticker === "WRT" ? "WingRiders" : dao.ticker);
      const logo = readFileSync("public/art/dao/" + dao.ticker.toLowerCase() + ".png");
      expect(logo.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      for (const href of [dao.governance, dao.forum, dao.source, dao.tokenSource, dao.proposal?.url]) {
        if (href) {
          expect(new URL(href).protocol).toBe("https:");
          expect(href).not.toMatch(/testnet|preprod|preview|localhost/i);
        }
      }
    }
  });

  it("filters on names, proposal terms, tokens and full or dotted asset IDs", () => {
    expect(searchDaos("  ")).toEqual(mainnetDaos);
    expect(searchDaos("  lIqWid    bridged ").map((dao) => dao.slug)).toEqual(["liqwid"]);
    expect(searchDaos("INDY").map((dao) => dao.slug)).toEqual(["indigo"]);
    expect(searchDaos("unknown-token")).toEqual([]);
    for (const dao of mainnetDaos) {
      const policy = dao.unit.slice(0, 56);
      expect(searchDaos(policy.toUpperCase())).toContain(dao);
      expect(searchDaos(dao.unit)).toEqual([dao]);
      expect(searchDaos(policy + "." + dao.unit.slice(56))).toEqual([dao]);
    }
  });

  it("renders external destinations and policy IDs without project management actions", () => {
    const html = renderToStaticMarkup(createElement(DaoDirectory));
    expect(html).not.toMatch(/<a [^>]*href="\//);
    for (const dao of mainnetDaos) {
      expect(html).toContain(dao.governance);
      expect(html).toContain(dao.forum);
      expect(html).toContain(dao.unit.slice(0, 56));
      if (dao.proposal) expect(html).toContain(dao.proposal.url);
    }
  });
});
