"use client";

import { useState } from "react";
import { Check, Send } from "lucide-react";
import type { Place } from "@/types/places";
import { track } from "@/lib/analytics";
import { placeUrl } from "@/lib/contact";
import { tryNavigatorShare } from "@/lib/native-share";
import { placeTypeLabel } from "@/lib/place-type";

const MAX_SHARED = 3;
const TITLE = "מקומות ששמרתי ב-GiveMyTime";

function listMessage(places: Place[]): string {
  const rows = places.map((p) => {
    const type = placeTypeLabel(p);
    return `${p.name}${type ? ` (${type})` : ""}\n${placeUrl(p.id)}`;
  });
  return [`${TITLE}:`, ...rows].join("\n\n");
}

/** Phones and tablets get the system share sheet; computers (or no sheet) open WhatsApp. */
async function send(places: Place[]) {
  const text = listMessage(places);
  if (window.matchMedia?.("(pointer: coarse)").matches) {
    const outcome = await tryNavigatorShare({ title: TITLE, text });
    if (outcome === "aborted") return;
    if (outcome === "shared") {
      track("share_list", { count: places.length }, null);
      return;
    }
  }
  track("share_list", { count: places.length }, null);
  const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
  const win = window.open(url, "_blank");
  if (win) win.opener = null;
  else window.location.href = url;
}

/** "Send my saved places" button. With more than three saved, she first picks up to three. */
export function ShareSavedList({ places }: { places: Place[] }) {
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const needsPick = places.length > MAX_SHARED;
  const chosen = needsPick ? places.filter((p) => picked.includes(p.id)) : places;

  const toggle = (id: string) =>
    setPicked((prev) => {
      // Drop picks that are no longer saved before counting.
      const current = prev.filter((x) => places.some((p) => p.id === x));
      if (current.includes(id)) return current.filter((x) => x !== id);
      return current.length < MAX_SHARED ? [...current, id] : current;
    });

  const buttonClass = "font-hebrew flex w-full items-center justify-center gap-2 disabled:opacity-50";
  const buttonStyle = { minHeight: 44, borderRadius: 12, border: 0, background: "#1F5BB5", color: "#fff", fontSize: 14, fontWeight: 800, cursor: "pointer" } as const;

  if (needsPick && !picking) {
    return (
      <button type="button" className={buttonClass} style={{ ...buttonStyle, marginBottom: 14 }} onClick={() => setPicking(true)}>
        <Send style={{ width: 16, height: 16 }} />
        שליחת הרשימה בוואטסאפ
      </button>
    );
  }

  return (
    <div style={{ marginBottom: 14 }}>
      {needsPick && (
        <div style={{ background: "#fff", border: "1px solid #E5E9F0", borderRadius: 12, padding: "10px 12px", marginBottom: 8 }}>
          <div className="flex items-center justify-between gap-2">
            <span className="font-hebrew" style={{ fontSize: 13, fontWeight: 800, color: "#0F1A2E" }}>
              בחרו עד {MAX_SHARED} מקומות ({chosen.length}/{MAX_SHARED})
            </span>
            <button type="button" className="font-hebrew" onClick={() => setPicking(false)}
              style={{ minHeight: 44, minWidth: 44, border: 0, background: "none", color: "#1F5BB5", fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
              ביטול
            </button>
          </div>
          {places.map((p) => {
            const on = chosen.some((c) => c.id === p.id);
            const full = !on && chosen.length >= MAX_SHARED;
            return (
              <button key={p.id} type="button" role="checkbox" aria-checked={on} disabled={full} onClick={() => toggle(p.id)}
                className="font-hebrew flex w-full items-center gap-2 text-start disabled:opacity-40"
                style={{ minHeight: 44, border: 0, background: "none", fontSize: 14, color: "#0F1A2E", cursor: full ? "default" : "pointer" }}>
                <span className="flex shrink-0 items-center justify-center"
                  style={{ width: 20, height: 20, borderRadius: 6, border: "2px solid #1F5BB5", background: on ? "#1F5BB5" : "#fff", color: "#fff" }}>
                  {on && <Check style={{ width: 13, height: 13 }} />}
                </span>
                <span className="min-w-0 truncate">{p.name}</span>
              </button>
            );
          })}
        </div>
      )}
      <button type="button" className={buttonClass} style={buttonStyle} disabled={chosen.length === 0} onClick={() => void send(chosen)}>
        <Send style={{ width: 16, height: 16 }} />
        {needsPick ? "שליחה בוואטסאפ" : "שליחת הרשימה בוואטסאפ"}
      </button>
    </div>
  );
}
