"use client";
/* eslint-disable @next/next/no-img-element -- static product screenshots and chain logos from /public */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { BRAND } from "@/lib/brand";
import { CHAINS } from "@/lib/chains/registry";
import { PLANS } from "@/lib/config/plans";
import { CATEGORIES } from "@/lib/scoring/methodology";
import { classifyTarget } from "@/lib/targets/classify";
import { TOKEN } from "@/lib/token";
import { X_HANDLE } from "@/lib/x-handle";

const I = {
  up: <path d="M12 20V4.5M5.5 11 12 4.5 18.5 11" />,
  search: <><circle cx="11" cy="11" r="6.5" /><path d="m16 16 4.5 4.5" /></>,
  check: <path d="m3.5 8.5 3 3 6-7" />,
  globe: <><circle cx="12" cy="12" r="8.5" /><path d="M3.5 12h17M12 3.5c2.5 2.6 3.6 5.4 3.6 8.5s-1.1 5.9-3.6 8.5c-2.5-2.6-3.6-5.4-3.6-8.5S9.5 6.1 12 3.5z" /></>,
  wallet: <><rect x="3.5" y="6.5" width="17" height="12" rx="2.5" /><path d="M16 12.5h2M3.5 9.5h17" /></>,
  code: <><path d="M14 3.5H7.5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h9a2 2 0 0 0 2-2V8z" /><path d="m10 12-2 2 2 2M14 12l2 2-2 2" /></>,
  waves: <path d="M3.5 9c2-2 4-2 6 0s4 2 6 0 3-1.5 5 0M3.5 15c2-2 4-2 6 0s4 2 6 0 3-1.5 5 0" />,
  user: <><circle cx="12" cy="8.5" r="3.5" /><path d="M5 20c1-3.6 3.8-5.5 7-5.5s6 1.9 7 5.5" /></>,
  branch: <><circle cx="7" cy="5.5" r="2" /><circle cx="7" cy="18.5" r="2" /><circle cx="17" cy="8.5" r="2" /><path d="M7 7.5v9M17 10.5c0 4-10 2-10 6" /></>,
  at: <><circle cx="12" cy="12" r="3.5" /><path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.4 6.8" /></>,
  quote: <path d="M5 17.5v-4.5a5 5 0 0 1 5-5M14 17.5v-4.5a5 5 0 0 1 5-5" />,
};
const Svg = ({ d, className, sw = 1.7, box = 24 }: { d: React.ReactNode; className?: string; sw?: number; box?: number }) => (
  <svg viewBox={`0 0 ${box} ${box}`} fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={className}>{d}</svg>
);
const GhMark = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.72.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.68 0-1.26.45-2.28 1.18-3.08-.12-.29-.51-1.46.11-3.04 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.62 1.58.23 2.75.11 3.04.74.8 1.18 1.82 1.18 3.08 0 4.41-2.69 5.38-5.25 5.67.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" /></svg>
);
const XMark = () => (
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" /></svg>
);

/** Each check and one finding it really prints in a report. */
const CHECKS: [string, string, string, React.ReactNode][] = [
  ["Website", "Opens up to 40 pages in a sandboxed browser and clicks through them: broken links, dead buttons, script errors, placeholder copy, missing security headers.", "Placeholder or empty content", I.globe],
  ["Connect wallet", "Connects an empty test wallet and records what the site asks for. Every signature and transaction is refused.", "Asks for a transaction right after connecting", I.wallet],
  ["Contract", "Owner powers like mint, pause and blacklist, taxes that can change, honeypot simulation, verified source. Mint and freeze authority on Solana.", "Mint authority is not revoked", I.code],
  ["Liquidity & holders", "Pool depth, LP lock and how concentrated the supply is once pools and burn addresses are left out.", "Liquidity is not locked", I.waves],
  ["Developer wallets", "Deployer holdings and sells, other tokens they launched, where the gas came from, first-block buyers.", "Deployer sold most of their supply", I.user],
  ["GitHub", "Commit rhythm, contributors, releases, CI, tests and known vulnerabilities in npm dependencies.", "Site says active development, code is stale", I.branch],
  ["X account", "Account age, posting rhythm, engagement and reply patterns, through the official API.", "Account is weeks old", I.at],
  ["Claims", "Audits, listings, holder counts and launches compared with independent sources. Contradictions are flagged.", "Claims an audit nobody published", I.quote],
];

