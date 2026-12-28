"use client";

/* eslint-disable @next/next/no-img-element -- static brand mark */
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { BadgeCheck, FileCode2, GitBranch, Globe, KeyRound, Link2, Network, ScanSearch, Wallet, Waves, type LucideIcon } from "lucide-react";

import { reducedMotion } from "@/lib/spring";

/** The six checks on the orbit, clockwise from the upper right. Angles in degrees, 0 = three o'clock. */
const CHECKS: { title: string; line: string; icon: LucideIcon; angle: number }[] = [
  { title: "Every page", line: "Opened and clicked", icon: Globe, angle: -58 },
  { title: "Connect wallet", line: "Tested with a test wallet", icon: Wallet, angle: 0 },
  { title: "Google sign-in", line: "Followed to Google", icon: KeyRound, angle: 58 },
  { title: "Contract", line: "Owner powers, honeypot", icon: FileCode2, angle: 122 },
  { title: "Liquidity & holders", line: "Locks, concentration", icon: Waves, angle: 180 },
  { title: "Code & deployer", line: "GitHub, past launches", icon: GitBranch, angle: 238 },
];

const STAGES: { id: string; title: string; line: string; icon: LucideIcon | null; ms: number }[] = [
  { id: "link", title: "Your link", line: "Site, X, GitHub or contract", icon: Link2, ms: 2200 },
  { id: "discover", title: "Discover", line: "Finds everything linked to it", icon: Network, ms: 2400 },
  { id: "checks", title: "Six checks", line: "All of them run at once", icon: ScanSearch, ms: 3600 },
  { id: "claude", title: "Claude", line: "Reads the claims, writes the summary", icon: null, ms: 2800 },
  { id: "report", title: "Report", line: "Verdict, score out of 100, evidence", icon: BadgeCheck, ms: 3400 },
];

const point = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180;
  // Rounded so the server and the browser print the same path.
  return `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;
};

function StageIcon({ icon: Icon, size }: { icon: LucideIcon | null; size: number }) {
  return Icon ? <Icon size={size} aria-hidden /> : <img src="/brand/claude.svg" alt="" width={size} height={size} />;
}

/**
 * The scan as a wheel. The orb holds the current stage; a link flows out along the
 * spokes to every check at once, and the evidence flows back in to become the report.
 * It plays by itself while on screen, until the visitor picks a stage.
 */
export function FlowDiagram({ children }: { children?: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [stage, setStage] = useState(2);
  const [playing, setPlaying] = useState(false);
  const picked = useRef(false);

  useEffect(() => {
    const el = root.current;
    if (!el || reducedMotion()) return;
    let seen = false;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (picked.current) return;
        if (entry.isIntersecting && !seen) {
          seen = true;
          setStage(0);
        }
        setPlaying(entry.isIntersecting);
      },
      { threshold: 0.35 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    const id = setTimeout(() => setStage((s) => (s + 1) % STAGES.length), STAGES[stage].ms);
    return () => clearTimeout(id);
  }, [playing, stage]);

  const pick = (i: number) => {
    picked.current = true;
    setPlaying(false);
    setStage(i);
  };

  return (
    <div ref={root} className="hm-cycle">
      <div className="hm-cycle-text">
        {children}
        <ol className="hm-steps">
          {STAGES.map((s, i) => (
            <li key={s.id}>
              <button type="button" className="hm-step" aria-current={i === stage ? "step" : undefined} onClick={() => pick(i)}>
                <StageIcon icon={s.icon} size={20} />
                <span>
                  <strong>{s.title}</strong>
                  <span>{s.line}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div className="hm-wheel-box">
        <div className="hm-wheel" data-stage={STAGES[stage].id}>
          <svg viewBox="-120 -120 240 240" aria-hidden className="hm-wheel-lines">
            <circle r="100" className="hm-orbit" />
            <circle r="100" className="hm-orbit-run" pathLength={100} />
            {CHECKS.map((c) => {
              const d = `M${point(c.angle, 50)} L${point(c.angle, 82)}`;
              return (
                <g key={c.title}>
                  <path d={d} className="hm-spoke" />
                  <path d={d} className="hm-spoke-run" pathLength={100} />
                </g>
              );
            })}
            <circle r="50" className="hm-orb-track" />
            <circle
              r="50"
              className="hm-orb-progress"
              pathLength={100}
              transform="rotate(-90)"
              style={{ strokeDashoffset: 100 - ((stage + 1) / STAGES.length) * 100 }}
            />
          </svg>

          <div className="hm-orb dark" aria-hidden>
            <div key={stage} className="hm-orb-in">
              <StageIcon icon={STAGES[stage].icon} size={34} />
              <strong>{STAGES[stage].title}</strong>
            </div>
          </div>

          <ul aria-label="The six checks">
            {CHECKS.map((c, i) => (
              <li
                key={c.title}
                className="hm-sat"
                data-side={Math.cos((c.angle * Math.PI) / 180) > 0 ? "right" : "left"}
                data-row={Math.abs(Math.sin((c.angle * Math.PI) / 180)) < 0.1 ? "mid" : c.angle < 0 || c.angle > 180 ? "top" : "bottom"}
                style={{ "--a": `${c.angle}deg`, "--i": i } as CSSProperties}
              >
                <span className="hm-puck">
                  <c.icon size={24} aria-hidden />
                </span>
                <span className="hm-sat-text">
                  <strong>{c.title}</strong>
                  <span>{c.line}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
