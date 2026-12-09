"use client";

import { useState } from "react";
import { CALENDAR_TONE, EARLY, onInstagramGrid } from "@/lib/content-flow";
import { CONTENT_STATUS } from "@/lib/labels";
import type { Post } from "./content-calendar";

const key = (p: Post) => `${p.date} ${p.time}`;
const stamp = (p: Post) => `${new Date(`${p.date}T00:00:00Z`).toLocaleDateString("en-GB", { timeZone: "UTC", day: "numeric", month: "short" })} · ${p.time}`;

function CarouselIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4 drop-shadow" fill="currentColor" aria-hidden>
      <path d="M8 3h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
      <path d="M4 7v12a2 2 0 0 0 2 2h12" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}
function ReelIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4 drop-shadow" aria-hidden>
      <rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="M10 8.5v7l6-3.5-6-3.5Z" fill="currentColor" />
    </svg>
  );
}

/**
 * Instagram view: the profile grid as it will look once everything planned goes
 * live — 3 columns of 3:4 tiles, newest top-left. Posts not live yet keep their
 * status ring; the first live post carries a "Now" marker.
 */
export function ContentGrid({ posts, nowKey, onOpen }: { posts: Post[]; nowKey: string; onOpen: (id: string) => void }) {
  const [hideDrafts, setHideDrafts] = useState(false);
  const all = posts.filter(onInstagramGrid).sort((a, b) => key(b).localeCompare(key(a)));
  const shown = hideDrafts ? all.filter((p) => !EARLY.includes(p.status)) : all;
  const live = all.filter((p) => p.status === "published").length;
  const scheduled = all.filter((p) => p.status === "scheduled").length;
  const firstLive = shown.find((p) => p.status === "published" || key(p) <= nowKey)?.id;

  return (
    <section aria-label="Instagram grid" className="mx-auto flex w-full max-w-[935px] flex-col gap-3">
      <header className="flex items-center gap-4 sm:gap-8 sm:px-6">
        <span className="grid size-16 flex-none place-items-center overflow-hidden rounded-full border border-line bg-surface sm:size-24">
          {/* eslint-disable-next-line @next/next/no-img-element -- static brand asset */}
          <img src="/brand/logogram.svg" alt="" className="size-10 sm:size-14" />
        </span>
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-base font-semibold">BOEMI Botanicals</p>
          <dl className="flex gap-4 text-[13px] sm:gap-6">
            {[
              ["posts", live],
              ["scheduled", scheduled],
              ["planned", all.length - live - scheduled],
            ].map(([label, n]) => (
              <div key={label} className="flex gap-1">
                <dt className="sr-only">{label}</dt>
                <dd>
                  <b className="tabular-nums">{n}</b> {label}
                </dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted">Preview of the profile grid — Instagram posts only (Stories are not on the grid).</p>
        </div>
      </header>
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-2 text-[13px]">
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={hideDrafts} onChange={(e) => setHideDrafts(e.target.checked)} className="size-4 accent-[var(--accent)]" />
          Hide drafts
        </label>
        <span className="text-xs text-muted">Coloured ring = not live yet (status colour). Click a tile to open the post.</span>
      </div>
      <ul className="-mx-4 grid grid-cols-3 gap-0.5 sm:mx-0 sm:gap-1">
        {shown.map((p) => {
          const live = p.status === "published";
          const m = p.preview;
          return (
            <li key={p.id} className="relative">
              {p.id === firstLive && (
                <span className="absolute -top-2 left-1 z-10 rounded-full bg-fg px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-surface shadow" aria-label="Live from here">
                  Now
                </span>
              )}
              <button
                type="button"
                data-status={p.status}
                onClick={() => onOpen(p.id)}
                aria-label={`${p.title}, ${CONTENT_STATUS[p.status].label}, ${stamp(p)}`}
                className={`group relative block aspect-[3/4] w-full overflow-hidden bg-surface-2 text-left ${m ? "" : "border-2 border-dashed border-line"}`}
              >
                {m ? (
                  m.video ? (
                    <video src={`${m.src}#t=0.1`} muted playsInline preload="metadata" aria-hidden className="size-full object-cover" />
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- private file behind /api/files
                    <img src={m.src} alt="" loading="lazy" className="size-full object-cover" />
                  )
                ) : (
                  <span className="flex size-full flex-col justify-center gap-1 p-2 text-center sm:p-4">
                    <span className="line-clamp-3 text-[11px] font-semibold sm:text-sm">{p.title}</span>
                    <span className="text-[10px] text-muted sm:text-xs">{CONTENT_STATUS[p.status].label}</span>
                  </span>
                )}
                {!live && <span data-ring className={`pointer-events-none absolute inset-0 ring-4 ring-inset ${CALENDAR_TONE[p.status].ring}`} aria-hidden />}
                <span className={`absolute right-1.5 top-1.5 ${m ? "text-white" : "text-muted"}`}>{p.format === "Carousel" ? <CarouselIcon /> : p.format === "Reels" || p.format === "Video" ? <ReelIcon /> : null}</span>
                {!live && <span className="absolute bottom-1 left-1 rounded bg-black/60 px-1 text-[10px] tabular-nums text-white">{stamp(p)}</span>}
                <span className="absolute inset-0 hidden flex-col justify-end gap-0.5 bg-black/55 p-2 text-white group-hover:flex group-focus-visible:flex">
                  <span className="line-clamp-2 text-xs font-semibold">{p.title}</span>
                  <span className="text-[11px]">
                    {CONTENT_STATUS[p.status].label} · {stamp(p)}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {!shown.length && <p className="py-8 text-center text-[13px] text-muted">No Instagram posts match these filters.</p>}
    </section>
  );
}
