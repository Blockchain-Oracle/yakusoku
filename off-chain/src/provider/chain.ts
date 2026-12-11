// Typed reads and the one write the app needs from a Blockfrost-compatible API, on top of ChainHttp.
// Shapes follow Dolos MiniBF (Demeter's port), which mirrors Blockfrost; fields can be null on a beta,
// so callers never rely on key order or presence beyond what is typed here.

import { ChainHttp, type ChainHttpOptions } from "./http.js";

export type PublicNetwork = "preprod" | "mainnet";

export type BlockHeader = {
  hash: string;
  height: number;
  slot: number;
  time: number; // unix seconds
  epoch: number | null;
  tx_count: number;
  previous_block: string | null;
  next_block?: string | null;
};

export type TxCbor = { tx_hash: string; cbor: string };

/** Demeter's Blockfrost-compatible host, authenticated by the port key in the host name. */
export function demeterBaseUrl(network: PublicNetwork, key: string): string {
  return `https://${key}.cardano-${network}.blockfrost-m1.demeter.run/api/v0`;
}

export class ChainClient {
  readonly http: ChainHttp;
  readonly network: string;

  constructor(network: string, opts: ChainHttpOptions) {
    this.network = network;
    this.http = new ChainHttp(opts);
  }

  /** A client for a public network through Demeter, with the key scrubbed from every error. */
  static demeter(network: PublicNetwork, key: string, opts: Partial<ChainHttpOptions> = {}): ChainClient {
    return new ChainClient(network, { baseUrl: demeterBaseUrl(network, key), secrets: [key], ...opts });
  }

  latestBlock(): Promise<BlockHeader> {
    return this.http.get<BlockHeader>("/blocks/latest");
  }

  block(hashOrHeight: string | number): Promise<BlockHeader> {
    return this.http.get<BlockHeader>(`/blocks/${hashOrHeight}`);
  }

  /** Up to `count` blocks after `hash`, oldest first. Empty when `hash` is the tip. */
  nextBlocks(hash: string, count = 100): Promise<BlockHeader[]> {
    return this.http.get<BlockHeader[]>(`/blocks/${hash}/next?count=${count}`);
  }

  /** Every transaction in a block as CBOR, 100 a page. */
  async blockTxsCbor(hash: string): Promise<TxCbor[]> {
    const out: TxCbor[] = [];
    for (let page = 1; ; page++) {
      const batch = await this.http.get<TxCbor[]>(`/blocks/${hash}/txs/cbor?page=${page}`);
      out.push(...batch);
      if (batch.length < 100) return out;
    }
  }

  /** Submit a signed transaction; returns its hash. */
  submitTx(cborHex: string): Promise<string> {
    return this.http.submitCbor("/tx/submit", cborHex);
  }
}
