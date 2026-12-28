"use client";

import { useEffect, useRef, useState } from "react";

import { reducedMotion } from "@/lib/spring";

/** The scan of ponsfamily.com as a log, from the same report the score panel shows. */
const TABS: { name: string; rows: [string, string][] }[] = [
  {
    name: "Link",
    rows: [
      ["target", "ponsfamily.com"],
      ["kind", "website"],
      ["opened", "in a sandboxed browser"],
    ],
  },
  {
    name: "Checks",
    rows: [
      ["pages", "40 opened, 1 broken"],
      ["wallet", "asks to connect"],
      ["google", "not offered"],
      ["signed", "nothing"],
    ],
  },
  {
    name: "Report",
    rows: [
      ["score", "71 / 100"],
      ["verdict", "likely real"],
      ["coverage", "60%"],
      ["confidence", "56%"],
    ],
  },
];
const length = (tab: number) => TABS[tab].rows.reduce((n, [k, v]) => n + k.length + v.length, 0);

/** Types itself out, tab after tab, until the visitor picks one. */
export function ScanLog() {
  const root = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState(2);
  const [shown, setShown] = useState(Infinity);
  const [auto, setAuto] = useState(false);

  useEffect(() => {
    if (reducedMotion() || !root.current) return;
    let started = false;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting && !started) {
        started = true;
        setTab(0);
        setShown(0);
      }
      setAuto(e.isIntersecting);
    });
    io.observe(root.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!auto) return;
    const done = shown >= length(tab);
    const id = setTimeout(
      () => {
        if (!done) return setShown((n) => n + 1);
        setTab((t) => (t + 1) % TABS.length);
        setShown(0);
      },
      done ? 2600 : 26,
    );
    return () => clearTimeout(id);
  }, [auto, shown, tab]);

  const spans = TABS[tab].rows.map(([k, v], i, rows) => {
    const before = rows.slice(0, i).reduce((n, [a, b]) => n + a.length + b.length, 0);
    const left = Math.max(0, shown - before);
    return { k, v, key: k.slice(0, left), value: v.slice(0, Math.max(0, left - k.length)), live: left > 0 && left <= k.length + v.length };
  });

  return (
    <div ref={root} className="hm-log dark" role="group" aria-label="Example scan of ponsfamily.com">
      <div className="hm-log-tabs">
        {TABS.map((t, i) => (
          <button
            key={t.name}
            type="button"
            className="pill"
            aria-pressed={i === tab}
            onClick={() => {
              setAuto(false);
              setTab(i);
              setShown(Infinity);
            }}
          >
            {t.name}
          </button>
        ))}
      </div>
      <dl>
        {spans.map((s) => (
          <div key={s.k} data-live={s.live || undefined}>
            <dt aria-label={s.k}>{s.key}</dt>
            <dd aria-label={s.v}>{s.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
