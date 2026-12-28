/* eslint-disable @next/next/no-img-element -- real captures of the scan, served from /public as-is */
import { CircleCheck, CircleMinus } from "lucide-react";

/** The wallet test of the ponsfamily.com scan, replayed from its own captures. */
const STEPS = [
  {
    title: "Clicks Sign in",
    line: "ponsfamily.com, in a sandboxed browser.",
    src: "/screens/pons-site.jpg",
    alt: "ponsfamily.com as the scan opened it",
    // Where the next click lands, in % of the capture.
    click: { x: 94.9, y: 3.9 },
  },
  {
    title: "Continues with a wallet",
    line: "Pons also offers X, email and phone.",
    src: "/screens/pons-signin.jpg",
    alt: "The Sign in to Pons dialog with a Continue with a wallet button",
    click: { x: 50, y: 60.9 },
  },
  {
    title: "Picks the test wallet",
    line: "Pons asks to connect. Nothing signed, nothing sent.",
    src: "/screens/pons-picker.jpg",
    alt: "The Connect Wallet picker on ponsfamily.com, listing the Baku test wallet",
    click: { x: 44.6, y: 46.3 },
  },
];

const RESULTS: [string, string, boolean][] = [
  ["Connect wallet", "Asks to connect", true],
  ["Sign in with Google", "Not offered", false],
  ["Other sign-in", "X, email, phone", true],
];

export function WalletReplay() {
  return (
    <figure
      className="hm-replay"
      aria-label="Replay of the wallet test on ponsfamily.com"
    >
      <div className="hm-replay-side">
        <ol className="hm-replay-steps">
          {STEPS.map((s, i) => (
            <li key={s.title} style={{ animationDelay: `${-i * 4 * 2}s` }}>
              <span className="hm-replay-n">{i + 1}</span>
              <div>
                <div className="hm-replay-title">{s.title}</div>
                <p>{s.line}</p>
              </div>
            </li>
          ))}
        </ol>
        <dl className="hm-replay-results">
          {RESULTS.map(([k, v, ok]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd className={ok ? "is-ok" : undefined}>
                {ok ? (
                  <CircleCheck size={16} aria-hidden />
                ) : (
                  <CircleMinus size={16} aria-hidden />
                )}
                {v}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="hm-replay-stage">
        {STEPS.map((s, i) => (
          <div
            key={s.src}
            className="hm-replay-frame"
            style={{ animationDelay: `${-i * 4 * 2}s` }}
          >
            <img
              src={s.src}
              alt={s.alt}
              width={1366}
              height={900}
              loading="lazy"
            />
            {s.click && (
              <span
                className="hm-replay-click"
                aria-hidden
                style={{
                  left: `${s.click.x}%`,
                  top: `${s.click.y}%`,
                  animationDelay: `${-i * 4 * 2}s`,
                }}
              />
            )}
          </div>
        ))}
      </div>
      <figcaption>
        The real wallet test from the scan of ponsfamily.com. The test wallet
        has no funds, refuses every signature and declined the network switch
        Pons asked for.
      </figcaption>
    </figure>
  );
}