const STEPS: [string, string][] = [
  ["Paste", "A website, a contract address, a GitHub repo, an X handle or a $TICKER. Any one is enough."],
  ["Find the rest", "The scan follows links between the site, accounts, code and contracts and builds one picture of the project."],
  ["Test everything", "Each part gets its own checks, and what the project claims is compared with what independent sources say."],
  ["Read the report", "A score out of 100, how much could be checked, and every finding with a link to its evidence. Usually one to four minutes."],
];

const FINDINGS: [string, "high" | "med" | "ok", string][] = [
  ["Liquidity is not locked", "high", "Liquidity & holders"],
  ["Asks for an unlimited token approval on connect", "high", "Connect wallet"],
  ["Owner can change the sell tax", "high", "Contract"],
  ["Last commit was seven months ago", "med", "GitHub"],
  ["Top ten wallets hold 61% of supply", "med", "Liquidity & holders"],
  ["Claims a listing that does not exist", "high", "Claims"],
  ["Contract source is verified", "ok", "Contract"],
  ["Security headers are in place", "ok", "Website"],
];

const FAQ: [string, string][] = [
  ["Is this investment advice?", "No. Scores and verdicts are indicators built from the evidence that could be collected, not a promise that a project is safe."],
  ["Is it safe to let the scan connect a wallet to a site?", "Yes. It uses a test wallet with no funds inside a sandboxed browser, and it refuses every signature and transaction."],
  ["Why do I sign in with my wallet?", "Your wallet is your account. You sign one short message to prove it is yours. It is free and sends no transaction."],
  ["Is this a smart contract audit?", "No. Automated checks catch common red flags but do not replace a formal audit by a security firm."],
  ["What if some data is missing?", "Missing data never counts against a project. It lowers coverage instead, and the report lists what could not be checked. With too little data the verdict is UNCLEAR, not a guess."],
  ["Can my AI agent use it?", "Yes. It speaks MCP: create a key in the app and connect Claude, Cursor or any MCP client. Your agent can start scans and read the reports before it buys anything."],
  ["Does an AI decide the score?", "No. If an AI model is connected it writes summaries and picks out claims. The score comes only from the checks."],
];

const usd = (n: number | null) => (n === null ? "Custom" : `$${n}`);
const count = (n: number | null) => (n === null ? "Unlimited" : String(n));

