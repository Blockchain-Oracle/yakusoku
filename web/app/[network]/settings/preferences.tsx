import { headers } from "next/headers";
import { getAuth, viewer } from "@/lib/server/auth";
import { getDb } from "@/lib/db";
import { profiles, session } from "@/lib/db/schema";
import { and, eq, ne, gt, desc } from "drizzle-orm";
import { redirect } from "next/navigation";
import { groups, avatars } from "@/lib/preferences";
import { moment } from "@/lib/format";
import { Art } from "@/components/app/art";

async function save(n: string, data: FormData) {
  "use server";
  const me = await viewer();
  if (me?.network !== n) throw Error("Sign in to save your profile.");
  const path = "/" + n + "/settings";
  const field = (k: string) =>
    String(data.get(k) ?? "")
      .trim()
      .replace(/^@/, "");
  const handle = field("handle").toLowerCase(),
    telegram = field("telegram"),
    avatar = field("avatar");
  if (
    (handle && !/^[a-z][a-z0-9_]{2,23}$/.test(handle)) ||
    (telegram && !/^[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(telegram)) ||
    !avatars.includes(avatar)
  )
    redirect(path + "?preferences=invalid#preferences");
  const { db } = await getDb();
  try {
    await db
      .update(profiles)
      .set({
        handle: handle || null,
        telegram: telegram || null,
        avatar,
        mutedEmail: groups.filter((g) => !data.has(g)),
        updatedAt: new Date(),
      })
      .where(and(eq(profiles.userId, me.userId), eq(profiles.network, n)));
  } catch {
    redirect(path + "?preferences=unavailable#preferences");
  }
  redirect(path + "?preferences=saved#preferences");
}
async function signOutOthers(n: string) {
  "use server";
  const auth = await getAuth();
  const current = await auth.api.getSession({ headers: await headers() });
  if (!current || (await viewer())?.network !== n) throw Error("Sign in first.");
  const { db } = await getDb();
  await db.delete(session).where(and(eq(session.userId, current.user.id), ne(session.id, current.session.id)));
  redirect("/" + n + "/settings#devices");
}
export async function Preferences({ network, notice }: { network: string; notice?: string }) {
  const auth = await getAuth();
  const current = await auth.api.getSession({ headers: await headers() });
  if (!current) return null;
  const { db } = await getDb();
  const [profile] = await db
    .select()
    .from(profiles)
    .where(and(eq(profiles.userId, current.user.id), eq(profiles.network, network)));
  if (!profile) return null;
  const devices = await db
    .select({ id: session.id, agent: session.userAgent, date: session.createdAt })
    .from(session)
    .where(and(eq(session.userId, profile.userId), gt(session.expiresAt, new Date())))
    .orderBy(desc(session.createdAt));
  return (
    <>
      <section className="panel scroll-mt-28" id="preferences">
        <h2>Profile and notifications</h2>
        {notice && (
          <p role="status">
            {notice === "saved"
              ? "Preferences saved."
              : notice === "invalid"
                ? "Check the username and Telegram formats."
                : "Couldn’t save. Check that the username is available."}
          </p>
        )}
        <form className="campaign-form mt-5" action={save.bind(null, network)}>
          <fieldset>
            <legend>Profile picture</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {avatars.map((key) => (
                <label className="cursor-pointer" key={key}>
                  <Art name={key} className="size-12" />
                  <input
                    type="radio"
                    name="avatar"
                    value={key}
                    defaultChecked={key === (profile.avatar ?? "wallet")}
                    aria-label={key}
                  />
                </label>
              ))}
            </div>
          </fieldset>
          <label>
            Username
            <input name="handle" maxLength={24} placeholder="your_name" defaultValue={profile.handle ?? ""} />
          </label>
          <small>3 to 24 letters, numbers or underscores. Start with a letter. Names are unique on this network.</small>
          <label>
            Telegram username
            <input name="telegram" maxLength={33} placeholder="@username" defaultValue={profile.telegram ?? ""} />
          </label>
          <p>For your profile only. Telegram delivery is unavailable.</p>
          <fieldset>
            <legend>Send email for</legend>
            {groups.map((g) => (
              <div key={g} className="flex items-center gap-3 mt-3">
                <input
                  id={"email-" + g.split(" ")[0]}
                  type="checkbox"
                  name={g}
                  defaultChecked={!profile.mutedEmail.includes(g)}
                  style={{ width: 17, height: 17 }}
                />
                <label htmlFor={"email-" + g.split(" ")[0]}>{g}</label>
              </div>
            ))}
          </fieldset>
          <small>The bell keeps every update. Email needs a saved address. Direct invitations to an address are separate.</small>
          <button className="pill primary">Save preferences</button>
        </form>
      </section>
      <section className="panel scroll-mt-28" id="devices">
        <h2>Signed-in devices</h2>
        <p>Active sessions for this wallet</p>
        {devices.map((d) => (
          <div className="work-row" key={d.id}>
            <span>
              {d.id === current.session.id
                ? "This device"
                : d.agent?.includes("Firefox")
                  ? "Firefox"
                  : d.agent?.includes("Chrome")
                    ? "Chrome"
                    : d.agent?.includes("Safari")
                      ? "Safari"
                      : "Browser"}
              <small>Signed in {moment(d.date)}</small>
            </span>
          </div>
        ))}
        {devices.length > 1 && (
          <details className="mt-4">
            <summary className="cursor-pointer">Sign out other sessions</summary>
            <form action={signOutOthers.bind(null, network)}>
              <button className="pill mt-3">Confirm signing out other sessions</button>
            </form>
          </details>
        )}
      </section>
    </>
  );
}
