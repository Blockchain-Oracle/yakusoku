// Sign-in with a Cardano wallet (SHELL-01): Better Auth with a small `cardano` plugin modelled on its
// SIWE plugin. The browser asks for a one-line message (host, network, nonce, time; under 160 bytes,
// so Ledger shows it whole), the wallet signs it with CIP-30 `signData` from its own address, and the
// server checks the signature against that address's payment key. The nonce is single use and lives
// five minutes. A wallet is an `account` row: providerId "cardano", accountId its payment key hash.
// Signing a transaction never needs a session; Home's list, drafts, the profile and the bell do.

import "server-only";
import { offchainServer } from "./offchain";
import { randomBytes } from "node:crypto";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { nextCookies } from "better-auth/next-js";
import { eq } from "drizzle-orm";
import { headers as nextHeaders } from "next/headers";
import * as z from "zod";
import { getDb } from "../db";
import * as schema from "../db/schema";
import { isNetwork, NETWORK, type Network } from "../networks";
import { availability } from "./chain";
import { getConfig } from "./config";
import { getSecrets } from "./secrets";

const NONCE_PREFIX = "cardano:";
const NONCE_MS = 5 * 60_000;

/** The message a wallet signs. Kept short: a Ledger shows about 160 bytes. */
export function signInMessage(host: string, network: Network, nonce: string, at: Date): string {
  return `Sign in to Yakusoku at ${host} on ${NETWORK[network].label}\nNonce: ${nonce}\nIssued: ${at.toISOString().slice(0, 19)}Z`;
}

const bech32Address = z.string().regex(/^addr(_test)?1[02-9ac-hj-np-z]{50,120}$/);
const hex = z.string().regex(/^[0-9a-fA-F]+$/).max(4096);

function hostOf(request: Request | undefined): string {
  const cfg = getConfig();
  if (cfg.publicUrl) return new URL(cfg.publicUrl).host;
  const h = request?.headers;
  return h?.get("x-forwarded-host") ?? h?.get("host") ?? "localhost";
}

function addressFitsNetwork(address: string, network: Network): boolean {
  return NETWORK[network].networkId === 1 ? address.startsWith("addr1") : address.startsWith("addr_test1");
}

