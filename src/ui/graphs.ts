import { TICK } from "../sim/defs.ts";
import type { Player, Sim } from "../sim/sim.ts";
import { TEAM } from "../render/scene.ts";
import { $, el, mmss, num } from "./hud.ts";

/** Ticks from one note to the next. */
const EVERY = 20;

/** What is noted. `army` is the metal worth of all that can fight and move, the commander left out. */
type Note = (p: Player, was: { metalMade: number }, army: number) => number;
/** One graph. `say`: a number of it in words. `top`: the end of its axis, when that does not follow the numbers */
export interface Measure { name: string; title: string; say?: (v: number) => string; top?: number }
const fine = (v: number) => (v < 100 ? v.toFixed(1) : num(v));
const MEASURES: (Measure & { of: Note })[] = [
  { name: "Metal per second", title: "From the commander, extractors, deep extractors, fabricators and wrecks", say: fine, of: (p, was) => (p.stats.metalMade - was.metalMade) / (EVERY * TICK) },
  { name: "Energy per second", title: "From the commander, solar arrays and fusion plants, before any of it is used", say: fine, of: (p) => p.incE },
  { name: "Army, in metal", title: "What all units that fight are worth, the commander left out", of: (_, __, army) => army },
  { name: "Destroyed, in metal", title: "What all it has destroyed of the enemy was worth", of: (p) => p.stats.metalKilled },
];

/** How each side has done from the start of the match until now. It only reads the match. */
export class History {
  /** the time of each note, in seconds */
  readonly times: number[] = [];
  /** by measure, then by side, then as `times` */
  readonly values: number[][][];
  private made: number[];

  constructor(private sim: Sim) {
    this.values = MEASURES.map(() => sim.players.map(() => []));
    this.made = sim.players.map((p) => p.stats.metalMade);
  }

  /** Call after every step of the match. When the match is over all that the loser had is gone at once, so the notes end before that. */
  note(): void {
    const { sim } = this;
    if (sim.over || sim.tick % EVERY) return;
    const army = sim.players.map(() => 0);
    for (const u of sim.units) if (!u.dead && u.def.weapon && !u.def.build && u.def.cls !== "building") army[u.owner]! += u.def.metal;
    this.times.push(sim.time);
    for (const p of sim.players) {
      MEASURES.forEach((m, i) => this.values[i]![p.id]!.push(m.of(p, { metalMade: this.made[p.id]! }, army[p.id]!)));
      this.made[p.id] = p.stats.metalMade;
    }
  }
}

/** The end of an axis: the nearest round number above. */
export function roof(v: number): number {
  const e = 10 ** Math.floor(Math.log10(Math.max(v, 10)));
  return [1, 2, 3, 5, 10].map((k) => k * e).find((r) => r >= v)!;
}

/** Room for the numbers left of the lines, and for half a dot right of them. */
const LEFT = 34, RIGHT = 6, TOP = 8, BOTTOM = 7;

/** Graphs of both sides: the four for one who watches, and others on the page of a recorded match. They share the time, so pointing at one shows what all of them were then. */
export class Graphs {
  private rows: { cv: HTMLCanvasElement; now: HTMLElement[] }[];
  private when = el("span", { className: "when" });
  private end = el("span");
  /** where the pointer is, from 0 at the start of the match to 1 now, or null */
  private at: number | null = null;
  private drawn = "";

  /** @param pick is told which second of the match one clicks on, on the page of a recorded match. `ended`: the last numbers are those of its end. A number that is NaN is not known, and its line has a gap there */
  constructor(private history: Pick<History, "times" | "values"> & { ended?: boolean }, names: string[], root: HTMLElement = $("graphs"), private pick?: (second: number) => void, private measures: Measure[] = MEASURES) {
    const key = (i: number, ...kids: (Node | string)[]) => { const k = el("span", { className: "key" }, ...kids); k.style.setProperty("--c", TEAM[i]!); return k; };
    this.rows = measures.map((m) => {
      const cv = el("canvas", { ariaLabel: `${m.name} of both sides over the match` }) as HTMLCanvasElement, now = names.map(() => el("b"));
      cv.setAttribute("role", "img");
      cv.onpointermove = (e) => { const r = cv.getBoundingClientRect(); this.at = Math.min(1, Math.max(0, (e.clientX - r.left - LEFT) / (r.width - LEFT - RIGHT))); this.draw(); };
      cv.onpointerleave = () => { this.at = null; this.draw(); };
      if (pick) cv.onclick = () => { if (this.at !== null) pick(this.at * (this.history.times.at(-1) ?? 0)); };
      return { cv, now };
    });
    root.replaceChildren(
      el("header", {}, el("div", {}, ...names.map((n, i) => key(i, n))), this.when),
      ...measures.map((m, i) => el("div", { title: m.title }, el("h4", {}, el("span", { textContent: m.name }), ...this.rows[i]!.now.map((b, side) => key(side, b))), this.rows[i]!.cv)),
      el("footer", {}, el("span", { textContent: "0:00" }), this.end),
    );
  }

