// Runs before every request (Next 16 renamed middleware to proxy). Three jobs, all off by default:
//   ROOT_DOMAIN (e.g. yakusoku.ink): the bare domain is the landing, app. is the console, www. folds
//     into the bare domain and docs. serves the guides. Other hosts
//     (localhost, the Coolify sslip name) keep serving everything, unchanged.
//   ACCESS_PASSPHRASE: people see /gate until they type it; machines keep the open paths below.
//   NOINDEX=1: every response asks search engines not to index (hosted previews).

import { NextResponse, type NextRequest } from "next/server";
import { GATE_COOKIE, gateToken, sameText } from "./lib/server/gate";

// Health checks, the gate itself, robots, and (from later stages) the agent and webhook endpoints.
const OPEN = [/^\/api\/health$/, /^\/gate$/, /^\/api\/gate$/, /^\/robots\.txt$/, /^\/\.well-known\//, /^\/api\/mcp(\/|$)/, /^\/api\/webhooks\//];

// On the bare domain these stay put; every other page moves to app., so sessions live on one host.
const LANDING = [/^\/$/, /^\/demo\/?$/, /^\/(preprod|mainnet|devnet)$/, /^\/api\//, /\.[a-z0-9]+$/i];

function hostRoute(request: NextRequest): NextResponse | null {
  const root = (process.env.ROOT_DOMAIN ?? "").trim().toLowerCase();
  if (!root) return null;
  const host = (request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? "").split(":")[0]!.toLowerCase();
  const { pathname, search } = request.nextUrl;
  const go = (to: string, path: string, status: 307 | 308) => NextResponse.redirect(`https://${to}${path}${search}`, status);
  if (host === `www.${root}`) return go(root, pathname, 308);
  const docs = /^\/(?:docs(?:\/|$)|llms(?:-full)?\.txt$|llms\.mdx\/|guides\/)/.test(pathname);
  if (host === `docs.${root}`) {
    if (pathname === "/") return go(host, "/docs", 307);
    if (docs || pathname === "/api/search" || OPEN.some((r) => r.test(pathname)) || /\.[a-z0-9]+$/i.test(pathname)) return null;
    return go(`app.${root}`, pathname, 307);
  }
  if (docs && (host === root || host === `app.${root}`)) return go(`docs.${root}`, pathname, 307);
  if (host === root && ![...LANDING, ...OPEN].some((r) => r.test(pathname))) return go(`app.${root}`, pathname, 307);
  if (host === `app.${root}` && pathname === "/") return go(`app.${root}`, "/preprod/home", 307);
  return null;
}

export async function proxy(request: NextRequest) {
  const moved = hostRoute(request);
  if (moved) {
    if (process.env.NOINDEX === "1") moved.headers.set("X-Robots-Tag", "noindex, nofollow");
    return moved;
  }
  const passphrase = (process.env.ACCESS_PASSPHRASE ?? "").trim();
  const { pathname, search } = request.nextUrl;
  let res: NextResponse | null = null;

  if (passphrase && !OPEN.some((r) => r.test(pathname))) {
    const cookie = request.cookies.get(GATE_COOKIE)?.value ?? "";
    if (!sameText(cookie, await gateToken(passphrase))) {
      if (pathname.startsWith("/api/")) {
        res = NextResponse.json({ error: "This deployment asks for a passphrase. Open it in a browser first." }, { status: 401 });
      } else {
        const url = new URL("/gate", request.url);
        if (pathname !== "/") url.searchParams.set("next", pathname + search);
        res = NextResponse.redirect(url);
      }
    }
  }
  res ??= NextResponse.next();
  if (process.env.NOINDEX === "1") res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg).*)"],
};
