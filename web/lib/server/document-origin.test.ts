import { beforeEach, describe, expect, it, vi } from "vitest";
import { documentOrigin } from "./document-origin";
import { receiptLinks } from "../receipt-links";

const config = vi.hoisted(() => ({ publicUrl: null as string | null, databaseUrl: null as string | null }));
vi.mock("server-only", () => ({}));
vi.mock("./config", () => ({ getConfig: () => config }));

const request = (url: string, host?: string) =>
  new Request(url + "/devnet/sign/id/payslip", {
    headers: { ...(host && { host }), "x-forwarded-host": "arbitrary.example", "x-forwarded-proto": "http" },
  });

describe("Document origin", () => {
  beforeEach(() => {
    config.publicUrl = null;
    config.databaseUrl = null;
  });

  it("preserves the actual local hostname and port including Next's normalized loopback", () => {
    const local = "http://localhost:4632";
    expect(documentOrigin(request(local), "devnet")).toBe(local);
    expect(documentOrigin(request(local, "127.0.0.1:4632"), "devnet")).toBe("http://127.0.0.1:4632");
    expect(documentOrigin(request("http://[::1]:4610"), "preprod")).toBe("http://[::1]:4610");
    for (const host of ["localhost:3000", "127.0.0.1.evil", "localhost:4632@other.example", "example.com", "localhost:4632/unsafe"])
      expect(documentOrigin(request(local, host), "devnet")).toBe("");
  });

  it("prefers the configured public origin over request and forwarded headers", () => {
    config.publicUrl = "https://app.example/";
    config.databaseUrl = "postgres://db";
    const untrusted = request("http://localhost:3000", "other.example");
    expect(documentOrigin(untrusted, "mainnet")).toBe("https://app.example");
    expect(documentOrigin(untrusted, "preprod")).toBe("https://app.example");
    expect(documentOrigin(untrusted, "devnet")).toBe("");
  });

  it("uses only Cexplorer on unconfigured public deployments, even when the proxy request is local", () => {
    const hash = "42".repeat(32);
    expect(documentOrigin(request("https://unknown.example"), "preprod")).toBe("");
    config.databaseUrl = "postgres://db";
    for (const url of ["http://localhost:4632", "https://unknown.example"]) {
      const origin = documentOrigin(request(url), "mainnet");
      expect(origin).toBe("");
      expect(receiptLinks("mainnet", hash, origin, 0).proof).toBe("https://cexplorer.io/tx/" + hash);
    }
  });

  it("refuses invalid configurations and public origins on Devnet", () => {
    for (const publicUrl of ["https://user@example.com", "//bad.example", "http://app.example", "https://host.example?query=yes"]) {
      config.publicUrl = publicUrl;
      expect(documentOrigin(request("https://unknown.example"), "preprod")).toBe("");
    }
    config.publicUrl = "https://app.example";
    expect(documentOrigin(request("http://localhost:4632"), "devnet")).toBe("http://localhost:4632");
    expect(documentOrigin(request("https://app.example"), "devnet")).toBe("");
  });
});
