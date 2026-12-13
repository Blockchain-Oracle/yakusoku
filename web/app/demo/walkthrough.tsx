"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUpRight, Play } from "lucide-react";

const chapters = [
  [0, "Meet Yakusoku"],
  [12, "Live on mainnet"],
  [19, "From budget to payday"],
  [41, "Who can spend?"],
  [62, "Keta’s spending limit"],
  [72, "Payroll"],
  [85, "The agent’s allowance"],
  [102, "Kojo’s receipt"],
  [116, "Lumen’s trading pool"],
  [140, "Volunteer rewards"],
  [146, "A community vote"],
  [157, "Try Yakusoku"],
] as const;

const film = "QhzNCJUJZA8";
const recording = "/demo/yakusoku.mp4?v=mainnet";
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

// Only a Play click or an explicit chapter URL loads the third-party player.
export function Walkthrough({ start }: { start: number | null }) {
  const frame = useRef<HTMLDivElement>(null);
  const chapterList = useRef<HTMLElement>(null);
  const [player, setPlayer] = useState<"poster" | "youtube" | "local">("poster");
  const [localTime, setLocalTime] = useState(0);
  const [failed, setFailed] = useState(false);
  const [replay, setReplay] = useState(0);
  const at = start ?? 0;
  const selected = chapters.findLastIndex(([seconds]) => seconds <= (player === "local" ? localTime : at));
  const youtube = `https://youtu.be/${film}${at ? "?t=" + at : ""}`;
  const local = recording + (at ? "#t=" + at : "");

  // Bring a shared chapter into view inside the list without scrolling the page.
  useEffect(() => {
    const list = chapterList.current;
    const item = list?.querySelector<HTMLElement>("[aria-current]");
    if (!list || !item) return;
    if (list.scrollWidth > list.clientWidth) list.scrollLeft = item.offsetLeft;
    if (list.scrollHeight > list.clientHeight) list.scrollTop = item.offsetTop - (list.clientHeight - item.offsetHeight) / 2;
  }, [selected]);

  return (
    <div className="tour-player">
      <div className="tour-screen">
        <div className="tour-film" ref={frame}>
          {player === "local" ? (
            <video
              key={at + "-" + replay}
              controls
              playsInline
              autoPlay
              aria-label="Yakusoku product walkthrough"
              src={local}
              onError={() => setFailed(true)}
              onTimeUpdate={event => setLocalTime(Math.floor(event.currentTarget.currentTime))}
            >
              <track kind="captions" src="/demo/captions.vtt?v=mainnet" srcLang="en" label="English" />
            </video>
          ) : player === "youtube" || start !== null ? (
            <iframe
              key={at + "-" + replay}
              title="Yakusoku product walkthrough on YouTube"
              src={`https://www.youtube-nocookie.com/embed/${film}?rel=0&playsinline=1&autoplay=1&start=${at}`}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          ) : (
            <a className="tour-poster" href="/demo?t=0" aria-label="Play the Yakusoku walkthrough" onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              setPlayer("youtube");
            }}>
              <img src="/demo/cover.jpg" width={1920} height={1080} alt="" fetchPriority="high" />
              <span><Play fill="currentColor" aria-hidden /></span>
            </a>
          )}
        </div>
        <div className="tour-actions">
          <a href={youtube} target="_blank" rel="noopener noreferrer">
            Watch on YouTube <ArrowUpRight aria-hidden />
          </a>
          {player === "local" ? (
            <button type="button" onClick={() => { setPlayer("youtube"); setFailed(false); }}>Use YouTube player</button>
          ) : (
            <a href={local} onClick={event => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              setLocalTime(at);
              setPlayer("local");
            }}>Play locally</a>
          )}
          <a href="#demo-live">Mainnet receipts <ArrowDown aria-hidden /></a>
        </div>
        {failed && (
          <p role="status">This browser couldn’t play the recording. <a href="/docs">Follow the illustrated guide</a>.</p>
        )}
      </div>
      <nav aria-label="Video chapters" ref={chapterList}>
        {chapters.map(([seconds, name], i) => (
          <Link
            key={seconds}
            href={`/demo?t=${seconds}`}
            scroll={false}
            prefetch={false}
            aria-current={selected === i ? "step" : undefined}
            onNavigate={() => {
              // Replaying the selected chapter has no URL change, so restart it here.
              if (start === seconds) setReplay(n => n + 1);
              setFailed(false);
              frame.current?.scrollIntoView({ block: "nearest" });
            }}
          >
            <span>{clock(seconds)}</span>
            {name}
            {selected === i && <Play aria-hidden size={14} />}
          </Link>
        ))}
      </nav>
    </div>
  );
}
