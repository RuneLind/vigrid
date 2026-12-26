import type { Vec } from "../src/render/camera.ts";
import { TICK } from "../src/sim/defs.ts";
import type { Eye, Framing } from "./lens.ts";
import { rate, staged, type Shot } from "./shots.ts";
import type { Stage } from "./stage.ts";

/** Seconds that are looked at before and after a shot, so that its camera knows where everybody comes from and goes. */
const ROUND = 1.6;
/** x, y, z, and which way it faces as sine and cosine */
const PARTS = 5;

/**
 * Where everybody with a name goes during a shot. The match moves in ticks, ten in a second, and a camera that
 * followed those would jolt. It follows a line that is smoothed from both sides, so it is neither late nor uneven.
 */
export class Tracks {
  private lines = new Map<string, number[]>();
  /** the first tick that is known */
  private first: number;
  /** when somebody with a name dies in the middle of it, in seconds of the match */
  readonly deaths = new Map<string, number>();
  /** when the shot ends, in seconds of the match */
  readonly end: number;
  constructor(readonly shot: Shot) {
    const stage = staged(shot), { sim } = stage; let end = shot.from; for (let t = 0; t < shot.len; t += 1 / 60) end += rate(shot, t) / 60;
    this.end = end; this.first = Math.max(0, Math.floor((shot.from - ROUND) / TICK));
    const step = () => { stage.step(); sim.fx.length = 0; }, note = () => { for (const [name, u] of stage.named) { let l = this.lines.get(name); if (!l) this.lines.set(name, (l = [])); if (u.dead && !this.deaths.has(name)) this.deaths.set(name, sim.tick * TICK); l.push(u.x, u.y, u.z, Math.sin(u.heading), Math.cos(u.heading)); } };
    while (sim.tick < this.first) step();
    note(); while (sim.tick * TICK < end + ROUND) { step(); note(); }
  }
  /** @param wide seconds over which it is smoothed */
  private smooth(name: string, now: number, wide: number, from: number, n: number): number[] {
    const l = this.lines.get(name); if (!l) throw new Error(`Nobody is called ${name}`);
    const last = l.length / PARTS - 1, mid = now / TICK - this.first, r = Math.ceil((wide * 3) / TICK), out = new Array<number>(n).fill(0); let all = 0;
    for (let i = Math.floor(mid) - r; i <= mid + r; i++) { const w = Math.exp(-(((i - mid) * TICK) ** 2) / (2 * wide * wide)), at = Math.max(0, Math.min(last, i)) * PARTS + from; all += w; for (let k = 0; k < n; k++) out[k]! += l[at + k]! * w; }
    return out.map((v) => v / all);
  }
  place(name: string, now: number, calm = 1): Vec { const [x, y, z] = this.smooth(name, now, 0.15 * calm, 0, 3) as [number, number, number]; return { x, y, z }; }
  /** which way it faces, 1 long */
  way(name: string, now: number, calm = 1): { x: number; z: number } { const [x, z] = this.smooth(name, now, 0.32 * calm, 3, 2) as [number, number], l = Math.hypot(x, z) || 1; return { x: x / l, z: z / l }; }
}

/** How many frames a shot has. A picture is one with a single frame, however few there are in a second. */
export const framesIn = (shot: Shot, fps: number): number => Math.max(1, Math.round(shot.len * fps));

/** A stage, and the time of the match that is shown of it. The game draws a tick while the next one is on its way, and so does this. */
export class Take {
  now = 0;
  readonly stage: Stage;
  readonly eye: Eye;
  constructor(readonly shot: Shot, tracks = new Tracks(shot)) {
    const stage = (this.stage = staged(shot)), { sim } = stage, land = (x: number, z: number) => sim.height(x, z);
    this.eye = {
      s: stage, t: 0, k: 0, now: 0, land,
      // the land is flat between its corners, and a camera that kept its height over it would jolt at each
      ground: (x, z) => { let sum = land(x, z), n = 1; for (let i = 0; i < 24; i++) { const r = 20 * Math.sqrt((i + 0.5) / 24), w = 1 - (r / 21) ** 2; sum += land(x + Math.cos(i * 2.39996) * r, z + Math.sin(i * 2.39996) * r) * w; n += w; } return sum / n; },
      place: (name, calm) => tracks.place(name, this.eye.now, calm), way: (name, calm) => tracks.way(name, this.eye.now, calm),
    };
  }
  /** how much of the last tick is drawn */
  get alpha(): number { return 1 - (this.stage.sim.tick - this.now / TICK); }
  go(to: number, each?: () => void): void { while (this.stage.sim.tick * TICK < to - 1e-9) { this.stage.step(); each?.(); } this.now = to; }
  /** Where the camera is at a time of the shot. now: the time of the match then */
  at(t: number, now: number): Framing { const { eye, shot } = this; eye.t = t; eye.k = t / shot.len; eye.now = now; return shot.cam(eye); }
  /** Goes through the shot without running the match. */
  through(fps: number, f: (at: Framing, t: number, now: number) => void): void { const { shot } = this; let now = shot.from; for (let i = 0; i < framesIn(shot, fps); i++) { const t = i / fps; f(this.at(t, now), t, now); now += rate(shot, t) / fps; } }
}
