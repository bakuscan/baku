"use client";

import { useSyncExternalStore } from "react";

function format(iso: string, now: number) {
  const s = (now - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString("en-US", { dateStyle: "medium" });
}

const subscribe = (cb: () => void) => {
  const t = setInterval(cb, 60_000);
  return () => clearInterval(t);
};

/** Relative time computed in the browser; the server renders an absolute date. */
export function RelativeTime({ iso }: { iso: string }) {
  const label = useSyncExternalStore(
    subscribe,
    () => format(iso, Math.floor(Date.now() / 60_000) * 60_000),
    () => new Date(iso).toLocaleDateString("en-US", { dateStyle: "medium" }),
  );
  return <time dateTime={iso}>{label}</time>;
}