export function Landing() {
  const root = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [qa, setQa] = useState<number | null>(0);
  const [copied, setCopied] = useState(false);
  const check = target.trim() ? classifyTarget(target.trim()) : null;
  const chains = CHAINS;
  const cats = [...CATEGORIES].sort((a, b) => b.weight - a.weight);
  const topWeight = cats[0]?.weight ?? 1;

  const scan = (e?: React.FormEvent) => {
    e?.preventDefault();
    const v = target.trim();
    if (check?.ok) router.push(`/scan?target=${encodeURIComponent(v)}`);
    else document.getElementById("cx-target")?.focus();
  };

  useEffect(() => {
    const el = root.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    el.classList.add("motion");
    let cleanup = () => {};
    (async () => {
      const [{ gsap }, { ScrollTrigger }, { default: Lenis }] = await Promise.all([import("gsap"), import("gsap/ScrollTrigger"), import("lenis")]);
      gsap.registerPlugin(ScrollTrigger);
      const lenis = new Lenis({ lerp: 0.1 });
      lenis.on("scroll", ScrollTrigger.update);
      const tick = (t: number) => lenis.raf(t * 1000);
      gsap.ticker.add(tick);
      gsap.ticker.lagSmoothing(0);
      const ctx = gsap.context(() => {
        const onScreen = (s: Element) => { s.classList.add("is-off"); ScrollTrigger.create({ trigger: s, start: "top bottom", end: "bottom top", onToggle: (st) => s.classList.toggle("is-off", !st.isActive) }); };
        const reveals = gsap.utils.toArray<HTMLElement>("[data-reveal]");
        gsap.set(reveals, { y: 34, opacity: 0 });
        ScrollTrigger.batch(reveals, { start: "top 90%", once: true, onEnter: (b) => gsap.to(b, { y: 0, opacity: 1, duration: 1.1, ease: "power3.out", stagger: 0.08, clearProps: "transform" }) });

        const hero = el.querySelector(".hero"), stage = el.querySelector(".stage");
        if (hero && stage) { gsap.to(stage, { "--p": 1, ease: "power2.out", scrollTrigger: { trigger: hero, start: "top top", end: "bottom bottom", scrub: 0.5 } }); onScreen(hero); }

        const field = el.querySelector<HTMLElement>(".mf-field"), text = field?.querySelector<HTMLElement>(".mf-text");
        if (field && text) {
          const lens = document.createElement("div"); lens.className = "lens"; lens.setAttribute("aria-hidden", "true");
          const copy = text.cloneNode(true) as HTMLElement; copy.classList.add("lens-copy");
          const glass = document.createElement("span"); glass.className = "lens-glass";
          lens.append(copy, glass); field.append(lens);
          const K = 1.3; let W = 0, H = 0, R = 0;
          const lx = gsap.quickSetter(lens, "x", "px"), ly = gsap.quickSetter(lens, "y", "px"), cx = gsap.quickSetter(copy, "x", "px"), cy = gsap.quickSetter(copy, "y", "px");
          gsap.set(copy, { scale: K, transformOrigin: "0 0" });
          const measure = () => { W = text.offsetWidth; H = text.offsetHeight; R = lens.offsetWidth / 2; copy.style.width = W + "px"; };
          const place = (t: number) => { const x = R + 4 + (W - 2 * R - 8) * (0.5 - 0.5 * Math.cos(3 * Math.PI * t)) - R; const y = H * (0.06 + 0.88 * t) - R; lx(x); ly(y); cx(R - K * (R + x)); cy(R - K * (R + y)); };
          measure(); place(0);
          ScrollTrigger.create({ trigger: field, start: "top 72%", end: "bottom 28%", onUpdate: (s) => place(s.progress), onRefresh: (s) => { measure(); place(s.progress); } });
        }

        const grid = el.querySelector<HTMLElement>(".tiles");
        const tiles = grid ? Array.from(grid.querySelectorAll<HTMLElement>(".tile")) : [];
        if (grid && tiles.length) {
          const light = document.createElement("span"); light.className = "light"; light.setAttribute("aria-hidden", "true"); grid.prepend(light);
          const lit = tiles.map((t) => { const s = document.createElement("span"); s.className = "lit"; s.setAttribute("aria-hidden", "true"); t.append(s); return gsap.quickSetter(s, "opacity"); });
          const lx = gsap.quickSetter(light, "x", "px"), ly = gsap.quickSetter(light, "y", "px");
          let W = 0, H = 0, reach = 1, C: number[][] = [];
          const measure = () => { W = grid.offsetWidth; H = grid.offsetHeight; reach = light.offsetWidth * 0.42; C = tiles.map((t) => [t.offsetLeft + t.offsetWidth / 2, t.offsetTop + t.offsetHeight / 2]); };
          const place = (t: number) => { const wide = W > 760; const x = wide ? W * (-0.08 + 1.16 * t) : W * (0.5 + 0.34 * Math.sin(t * Math.PI * 4)); const y = wide ? H * (0.5 + 0.38 * Math.sin(2 * Math.PI * t)) : H * (-0.04 + 1.08 * t); lx(x); ly(y); C.forEach((c, i) => lit[i](Math.max(0, 1 - Math.hypot(c[0] - x, c[1] - y) / reach))); };
          ScrollTrigger.create({ trigger: grid, start: "top 85%", end: "bottom 15%", onUpdate: (s) => place(s.progress), onRefresh: (s) => { measure(); place(s.progress); } });
        }

        const list = el.querySelector(".steps");
        if (list) {
          list.querySelectorAll(".step").forEach((s) => ScrollTrigger.create({ trigger: s, start: "top 62%", end: "max", onToggle: (st) => s.classList.toggle("on", st.isActive) }));
          gsap.fromTo(list, { "--run": 0 }, { "--run": 1, ease: "none", scrollTrigger: { trigger: list, start: "top 62%", end: "bottom 62%", scrub: true } });
        }

        const chart = el.querySelector("[data-chart]");
        if (chart) {
          const fills = Array.from(chart.querySelectorAll<HTMLElement>(".bar")).map((b) => [b.querySelector(".bar-fill"), parseFloat(getComputedStyle(b).getPropertyValue("--v")) || 0] as const).filter((x) => x[0]);
          fills.forEach(([f]) => gsap.set(f, { "--f": 0 }));
          ScrollTrigger.create({ trigger: chart, start: "top 80%", once: true, onEnter: () => fills.forEach(([f, v], i) => gsap.to(f, { "--f": v, duration: 1.4 + v * 0.8, ease: "power3.inOut", delay: i * 0.1 })) });
          const fig = el.querySelector<HTMLElement>("[data-count]");
          if (fig) { const o = { n: 0 }; ScrollTrigger.create({ trigger: fig, start: "top 85%", once: true, onEnter: () => gsap.to(o, { n: Number(fig.dataset.count), duration: 1.8, ease: "power3.out", onUpdate: () => { fig.firstChild!.textContent = String(Math.round(o.n)); } }) }); }
        }

        const shots = gsap.utils.toArray<HTMLElement>(".shot");
        shots.forEach((shot, i) => {
          const win = shot.querySelector(".win"), img = shot.querySelector("img"), cap = shot.querySelector("figcaption");
          // A paused timeline played from onEnter: a refresh (lazy images loading) can't rewind it halfway.
          gsap.set(win, { y: 70, opacity: 0, rotate: i % 2 ? 1.5 : -1.5 });
          gsap.set(img, { scale: 1.08 });
          gsap.set(cap, { y: 16, opacity: 0 });
          const tl = gsap.timeline({ paused: true });
          tl.to(win, { y: 0, opacity: 1, rotate: 0, duration: 1.2, ease: "power3.out" })
            .to(img, { scale: 1, duration: 1.6, ease: "power3.out" }, 0)
            .to(cap, { y: 0, opacity: 1, duration: 0.8, ease: "power3.out" }, 0.45);
          ScrollTrigger.create({ trigger: shot, start: "top 88%", once: true, onEnter: () => { tl.play(); } });
          gsap.to(shot, { yPercent: i === 1 ? -10 : -4, ease: "none", scrollTrigger: { trigger: shot, start: "top bottom", end: "bottom top", scrub: true } });
        });

        const demo = el.querySelector(".demo"), drop = demo?.querySelector(".drop");
        if (demo && drop) gsap.fromTo(drop, { xPercent: 18 }, { xPercent: 0, ease: "none", scrollTrigger: { trigger: demo, start: "top bottom", end: "center 60%", scrub: true } });

        const chainEls = gsap.utils.toArray<HTMLElement>(".chain");
        gsap.set(chainEls, { y: 40, opacity: 0 });
        ScrollTrigger.batch(chainEls, { start: "top 95%", once: true, onEnter: (b) => gsap.to(b, { y: 0, opacity: 1, duration: 0.9, ease: "power3.out", stagger: 0.06 }) });

        const mark = el.querySelector(".wordmark"), foot = el.querySelector(".site-foot");
        if (mark && foot) gsap.fromTo(mark, { yPercent: 30 }, { yPercent: 0, ease: "none", scrollTrigger: { trigger: foot, start: "top bottom", end: "bottom bottom", scrub: true } });
      }, el);
      // Trigger positions depend on layout: refresh once fonts and lazy images have settled.
      let t0 = 0;
      const refresh = () => { clearTimeout(t0); t0 = window.setTimeout(() => ScrollTrigger.refresh(), 120); };
      document.fonts?.ready.then(refresh);
      el.querySelectorAll("img").forEach((img) => { if (!img.complete) img.addEventListener("load", refresh, { once: true }); });
      window.addEventListener("load", refresh);
      el.querySelectorAll<HTMLAnchorElement>('a[href^="#"]').forEach((a) => a.addEventListener("click", (e) => { const t = document.getElementById(a.getAttribute("href")!.slice(1)); if (!t) return; e.preventDefault(); lenis.scrollTo(t, { duration: 1.4 }); setOpen(false); }));
      cleanup = () => { window.removeEventListener("load", refresh); ctx.revert(); gsap.ticker.remove(tick); lenis.destroy(); };
    })();
    return () => cleanup();
  }, []);

  const copyCa = async () => { try { await navigator.clipboard.writeText(TOKEN.address); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch { /* user can select the text */ } };
  const name = BRAND.name;

  return (
    <div className="cx" ref={root}>
      <header className={`site-head${open ? " is-open" : ""}`}>
        <div className="head-bar">
          <Link className="brand" href="/" aria-label={`${name}, home`}><img className="brand-logo" src="/brand/logo-mark.png" alt="" width="34" height="34" /><span className="brand-name">{name.toLowerCase()}</span></Link>
          <nav className="nav" id="cx-nav" aria-label="Main">
            <a className="lnk" href="#checks">Checks</a>
            <a className="lnk" href="#how">How it works</a>
            <a className="lnk" href="#score">Score</a>
            <a className="lnk" href="#plans">Plans</a>
            <a className="lnk" href="#faq">FAQ</a>
          </nav>
          <div className="head-social">
            {X_HANDLE
              ? <a className="ico-btn glass head-x" href={`https://x.com/${X_HANDLE}`} target="_blank" rel="noopener noreferrer" aria-label={`@${X_HANDLE} on X`} title={`@${X_HANDLE} on X`}><XMark /></a>
              : <span className="ico-btn glass head-x off" aria-label="X, coming soon" title="X, coming soon"><XMark /></span>}
            {BRAND.githubUrl
              ? <a className="ico-btn glass head-x" href={BRAND.githubUrl} target="_blank" rel="noopener noreferrer" aria-label="GitHub" title="GitHub"><GhMark /></a>
              : <span className="ico-btn glass head-x off" aria-label="GitHub, coming soon" title="GitHub, coming soon"><GhMark /></span>}
          </div>
          <Link className="btn glass btn--hot head-cta" href="/dashboard">Launch app</Link>
          <button className="menu-btn ico-btn glass" type="button" aria-expanded={open} aria-controls="cx-nav" aria-label={open ? "Close menu" : "Open menu"} onClick={() => setOpen(!open)}><span className="bars" /></button>
        </div>
      </header>

      <main>
        <section id="hero" className="hero">
          <div className="hero-pin">
            <div className="stage">
              <div className="hero-slab slab slab--lit" aria-hidden="true"><span className="grid-lines" /><span className="sheen" /></div>
              <div className="hero-ctl">
                <a className="ico-btn glass" href="#scan" aria-label="Start a scan"><span className="orbit" aria-hidden="true" /><Svg d={I.search} /></a>
                <a className="btn glass" href="#scan">Scan a project</a>
              </div>
            </div>
            <div className="hero-copy">
              <h1>{BRAND.tagline}</h1>
              <p className="hero-sub">Paste a site, a contract, a GitHub repo, an X handle or a $TICKER. {name} opens it, tests it, and scores the evidence, so you see what holds up before you buy.</p>
              <ul className="hero-chips">
                <li className="chip glass"><Svg d={I.check} box={16} sw={1.6} />{chains.length} chains</li>
                <li className="chip glass"><Svg d={I.check} box={16} sw={1.6} />Evidence on every finding</li>
                <li className="chip glass"><Svg d={I.check} box={16} sw={1.6} />No email, no gas</li>
              </ul>
            </div>
          </div>
        </section>


        <section id="checks" className="services">
          <div className="slab slab--deep">
            <div className="sec-head">
              <h2 data-reveal>Eight checks, one report.</h2>
              <p className="lead" data-reveal>Each part of a project gets tested on its own. Under each check is a finding it really prints when something is off.</p>
            </div>
            <div className="tiles">
              {CHECKS.map(([t, d, f, ic]) => (
                <article key={t} className="tile glass">
                  <Svg d={ic} className="ic" />
                  <h3>{t}</h3>
                  <p>{d}</p>
                  <span className="finding">&ldquo;{f}&rdquo;</span>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section id="how" className="process">
          <div className="wrap process-grid">
            <div className="process-head">
              <h2 data-reveal>From link to proof.</h2>
              <p className="lead" data-reveal>Four steps, and you only do the first. Progress streams live, and only the stages that really run are shown.</p>
              <a className="btn glass" href="#scan" data-reveal>Try it now</a>
            </div>
            <ol className="steps">
              {STEPS.map(([t, d]) => (
                <li key={t} className="step glass"><span className="switch" aria-hidden="true"><i /></span><div><h3>{t}</h3><p>{d}</p></div></li>
              ))}
            </ol>
          </div>
        </section>

        <section id="score" className="speed">
          <div className="slab slab--deep speed-slab">
            <div className="speed-head">
              <h2 data-reveal>A score out of 100, built from eight weights.</h2>
              <div className="fig-box">
                <p className="speed-fig" data-count="100"><span>100</span><small> pts</small></p>
                <p className="fig-cap">Coverage is shown next to every score.</p>
              </div>
            </div>
            <ul className="bars" data-chart>
              {cats.map((c, i) => (
                <li key={c.id} className={`bar${i === 0 ? " bar--top" : ""}`} style={{ ["--v" as string]: (c.weight / topWeight).toFixed(4) }}>
                  <span className="bar-name">{c.label}</span>
                  <span className="bar-track"><span className="bar-fill" /></span>
                  <span className="bar-num">{c.weight} pts</span>
                </li>
              ))}
            </ul>
            <p className="speed-note">With too little data the verdict is UNCLEAR, not a guess. Missing data lowers coverage and never counts against a project. Scores are indicators, not investment advice, and automated checks are not a formal audit.</p>
          </div>
        </section>

        <section id="scan" className="demo">
          <div className="slab slab--lit demo-slab">
            <div className="demo-copy">
              <h2 data-reveal>Run a scan.</h2>
              <p className="demo-lead" data-reveal>This box is the real thing. Paste something and press the button: you sign in with your wallet, and the scan starts.</p>
            </div>
            <form className="drop" onSubmit={scan}>
              <button className="ico-btn glass drop-ico" type="submit" aria-label="Start the scan"><span className="orbit" aria-hidden="true" /><Svg d={I.search} /></button>
              <label className="drop-pill glass">
                <span className="sr-only">What to scan</span>
                <input id="cx-target" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="site.xyz, 0x…, @handle or $TICKER" autoComplete="off" spellCheck={false} aria-invalid={check ? !check.ok : undefined} />
              </label>
            </form>
            <div className="drop-meta">
              <p className={`hint${check && !check.ok ? " bad" : ""}`} aria-live="polite">
                {check ? (check.ok ? `Looks like a ${check.target.kind.replace(/_/g, " ")}. Press the search button to scan it.` : check.error) : "Try one of these:"}
              </p>
              {["vaury.xyz", "@vaury_xyz", "github.com/vaury/vaury", "$VAURY"].map((s) => (
                <button key={s} type="button" className="chip glass" onClick={() => setTarget(s)}>{s}</button>
              ))}
            </div>
            <ul className="chain-strip" aria-label="Supported chains">
              {chains.map((c) => <li key={c.id} title={c.name}><img src={`/chains/${c.id}.svg`} alt={c.name} width="28" height="28" /></li>)}
            </ul>
          </div>
        </section>



        <section id="plans" className="pricing">
          <div className="slab slab--lit pricing-slab">
            <div className="pricing-head">
              <h2 data-reveal>Free to start.</h2>
              <p className="lead" data-reveal>Sign in with a wallet and scan. Upgrade when you need more scans, PDF export or alerts.</p>
            </div>
            <div className="plans">
              {PLANS.map((p) => (
                <article key={p.id} className={`plan glass${p.id === "pro" ? " plan--main" : ""}`}>
                  <h3>{p.name}</h3>
                  <p className="plan-for">{p.tagline}</p>
                  <p className="price"><span className="price-num">{usd(p.priceMonthlyUsd)}</span>{p.priceMonthlyUsd !== null && <span className="price-per">per month</span>}</p>
                  <ul className="plan-list">
                    <li>{count(p.limits.investigationsPerMonth)} scans a month</li>
                    <li>{count(p.limits.watchlistItems)} watchlist items</li>
                    {p.features.map((f) => <li key={f}>{f}</li>)}
                  </ul>
                  <Link className="btn glass" href={p.id === "enterprise" ? "/pricing" : "/dashboard"}>{p.id === "free" ? "Start free" : p.id === "pro" ? "Choose Pro" : "Talk to us"}</Link>
                </article>
              ))}
            </div>
          </div>
        </section>


        <section id="faq" className="faq">
          <div className="wrap faq-grid">
            <div className="faq-head">
              <h2 data-reveal>Questions, answered plainly.</h2>
              <p className="lead" data-reveal>How the score is built is written down in the <Link className="lnk" href="/methodology">methodology</Link>.</p>
            </div>
            <div className="qa-list">
              {FAQ.map(([q, a], i) => (
                <div key={q} className={`qa glass${qa === i ? " is-open" : ""}`}>
                  <h3><button className="qa-q" type="button" aria-expanded={qa === i} aria-controls={`qa-${i}`} onClick={() => setQa(qa === i ? null : i)}><span className="qa-ico glass" aria-hidden="true" /><span>{q}</span></button></h3>
                  <div className="qa-a" id={`qa-${i}`} role="region"><div><p>{a}</p></div></div>
                </div>
              ))}
            </div>
          </div>
        </section>

      </main>

      <footer className="site-foot">
        <div className="foot-top">
          <p className="foot-line">{BRAND.tagline}</p>
          <nav className="foot-nav" aria-label="Footer">
            <Link className="lnk" href="/scan">Scan a project</Link>
            <Link className="lnk" href="/dashboard">Dashboard</Link>
            <Link className="lnk" href="/watchlist">Watchlist</Link>
            <Link className="lnk" href="/compare">Compare</Link>
            <Link className="lnk" href="/methodology">Methodology</Link>
            <Link className="lnk" href="/mcp">MCP</Link>
            <Link className="lnk" href="/pricing">Pricing</Link>
          </nav>
        </div>
        <div className="token glass">
          <b>{TOKEN.symbol || `$${name.toUpperCase()}`}</b>
          {TOKEN.address ? <code>{TOKEN.address}</code> : <span className="soon">Contract address coming soon, on {TOKEN.chain}</span>}
          {TOKEN.address && <button type="button" className="btn glass ghost" onClick={copyCa}>{copied ? "Copied" : "Copy CA"}</button>}
          {TOKEN.address && TOKEN.buyUrl && <a className="btn glass" href={TOKEN.buyUrl} target="_blank" rel="noopener noreferrer">Buy</a>}
        </div>
        <div className="foot-base"><span>© 2026 {name}. Indicators, not investment advice.</span><Link className="lnk" href="/privacy">Privacy</Link><Link className="lnk" href="/terms">Terms</Link></div>
        <div className="foot-mark"><span className="wordmark" style={{ ["--len" as string]: name.length }}>{name.toLowerCase()}</span></div>
      </footer>
    </div>
  );
}
