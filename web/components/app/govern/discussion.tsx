import { discussionLink, forumTopic } from "@/lib/governance-power";
import { threadOf } from "@/lib/server/forum";
import type { Network } from "@/lib/networks";
import { moment } from "@/lib/format";
import { ForumReply } from "./forum-reply";

export async function Discussion({
  input,
  network,
  project,
  proposal,
  signedIn,
}: {
  input: string;
  network: Network;
  project: string;
  proposal: string;
  signedIn: boolean;
}) {
  const link = discussionLink(input);
  if (!link) return null;
  const topic = forumTopic(link);
  const thread = topic ? await threadOf(topic).catch(() => null) : null;
  return (
    <section id="discussion" className="ledger-box forum-thread">
      <div className="browse-line">
        <h2>Discussion</h2>
        <a href={link} target="_blank" rel="noopener noreferrer" className="back-link">
          Open on {new URL(link).hostname} ↗
        </a>
      </div>
      {thread ? (
        <>
          <strong>{thread.title}</strong>
          <p>
            Recent public posts · {moment(thread.at)} · {thread.truncated ? "Last 100 entries" : "Newest first"}
          </p>
          {thread.closed ? (
            <p>Closed on the forum.</p>
          ) : signedIn ? (
            <ForumReply {...{ network, project, proposal }} />
          ) : (
            <p>Sign in with a holder wallet to reply through your Cardano Forum account.</p>
          )}
          <details open>
            <summary>{thread.posts.length} visible posts</summary>
            <div className="forum-scroll" tabIndex={0}>
              {thread.posts.map((p) => (
                <article key={p.id}>
                  <a
                    className="back-link"
                    href={"https://forum.cardano.org/t/" + thread.id + "/" + p.number}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    @{p.author} · {moment(p.at)} ↗
                  </a>
                  <p>{p.text}</p>
                </article>
              ))}
            </div>
          </details>
        </>
      ) : (
        <p>
          {topic
            ? "Could not load this thread. You can still read it on the forum."
            : "Read and reply to the discussion on the linked site."}
        </p>
      )}
    </section>
  );
}