  /** Goes on with these, which are the same and more. */
  renew(history: typeof this.history): void { this.history = history; this.drawn = ""; this.draw(); }
  /** Draws only when there is something new. */
  draw(): void {
    const { times, values } = this.history, n = times.length, wide = this.rows[0]!.cv.clientWidth, dpr = Math.min(devicePixelRatio || 1, 2), sig = [n, this.at, wide, dpr].join();
    if (!n || !wide || sig === this.drawn) return;
    this.drawn = sig;
    const last = times[n - 1]!;
    let k = n - 1;
    if (this.at !== null) { const t = this.at * last; k = times.findIndex((s) => s >= t); if (k > 0 && t - times[k - 1]! < times[k]! - t) k--; }
    this.when.textContent = this.at === null && (!this.pick || this.history.ended) ? (this.pick ? "at the end" : "now") : `at ${mmss(times[k]!)}`;
    this.end.textContent = mmss(last);
    this.rows.forEach(({ cv, now }, i) => {
      const sides = values[i]!, { say = num, top } = this.measures[i]!;
      sides.forEach((s, p) => { const v = s[k]!; now[p]!.textContent = Number.isNaN(v) ? "–" : say(v); });
      this.plot(cv, wide, dpr, sides, k, top);
    });
  }

  private plot(cv: HTMLCanvasElement, wide: number, dpr: number, sides: number[][], k: number, top = roof(Math.max(...sides.map((s) => s.reduce((a, b) => (b > a ? b : a), 0))))): void {
    const { times } = this.history, c = cv.getContext("2d")!, high = cv.clientHeight, last = times[times.length - 1]!;
    const x = (i: number) => LEFT + (times[i]! / last) * (wide - LEFT - RIGHT), y = (v: number) => high - BOTTOM - (v / top) * (high - TOP - BOTTOM);
    cv.width = wide * dpr; cv.height = high * dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.font = '500 13px "Barlow Condensed", sans-serif'; c.textAlign = "right"; c.textBaseline = "middle"; c.fillStyle = "#93a0a7"; c.strokeStyle = "#2b363d"; c.lineWidth = 1;
    for (const v of [0, top]) { const h = Math.round(y(v)) + 0.5; c.beginPath(); c.moveTo(LEFT, h); c.lineTo(wide - RIGHT, h); c.stroke(); c.fillText(num(v), LEFT - 6, h); }
    if (this.at !== null) { const h = Math.round(x(k)) + 0.5; c.strokeStyle = "#93a0a7"; c.beginPath(); c.moveTo(h, TOP); c.lineTo(h, high - BOTTOM); c.stroke(); }
    c.lineWidth = 2; c.lineJoin = c.lineCap = "round";
    const line = (s: number[], p: number) => { c.strokeStyle = TEAM[p]!; c.beginPath(); s.forEach((v, i) => (Number.isNaN(s[i - 1]) ? c.moveTo(x(i), y(v)) : c.lineTo(x(i), y(v)))); c.stroke(); }; // a canvas draws nothing to a NaN
    sides.forEach(line);
    c.setLineDash([5, 7]); line(sides[0]!, 0); c.setLineDash([]); // the first once more in dashes, or the second would hide it where they are close
    sides.forEach((s, p) => { c.beginPath(); c.arc(x(k), y(s[k]!), p ? 2.5 : 5, 0, 7); c.fillStyle = TEAM[p]!; c.strokeStyle = "#0d1216"; c.stroke(); c.fill(); });
  }
}
