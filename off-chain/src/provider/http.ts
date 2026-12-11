// A small HTTP client for a Blockfrost-compatible API (Demeter's Dolos port, or a local Yaci devnet).
//
// Why our own client: Mesh's providers can't be throttled from outside, fan out into bursts, and
// stringify whole axios errors (which can carry the key, since Demeter puts it in the host name).
// Demeter's free port refuses well below its advertised 5 req/s and keeps refusing for seconds after
// a burst, with no Retry-After. So every call in a process goes through one token bucket, and a
// refusal pauses every caller, not just the one that was refused.

export type ChainHttpOptions = {
  /** Base URL, e.g. https://<key>.cardano-preprod.blockfrost-m1.demeter.run/api/v0 */
  baseUrl: string;
  /** Strings to scrub from every message (the key). */
  secrets?: string[];
  /** Sustained requests per second (default 1). */
  ratePerSecond?: number;
  /** Bucket size: how many calls may go at once after a quiet spell (default 5). */
  burst?: number;
  /** Per-request timeout in ms (default 30 s; Dolos itself gives up at 120 s). */
  timeoutMs?: number;
  /** Retries for refused or failed calls (default 6). */
  maxRetries?: number;
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
};

export class ChainError extends Error {
  readonly status: number;
  readonly path: string;
  readonly retryable: boolean;
  constructor(message: string, status: number, path: string, retryable: boolean) {
    super(message);
    this.name = "ChainError";
    this.status = status;
    this.path = path;
    this.retryable = retryable;
  }
}

/** Replace every secret in a string with "•••". Secrets shorter than 6 characters are ignored. */
export function scrub(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 6) out = out.split(s).join("•••");
  }
  return out;
}

const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

export class ChainHttp {
  private readonly base: string;
  private readonly secrets: string[];
  private readonly rate: number;
  private readonly burst: number;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  private tokens: number;
  private lastRefill: number;
  private pausedUntil = 0;
  private queue: Promise<void> = Promise.resolve();
  /** Refusals seen since start, for health pages. */
  refusals = 0;

  constructor(opts: ChainHttpOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, "");
    this.secrets = (opts.secrets ?? []).filter(Boolean);
    this.rate = opts.ratePerSecond ?? 1;
    this.burst = opts.burst ?? 5;
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.maxRetries = opts.maxRetries ?? 6;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.random = opts.random ?? Math.random;
    this.tokens = this.burst;
    this.lastRefill = this.now();
  }

  /** Wait for a token. Calls are served in order, so no caller starves. */
  private acquire(): Promise<void> {
    const turn = this.queue.then(async () => {
      for (;;) {
        const t = this.now();
        if (t < this.pausedUntil) {
          await this.sleep(this.pausedUntil - t);
          continue;
        }
        this.tokens = Math.min(this.burst, this.tokens + ((t - this.lastRefill) / 1000) * this.rate);
        this.lastRefill = t;
        if (this.tokens >= 1) {
          this.tokens -= 1;
          return;
        }
        await this.sleep(Math.ceil(((1 - this.tokens) / this.rate) * 1000));
      }
    });
    this.queue = turn.catch(() => undefined);
    return turn;
  }

  /** Exponential backoff with jitter: 1 s, 2 s, 4 s… capped at 30 s, times 0.5–1. */
  backoffMs(attempt: number): number {
    const base = Math.min(30_000, 1000 * 2 ** attempt);
    return Math.round(base * (0.5 + this.random() * 0.5));
  }

  async get<T>(path: string): Promise<T> {
    return this.request<T>("GET", path);
  }

  /** POST a CBOR transaction. Only refusals that happened before the node saw it (429, 503) are retried. */
  async submitCbor(path: string, cborHex: string): Promise<string> {
    const body = Buffer.from(cborHex, "hex");
    return this.request<string>("POST", path, body, "application/cbor");
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: Uint8Array, contentType?: string): Promise<T> {
    const p = path.startsWith("/") ? path : `/${path}`;
    let lastError: ChainError | undefined;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.acquire();
      let res: Response;
      try {
        res = await this.fetchImpl(this.base + p, {
          method,
          body: body as RequestInit["body"],
          headers: contentType ? { "Content-Type": contentType } : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });
      } catch (e) {
        // Network errors and timeouts. The message can name the host, which holds the key.
        const msg = scrub(e instanceof Error ? e.message : String(e), this.secrets);
        lastError = new ChainError(`network error on ${method} ${p}: ${msg}`, 0, p, method === "GET");
        if (!lastError.retryable) throw lastError;
        this.pausedUntil = Math.max(this.pausedUntil, this.now() + this.backoffMs(attempt));
        continue;
      }
      if (res.ok) {
        const text = await res.text();
        if (!text) return undefined as T;
        try {
          return JSON.parse(text) as T;
        } catch {
          return text as T;
        }
      }
      const detail = scrub((await res.text().catch(() => "")).slice(0, 300), this.secrets);
      const safeToRetry =
        method === "GET" ? RETRY_STATUS.has(res.status) : res.status === 429 || res.status === 503;
      lastError = new ChainError(
        `${res.status} on ${method} ${p}${detail ? `: ${detail}` : ""}`,
        res.status,
        p,
        safeToRetry,
      );
      if (res.status === 429 || res.status === 503) this.refusals++;
      if (!safeToRetry) throw lastError;
      // Pause everyone: Demeter keeps refusing for a while after a burst.
      this.pausedUntil = Math.max(this.pausedUntil, this.now() + this.backoffMs(attempt));
    }
    throw lastError ?? new ChainError(`gave up on ${method} ${p}`, 0, p, false);
  }
}
