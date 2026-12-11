import { GATE_COOKIE, gateToken, safeNext, sameText } from "@/lib/server/gate";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const form = await request.formData();
  const typed = String(form.get("passphrase") ?? "");
  const next = safeNext(String(form.get("next") ?? "/"));
  const passphrase = (process.env.ACCESS_PASSPHRASE ?? "").trim();
  const back = (path: string) => new Response(null, { status: 303, headers: { Location: path } });
  if (!passphrase) return back(next);
  if (!sameText(typed.trim(), passphrase)) {
    // A short pause makes guessing slow without locking anyone out.
    await new Promise((r) => setTimeout(r, 800));
    return back(`/gate?wrong=1${next !== "/" ? `&next=${encodeURIComponent(next)}` : ""}`);
  }
  const secure = new URL(request.url).protocol === "https:" || request.headers.get("x-forwarded-proto") === "https";
  const cookie = [
    `${GATE_COOKIE}=${await gateToken(passphrase)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${60 * 60 * 24 * 30}`,
    secure ? "Secure" : "",
  ].filter(Boolean).join("; ");
  return new Response(null, { status: 303, headers: { Location: next, "Set-Cookie": cookie } });
}
