// Real email through Resend (D-MAIL): invites and the bell's notifications. It is off until three
// settings are all present: RESEND_API_KEY, EMAIL_FROM and PUBLIC_URL. The last one matters because
// every email carries a link, and that link has to open the hosted app, never a laptop's localhost.
// Resend's REST API is one POST, so there is no SDK. An idempotency key per message means a retry
// never sends the same email twice.

import "server-only";
import { getConfig } from "./config";
import { log } from "./log";

export type EmailResult = { sent: true; id: string } | { sent: false; reason: string };

export function emailOn(): boolean {
  const c = getConfig();
  return Boolean(c.email && c.publicUrl);
}

/** The address people see email from, e.g. "Yakusoku <noreply@yakusoku.ink>", or null when off. */
export function emailFrom(): string | null {
  return emailOn() ? getConfig().email!.from : null;
}

/** An app path as a full link on the public address. */
export function absoluteLink(href: string): string {
  const base = getConfig().publicUrl;
  if (!base) return href;
  return new URL(href, base.endsWith("/") ? base : base + "/").toString();
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** One plain layout for every email: a heading, a few lines, one button, the link written out. */
export function emailBody(m: { heading: string; lines: string[]; action: { label: string; href: string }; footer: string }) {
  const link = absoluteLink(m.action.href);
  const text = [m.heading, "", ...m.lines, "", `${m.action.label}: ${link}`, "", m.footer].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#edecea;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#111111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#edecea;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border:1px solid #d2d1cd;border-radius:14px">
<tr><td style="padding:28px 28px 8px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#5f5e5b">Yakusoku</td></tr>
<tr><td style="padding:0 28px;font-size:22px;line-height:28px;font-weight:600">${esc(m.heading)}</td></tr>
${m.lines.map((l) => `<tr><td style="padding:12px 28px 0;font-size:15px;line-height:22px;color:#111111">${esc(l)}</td></tr>`).join("\n")}
<tr><td style="padding:24px 28px 8px"><a href="${esc(link)}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:12px 18px;border-radius:10px">${esc(m.action.label)}</a></td></tr>
<tr><td style="padding:8px 28px 0;font-size:12px;line-height:18px;color:#5f5e5b;word-break:break-all">${esc(link)}</td></tr>
<tr><td style="padding:20px 28px 28px;font-size:12px;line-height:18px;color:#8a8984">${esc(m.footer)}</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html };
}

/** Send one email. Never throws: the caller records the outcome and the app carries on either way. */
export async function sendEmail(m: { to: string; subject: string; text: string; html: string; key: string }): Promise<EmailResult> {
  const c = getConfig();
  if (!c.email || !c.publicUrl) return { sent: false, reason: "Email is off on this server." };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${c.email.key}`,
        "Content-Type": "application/json",
        // Resend keeps a key for 24 hours and allows 256 characters.
        "Idempotency-Key": m.key.slice(0, 256),
      },
      body: JSON.stringify({ from: c.email.from, to: [m.to], subject: m.subject, text: m.text, html: m.html }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (res.ok && body.id) return { sent: true, id: body.id };
    const reason = body.message || `Resend answered ${res.status}.`;
    log.warn("email not sent", m.key, res.status, reason);
    return { sent: false, reason };
  } catch (e) {
    log.warn("email not sent", m.key, e);
    return { sent: false, reason: "The email service didn't answer. Try again in a minute." };
  }
}
