/** A damped spring in one dimension: low damping overshoots, which is what reads as liquid. */
export class Spring {
  v = 0;
  target: number;
  constructor(
    public x = 0,
    private k = 220,
    private c = 14,
  ) {
    this.target = x;
  }
  /** Advances by dt seconds; returns true while it is still moving. */
  step(dt: number): boolean {
    // Sub-steps keep stiff springs stable on slow frames.
    const n = Math.max(1, Math.ceil(dt / 0.008));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((this.target - this.x) * this.k - this.v * this.c) * h;
      this.x += this.v * h;
    }
    if (Math.abs(this.target - this.x) < 0.002 && Math.abs(this.v) < 0.02) {
      this.x = this.target;
      this.v = 0;
      return false;
    }
    return true;
  }
  tune(k: number, c: number) {
    this.k = k;
    this.c = c;
  }
  jump(x: number) {
    this.x = this.target = x;
    this.v = 0;
  }
}

/** Runs `step` every frame until it returns false. Calling the result again wakes it up. */
export function frameLoop(step: (dt: number) => boolean) {
  let id = 0;
  let last = 0;
  const tick = (now: number) => {
    const dt = Math.min(0.04, Math.max(0.001, (now - last) / 1000));
    last = now;
    id = step(dt) ? requestAnimationFrame(tick) : 0;
  };
  return {
    wake() {
      if (id) return;
      last = performance.now();
      id = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(id);
      id = 0;
    },
  };
}

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
