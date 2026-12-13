"use client";

import { useRef, useState } from "react";
import { Play } from "lucide-react";

const chapters = [
  [0, "Meet Yakusoku"],
  [22, "The team budget"],
  [35, "Payroll and AI allowances"],
  [55, "Kojo’s payment"],
  [81, "Token supply and trading"],
  [115, "Volunteer rewards"],
  [129, "A community vote"],
] as const;

export function Walkthrough() {
  const video = useRef<HTMLVideoElement>(null);
  const [current, setCurrent] = useState(0);
  const [failed, setFailed] = useState(false);
  function jump(time: number) {
    const player = video.current;
    if (!player) return;
    player.currentTime = time;
    player.scrollIntoView({ block: "nearest" });
    void player.play().catch(() => player.focus());
  }

  return (
    <div className="tour-player">
      <video
        ref={video}
        controls
        playsInline
        preload="metadata"
        poster="/demo/cover.jpg"
        aria-label="Yakusoku product walkthrough"
        src="/demo/yakusoku.mp4"
        onError={() => setFailed(true)}
        onTimeUpdate={(event) => {
          const time = event.currentTarget.currentTime;
          setCurrent(chapters.findLastIndex(([start]) => time >= start));
        }}
      >
        <track kind="captions" src="/demo/captions.vtt" srcLang="en" label="English" default />
      </video>
      {failed ? (
        <p role="status">This browser couldn’t play the recording. <a href="/docs">Follow the illustrated guide</a>.</p>
      ) : (
        <nav aria-label="Video chapters">
          {chapters.map(([start, name], i) => (
            <button key={start} onClick={() => jump(start)} aria-current={current === i ? "step" : undefined}>
              <span>{Math.floor(start / 60)}:{String(start % 60).padStart(2, "0")}</span>
              {name}
              {current === i && <Play aria-hidden size={14} />}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
