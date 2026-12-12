"use client";
import { useState } from "react";
import { saveLogo } from "./brand";
export function Logo({ network, slug, name, exists }: { network: string; slug: string; name: string; exists: boolean }) {
  const [message, set] = useState("");
  async function upload(file: File | null) {
    set("Saving…");
    try {
      let data = null;
      if (file) {
        if (file.size > 5000000 || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) throw Error();
        const img = await createImageBitmap(file);
        const c = document.createElement("canvas");
        c.width = c.height = 88;
        const side = Math.min(img.width, img.height);
        c.getContext("2d")!.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 88, 88);
        img.close();
        data = c.toDataURL("image/png");
      }
      set((await saveLogo(network, slug, data)) ?? "Saved");
    } catch {
      set("Couldn’t save. Try a PNG, JPEG or WebP under 5 MB.");
    }
  }
  return (
    <div className="flex items-center gap-3 text-xs mb-3">
      <label className="cursor-pointer text-blue hover:underline focus-within:underline">
        {exists ? "Change" : "Upload"} logo
        <input
          type="file"
          aria-label={"Logo for " + name}
          className="sr-only"
          accept="image/png,image/jpeg,image/webp"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = "";
          }}
        />
      </label>
      {exists && <button type="button" onClick={() => upload(null)}>Remove</button>}
      <span role="status">{message}</span>
    </div>
  );
}
