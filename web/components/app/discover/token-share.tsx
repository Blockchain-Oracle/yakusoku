"use client";
import { useState } from "react";
import { CopyLink } from "../business/actions";

export function TokenShare({ path, name, ticker, network }: { path: string; name: string; ticker: string; network: string }) {
  const [text, set] = useState(""),
    [feedback, report] = useState("");
  return (
    <div className="share-token">
      <CopyLink path={path} label="Copy token page" />
      <button
        className="pill"
        type="button"
        onClick={() => {
          set(
            text
              ? ""
              : name +
                  " (" +
                  ticker +
                  ") is live on Cardano " +
                  network +
                  ". See its fixed supply, current distribution and unlocks. " +
                  new URL(path, location.origin).href,
          );
          report("");
        }}
      >
        {text ? "Close preview" : "Share preview"}
      </button>
      {text && (
        <div>
          <textarea className="token-post" aria-label="Share text" rows={4} value={text} onChange={(e) => set(e.target.value)} />
          <button
            className="pill"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(text);
                report("Copied");
              } catch {
                report("Select and copy the text above.");
              }
            }}
          >
            Copy post
          </button>{" "}
          <small role="status">{feedback}</small>
        </div>
      )}
    </div>
  );
}
