import "server-only";
import { randomUUID, generateKeyPairSync, privateDecrypt, constants, type KeyObject } from "node:crypto";

const origin = "https://forum.cardano.org";
const url = (topic: number) => origin + "/t/" + topic;
type Post = {
  id: number;
  username: string;
  created_at: string;
  cooked: string;
  post_number: number;
  post_type: number;
  hidden?: boolean;
  deleted_at?: string;
};
type Topic = { id: number; title: string; closed: boolean; archived: boolean; post_stream: { posts: Post[]; stream: number[] } };
type Reply = { id: number; number: number; author: string; at: number; text: string };
export type Thread = { id: number; title: string; closed: boolean; posts: Reply[]; total: number; truncated: boolean; at: number };
const cache = new Map<number, Thread>();
const inflight = new Map<number, Promise<Thread>>();
let pauseUntil = 0;
async function request(path: string, init?: RequestInit) {
  if (Date.now() < pauseUntil) throw Error("paused");
  const r = await fetch(origin + path, { ...init, redirect: "error", signal: AbortSignal.timeout(10000), cache: "no-store" });
  if (r.status === 429) pauseUntil = Date.now() + Math.max(30, Number(r.headers.get("retry-after")) || 60) * 1000;
  if (!r.ok || Number(r.headers.get("content-length")) > 8000000) throw Error("unavailable");
  return r.json();
}
// Emit plain text only. The original post and its formatting remain on the forum.
function plain(html: string) {
  return html
    .replace(/<br\s*\/?>|<\/p>|<\/li>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(
      /&(?:amp|lt|gt|quot|apos|#39|nbsp);/g,
      (s) => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#39;": "'", "&nbsp;": " " })[s] ?? s,
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 2400);
}
async function read(id: number): Promise<Thread> {
  const t: Topic = await request("/t/" + id + ".json");
  if (t.id !== id) throw Error("topic mismatch");
  const { posts, stream } = t.post_stream;
  const known = new Set(posts.map((p) => p.id));
  // Keep at most 100 recent entries. Deleted and hidden entries vanish on refresh.
  const last = stream.slice(-100);
  const missing = last.filter((x) => !known.has(x));
  while (missing.length) {
    const params = new URLSearchParams();
    for (const n of missing.splice(0, 20)) params.append("post_ids[]", String(n));
    const page: Topic = await request("/t/" + id + "/posts.json?" + params);
    posts.push(...page.post_stream.posts);
  }
  const replies = posts
    .filter((p) => last.includes(p.id) && p.post_type === 1 && !p.hidden && !p.deleted_at && p.cooked)
    .map((p) => ({ id: p.id, number: p.post_number, author: p.username, at: Date.parse(p.created_at), text: plain(p.cooked) }))
    .sort((a, b) => b.number - a.number);
  const thread = {
    id,
    title: t.title,
    closed: t.closed || t.archived,
    posts: replies,
    total: stream.length,
    truncated: stream.length > last.length,
    at: Date.now(),
  };
  if (cache.size >= 64) cache.delete(cache.keys().next().value!);
  cache.set(id, thread);
  return thread;
}
export function threadOf(id: number) {
  if (!Number.isSafeInteger(id) || id < 1 || id > 999999999) throw Error("Invalid topic.");
  const hit = cache.get(id);
  if (hit && Date.now() - hit.at < 60000) return Promise.resolve(hit);
  const running = inflight.get(id);
  if (running) return running;
  const work = read(id).finally(() => inflight.delete(id));
  inflight.set(id, work);
  return work;
}

type Grant = {
  owner: string;
  topic: number;
  expires: number;
  client: string;
  nonce: string;
  device: string;
  key: KeyObject;
  next: number;
  interval: number;
  approved?: { value: string; name: string };
};
const grants = new Map<string, Grant>();
function sweep() {
  for (const [id, g] of grants) if (g.expires < Date.now()) grants.delete(id);
}
function form(path: string, values: Record<string, string>, headers?: Record<string, string>) {
  return request(path, { method: "POST", body: new URLSearchParams(values), headers });
}
export async function connectForum(owner: string, topic: number) {
  sweep();
  if (grants.size >= 48 || Array.from(grants.values()).some((g) => g.owner === owner && g.next > Date.now())) throw Error("pending");
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const nonce = randomUUID(),
    client = randomUUID();
  const r = await form("/user-api-key/device", {
    client_id: client,
    application_name: "Yakusoku",
    public_key: String(publicKey.export({ format: "pem", type: "spki" })),
    nonce,
    scopes: "write",
    padding: "oaep",
  });
  if (!r.device_code || !r.user_code) throw Error("device");
  const id = randomUUID(),
    interval = Math.max(5, Number(r.interval) || 5) * 1000;
  grants.set(id, {
    owner,
    topic,
    device: r.device_code,
    expires: Date.now() + Math.min(600, Number(r.expires_in) || 600) * 1000,
    client,
    nonce,
    key: privateKey,
    next: Date.now() + interval,
    interval,
  });
  const timer = setTimeout(() => grants.delete(id), 600000);
  timer.unref();
  return { id, code: String(r.user_code), activate: origin + "/user-api-key/activate", interval };
}
function grant(owner: string, topic: number, id: string) {
  sweep();
  const g = grants.get(id);
  if (!g || g.owner !== owner || g.topic !== topic) throw Error("expired");
  return g;
}
const headers = (client: string, key: string) => ({ "User-Api-Key": key, "User-Api-Client-Id": client });
export async function checkForum(owner: string, topic: number, id: string) {
  const g = grant(owner, topic, id);
  if (g.approved) return g.approved.name;
  if (g.next > Date.now()) return null;
  g.next = Date.now() + g.interval;
  const r = await form("/user-api-key/device/poll", { device_code: g.device, client_id: g.client });
  if (r.status === "authorization_pending") return null;
  if (r.status !== "authorized") {
    grants.delete(id);
    throw Error("denied");
  }
  const payload = JSON.parse(
    privateDecrypt(
      { key: g.key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha1" },
      Buffer.from(r.payload, "base64"),
    ).toString("utf8"),
  );
  if (!payload.key || payload.nonce !== g.nonce) throw Error("invalid");
  const identity = await request("/session/current.json", { headers: headers(g.client, payload.key) });
  const name = identity?.current_user?.username;
  if (!name) throw Error("anonymous");
  g.approved = { value: payload.key, name };
  return String(name);
}
export async function sendReply(owner: string, topic: number, id: string, body: string) {
  const g = grant(owner, topic, id);
  if (!g.approved || body.length < 20 || body.length > 3000) throw Error("invalid");
  grants.delete(id);
  const post = await form("/posts.json", { topic_id: String(topic), raw: body }, headers(g.client, g.approved.value));
  cache.delete(topic);
  if (post.action === "enqueued") return { moderation: true, link: url(topic) };
  if (post.topic_id !== topic || !Number.isSafeInteger(post.post_number)) throw Error("unconfirmed");
  return { moderation: false, link: url(topic) + "/" + post.post_number };
}
export function clearForum(owner: string, topic: number, id: string) {
  grant(owner, topic, id);
  grants.delete(id);
}
