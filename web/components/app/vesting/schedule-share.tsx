"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { Check, Download, Link2, Share2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { clean, day, shortHash } from "@/lib/format";
import { NETWORK, type Network } from "@/lib/networks";
import { schedulePath } from "@/lib/schedule-list";
import { useOrigin } from "@/lib/use-origin";

type Props = {
  network: Network;
  project: string;
  name: string;
  id: string;
  kind: string;
  status: string;
  amount?: string;
  end?: number;
};

export function ScheduleShare(props: Props) {
  return (
    <Dialog.Root>
      <Dialog.Trigger className="pill">
        <Share2 size={16} /> Share
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="focus-shade" />
        <Dialog.Content className="focus-box">
          <div className="focus-head">
            <Dialog.Title>Share schedule</Dialog.Title>
            <Dialog.Close className="grid size-9 place-items-center" aria-label="Close">
              <X size={18} />
            </Dialog.Close>
          </div>
          <ShareCard {...props} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ShareCard({ network, project, name, id, kind, status, amount, end }: Props) {
  const url = useOrigin() + schedulePath(network, project, id);
  const [copied, setCopied] = useState<"yes" | "manual" | null>(null);
  const [image, setImage] = useState<string | null>(null);
  // Active cards describe the promise, which stays true even if the recipient
  // claims after download. The public page always reads the current position.
  const caption = end == null ? status : `Final unlock · ${day(end, { year: true })} · ${new Date(end).toISOString().slice(11, 19)} UTC`;
  useEffect(() => {
    let current = true;
    setImage(null);
    paintCard({ network, name, id, kind, amount, caption, url }).then(
      (src) => {
        if (current) setImage(src);
      },
      () => {
        if (current) setImage("");
      },
    );
    return () => {
      current = false;
    };
  }, [network, name, id, kind, amount, caption, url]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("yes");
    } catch {
      setCopied("manual");
    }
  }

  return (
    <div className="space-y-4 p-4 sm:p-6">
      {image ? (
        <img
          className="w-full rounded-[18px] border border-hairline"
          src={image}
          alt={[`${NETWORK[network].label} · ${name}`, kind, amount && `${amount} funded`, caption].filter(Boolean).join(". ")}
        />
      ) : (
        <div role="status" className="rounded-[18px] bg-sunken p-6 text-sm">
          {image === "" ? "Couldn’t create the image. You can still copy the link." : "Preparing your card…"}
        </div>
      )}
      <Dialog.Description className="text-sm text-ink-2">
        The link and QR code open the public agreement, including payment amounts and wallet details.
        {network === "devnet" && " This Devnet link only works on this local setup."}
      </Dialog.Description>
      {copied === "manual" && (
        <label className="block text-sm">
          Select and copy this public link
          <input
            className="mt-2 block w-full rounded-xl border border-hairline p-3"
            readOnly
            value={url}
            onFocus={(e) => e.target.select()}
          />
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="pill primary grow" onClick={copy} aria-live="polite">
          {copied === "yes" ? (
            <>
              <Check size={16} /> Copied
            </>
          ) : (
            <>
              <Link2 size={16} /> Copy link
            </>
          )}
        </button>
        {image && (
          <a className="pill grow" href={image} download={`yakusoku-${network}-${id}.png`}>
            <Download size={16} /> Save card
          </a>
        )}
      </div>
    </div>
  );
}

// Draw once, locally. Preview and download use the same PNG. No visitor,
// session, URL parameters, free-form descriptions or recipient labels leave the page.
async function paintCard({
  network,
  name,
  id,
  kind,
  amount,
  caption,
  url,
}: Pick<Props, "network" | "name" | "id" | "kind" | "amount"> & { caption: string; url: string }) {
  const canvas = document.createElement("canvas");
  canvas.width = 1120;
  canvas.height = 704;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas unavailable");
  const art = new Image();
  art.src = "/art/" + (kind === "Timed lock" ? "safe" : kind === "Continuous pay" ? "payroll" : "coin1") + ".webp";
  const [qr] = await Promise.all([
    import("qrcode").then((qr) => qr.toCanvas(url, { margin: 4, width: 220 })),
    art.decode().catch(() => null),
    document.fonts.ready,
  ]);
  const ink = "#161715";
  const muted = "#57564f";
  const glow = ctx.createRadialGradient(926, 178, 20, 926, 178, 570);
  glow.addColorStop(0, "#89b7ff");
  glow.addColorStop(0.55, "#e6efff");
  glow.addColorStop(1, "#f7f7f5");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (art.naturalWidth) {
    const k = 315 / Math.max(art.naturalWidth, art.naturalHeight);
    const w = k * art.naturalWidth,
      h = k * art.naturalHeight;
    ctx.drawImage(art, 902 - w / 2, 271 - h / 2, w, h);
  }
  ctx.fillStyle = "#3668e8";
  ctx.beginPath();
  ctx.roundRect(58, 52, 52, 52, 14);
  ctx.fill();
  ctx.save();
  ctx.translate(58, 52);
  ctx.scale(52 / 36, 52 / 36);
  ctx.fillStyle = "white";
  ctx.fill(new Path2D("M4 7h9.2l3.5 5.6-4.65 7.15ZM22.5 7H32L17.4 29H8Z"));
  ctx.restore();
  ctx.fillStyle = ink;
  ctx.font = "650 40px DM, sans-serif";
  ctx.fillText("Yakusoku", 124, 92);
  ctx.textAlign = "right";
  ctx.font = "500 27px Plex, monospace";
  ctx.fillText(NETWORK[network].label.toUpperCase(), 1062, 88);
  ctx.textAlign = "left";
  ctx.font = "550 36px DM, sans-serif";
  ctx.fillText(kind, 58, 214);
  ctx.font = "650 76px DM, sans-serif";
  const title = amount?.replace(/^₳\s(.+)$/, "$1 ADA") ?? caption;
  ctx.fillText(title, 54, 314, amount ? 660 : 680);
  ctx.fillStyle = muted;
  ctx.font = "500 28px Inter, sans-serif";
  if (amount) ctx.fillText("Originally funded", 58, 371);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 440, 1120, 264);
  ctx.fillStyle = ink;
  ctx.font = "600 40px DM, sans-serif";
  ctx.fillText(clean(name), 58, 517, 739);
  ctx.font = "500 30px Inter, sans-serif";
  ctx.fillText(amount ? caption : "Public agreement", 58, 577, 744);
  ctx.fillStyle = muted;
  ctx.font = "500 24px Plex, monospace";
  ctx.fillText("Scan to verify · " + shortHash(id), 58, 641);
  ctx.drawImage(qr, 851, 462);
  return canvas.toDataURL("image/png");
}
