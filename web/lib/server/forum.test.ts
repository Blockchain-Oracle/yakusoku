import { expect, it, vi, afterEach } from "vitest";
import { publicEncrypt } from "node:crypto";
import { checkForum, connectForum, sendReply, threadOf } from "./forum";
vi.mock("server-only", () => ({}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("reads additional pages, shows public text, and sends one explicitly approved reply to the same topic", async () => {
  vi.useFakeTimers();
  let cryptoRequest: URLSearchParams,
    posts = 0;
  const post = (id: number) => ({
    id,
    post_type: 1,
    cooked: "<p>A &amp; B</p>",
    username: "Ada",
    created_at: "2026-01-01",
    post_number: id,
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init: RequestInit) => {
      const u = new URL(input);
      expect(u.origin).toBe("https://forum.cardano.org");
      if (u.pathname === "/t/17.json")
        return Response.json({ id: 17, title: "Vote", closed: false, post_stream: { posts: [post(1)], stream: [1, 2, 3] } });
      if (u.pathname === "/t/17/posts.json") return Response.json({ post_stream: { posts: [post(2), { ...post(3), hidden: true }] } });
      if (u.pathname === "/user-api-key/device") {
        cryptoRequest = init.body as URLSearchParams;
        return Response.json({ device_code: "test", user_code: "example", expires_in: 600, interval: 5 });
      }
      if (u.pathname === "/user-api-key/device/poll") {
        const payload = publicEncrypt(
          cryptoRequest.get("public_key")!,
          Buffer.from(JSON.stringify({ nonce: cryptoRequest.get("nonce"), key: "test-only" })),
        );
        return Response.json({ status: "authorized", payload: payload.toString("base64") });
      }
      if (u.pathname === "/session/current.json") return Response.json({ current_user: { username: "Ada" } });
      if (u.pathname === "/posts.json") {
        expect((init.body as URLSearchParams).get("topic_id")).toBe("17");
        posts++;
        return Response.json({ topic_id: 17, post_number: 4 });
      }
      throw Error("Unhandled local mock");
    }),
  );
  const thread = await threadOf(17);
  expect(thread.posts.map((x) => x.id)).toEqual([2, 1]);
  expect(thread.posts[0].text).toBe("A & B");
  const { id } = await connectForum("first", 17);
  await expect(checkForum("second", 17, id)).rejects.toThrow();
  expect(await checkForum("first", 17, id)).toBeNull();
  vi.advanceTimersByTime(5100);
  expect(await checkForum("first", 17, id)).toBe("Ada");
  expect(posts).toBe(0);
  const send = () => sendReply("first", 17, id, "A test reply for the local mock.");
  expect((await send()).link).toBe("https://forum.cardano.org/t/17/4");
  await expect(send()).rejects.toThrow();
  expect(posts).toBe(1);
});