const cardano = () =>
  ({
    id: "cardano",
    endpoints: {
      cardanoNonce: createAuthEndpoint(
        "/cardano/nonce",
        { method: "POST", body: z.object({ address: bech32Address, network: z.string() }).strict() },
        async (ctx) => {
          const { address, network } = ctx.body;
          if (!isNetwork(network) || !availability(network).open)
            throw new APIError("BAD_REQUEST", { message: `${network} is not open on this server.` });
          if (!addressFitsNetwork(address, network))
            throw new APIError("BAD_REQUEST", { message: `That address belongs to another network than ${NETWORK[network].label}.` });
          const nonce = randomBytes(8).toString("hex");
          const message = signInMessage(hostOf(ctx.request), network, nonce, new Date());
          await ctx.context.internalAdapter.createVerificationValue({
            identifier: `${NONCE_PREFIX}${nonce}`,
            value: JSON.stringify({ message, address, network }),
            expiresAt: new Date(Date.now() + NONCE_MS),
          });
          return ctx.json({ nonce, message });
        },
      ),
      cardanoVerify: createAuthEndpoint(
        "/cardano/verify",
        {
          method: "POST",
          body: z
            .object({ nonce: z.string().regex(/^[0-9a-f]{16}$/), key: hex, signature: hex, wallet: z.string().max(40).optional() })
            .strict(),
          requireRequest: true,
        },
        async (ctx) => {
          const { nonce, key, signature, wallet } = ctx.body;
          // Consumed before anything else: a nonce answers once, right or wrong.
          const stored = await ctx.context.internalAdapter.consumeVerificationValue(`${NONCE_PREFIX}${nonce}`);
          if (!stored || new Date(stored.expiresAt).getTime() < Date.now())
            throw new APIError("UNAUTHORIZED", { message: "That sign-in request expired. Try again." });
          const { message, address, network } = JSON.parse(stored.value) as { message: string; address: string; network: Network };
          const { verifySignIn, paymentKeyOf } = await offchainServer();
          if (!(await verifySignIn(message, { key, signature }, address)))
            throw new APIError("UNAUTHORIZED", { message: "The signature is not this address's payment key over the message." });
          const keyHash = paymentKeyOf(address);

          const found = await ctx.context.adapter.findOne<{ userId: string }>({
            model: "account",
            where: [
              { field: "providerId", value: "cardano" },
              { field: "accountId", value: keyHash },
            ],
          });
          let userId = found?.userId;
          if (!userId) {
            const user = await ctx.context.internalAdapter.createUser({
              name: placeholderName(address),
              email: `${keyHash}@wallet.yakusoku.invalid`,
              emailVerified: false,
            }, { method: "cardano" });
            await ctx.context.internalAdapter.createAccount({ userId: user.id, providerId: "cardano", accountId: keyHash });
            userId = user.id;
          }
          const user = await ctx.context.internalAdapter.findUserById(userId);
          if (!user) throw new APIError("INTERNAL_SERVER_ERROR", { message: "The account for this wallet is missing." });

          const { db } = await getDb();
          await db
            .insert(schema.profiles)
            .values({ userId, keyHash, address, network, wallet: wallet ?? null })
            .onConflictDoUpdate({ target: schema.profiles.userId, set: { keyHash, address, network, wallet: wallet ?? null, updatedAt: new Date() } });

          const session = await ctx.context.internalAdapter.createSession(userId);
          if (!session) throw new APIError("INTERNAL_SERVER_ERROR", { message: "Could not start a session." });
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ keyHash, address, network });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;

function makeAuth(db: Parameters<typeof drizzleAdapter>[0]) {
  const cfg = getConfig();
  return betterAuth({
    appName: "Yakusoku",
    secret: getSecrets().sessionSecret,
    baseURL: cfg.publicUrl ?? undefined,
    // The origin a request came from is trusted when it is this server's own host (local ports and
    // the hosted domain alike); Better Auth still refuses any other origin.
    trustedOrigins: (request) => {
      const host = request?.headers.get("x-forwarded-host") ?? request?.headers.get("host");
      return host ? [`https://${host}`, `http://${host}`] : [];
    },
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    emailAndPassword: { enabled: false },
    plugins: [cardano(), nextCookies()],
  });
}

type Auth = ReturnType<typeof makeAuth>;
const g = globalThis as unknown as { __ykAuth?: Promise<Auth> };

export function getAuth(): Promise<Auth> {
  g.__ykAuth ??= getDb()
    .then(({ db }) => makeAuth(db as unknown as Parameters<typeof drizzleAdapter>[0]))
    .catch((e) => {
      g.__ykAuth = undefined;
      throw e;
    });
  return g.__ykAuth;
}

/** Better Auth needs a name at sign-up; until the person picks one it is their short address. */
export const placeholderName = (address: string) => `${address.slice(0, 12)}…${address.slice(-6)}`;

/** The name the person chose, or null while it is still the placeholder. */
export const chosenName = (v: { name: string; address: string }) => (v.name && v.name !== placeholderName(v.address) ? v.name : null);

export type Viewer = {
  userId: string;
  name: string;
  keyHash: string;
  address: string;
  network: string;
  wallet: string | null;
  notifyEmail: string | null;
};

/** The signed-in person on this request, or null. Never throws for a visitor. */
export async function viewer(headers?: Headers): Promise<Viewer | null> {
  try {
    const auth = await getAuth();
    const s = await auth.api.getSession({ headers: headers ?? (await nextHeaders()) });
    if (!s) return null;
    const { db } = await getDb();
    const [p] = await db.select().from(schema.profiles).where(eq(schema.profiles.userId, s.user.id)).limit(1);
    if (!p) return null;
    return { userId: s.user.id, name: s.user.name, keyHash: p.keyHash, address: p.address, network: p.network, wallet: p.wallet, notifyEmail: p.notifyEmail };
  } catch {
    return null;
  }
}
