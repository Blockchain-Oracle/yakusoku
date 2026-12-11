// Runs before every request (Next 16 renamed middleware to proxy). Two jobs, both off by default:
//   ACCESS_PASSPHRASE: people see /gate until they type it; machines keep the open paths below.
//   NOINDEX=1: every response asks search engines not to index (hosted previews).

import { NextResponse, type NextRequest } from "next/server";
import { GATE_COOKIE, gateToken, sameText } from "./lib/server/gate";

// Health checks, the gate itself, robots, and (from later stages) the agent and webhook endpoints.
const OPEN = [/^\/api\/health$/, /^\/gate$/, /^\/api\/gate$/, /^\/robots\.txt$/, /^\/\.well-known\//, /^\/api\/mcp(\/|$)/, /^\/api\/webhooks\//];

export async function proxy(request: NextRequest) {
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
