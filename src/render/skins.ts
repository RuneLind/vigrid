import * as THREE from "three";
import { Rng } from "../sim/rng.ts";
import { noise, texture } from "./grain.ts";

/** Pictures along each side of the atlas, dots along each side of a picture, and how many units of a hull one of them covers. */
export const ACROSS = 8;
const DOTS = 128, SPAN = 4;
/** Where each kind of picture begins, eight of each. */
export const LIDS = 0, AIR = 8, LINES = 16, FRAMES = 24, SIGNS = 32, RUNES = 40, DAMAGE = 48, FLOOR = 56;

const clamp = (v: number) => Math.max(0, Math.min(1, v));

/** One dot of a picture: how high the surface lies, how it is painted (0 black, 0.5 as the hull, 1 white), how much of it is bare metal. Distances are negative inside a shape. */
class Dot {
  h = 0; tone = 0.5; bare = 0;
  constructor(readonly x: number, readonly y: number, readonly n: (i: number) => number) {}
  box(x: number, y: number, w: number, h: number, r = 0): number { const a = Math.abs(this.x - x) - w / 2 + r, b = Math.abs(this.y - y) - h / 2 + r; return Math.hypot(Math.max(a, 0), Math.max(b, 0)) + Math.min(Math.max(a, b), 0) - r; }
  disc(x: number, y: number, r: number): number { return Math.hypot(this.x - x, this.y - y) - r; }
  line(x0: number, y0: number, x1: number, y1: number, w = 0): number { const dx = x1 - x0, dy = y1 - y0, k = clamp(((this.x - x0) * dx + (this.y - y0) * dy) / (dx * dx + dy * dy || 1)); return Math.hypot(this.x - x0 - dx * k, this.y - y0 - dy * k) - w / 2; }
  /** Raises or lowers what is inside, with a slope this wide. */
  lift(d: number, up: number, soft = 0.07): this { this.h += up * clamp(0.5 - d / soft); return this; }
  /** half a cylinder lying on the surface */
  round(d: number, r: number): this { if (d < 0) this.h = Math.max(this.h, Math.sqrt(Math.max(0, r * r - (d + r) * (d + r)))); return this; }
  dye(d: number, tone: number, much = 1): this { this.tone += (tone - this.tone) * much * clamp(0.5 - d * 26); return this; }
  strip(d: number, much = 1): this { this.bare = Math.max(this.bare, much * clamp(0.5 - d * 26)); return this; }
  /** a gap along an outline */
  gap(d: number, w = 0.07): this { return this.lift(Math.abs(d) - w / 2, -0.06, 0.05).dye(Math.abs(d) - w / 2, 0.13); }
  bolt(x: number, y: number, r = 0.1): this { const d = this.disc(x, y, r); return this.dye(d - 0.05, 0.3, 0.8).lift(d, 0.05, 0.08).dye(d, 0.56).strip(d, 0.65); }
  hole(d: number, deep = 0.12): this { return this.lift(d, -deep, 0.08).dye(d, 0.04).lift(Math.abs(d - 0.05) - 0.04, 0.03, 0.04); }
}
const at = (n: number, f: (k: number, i: number) => void): void => { for (let i = 0; i < n; i++) f(n > 1 ? i / (n - 1) - 0.5 : 0, i); };

/** Strokes of eight runes, from (-1, -1) to (1, 1): fehu, thurisaz, ansuz, raido, hagalaz, tiwaz, algiz, othala. */
const STROKES: [number, number, number, number][][] = [
  [[-0.5, -1, -0.5, 1], [-0.5, 0.35, 0.5, 1], [-0.5, -0.25, 0.5, 0.4]], [[-0.4, -1, -0.4, 1], [-0.4, 0.55, 0.45, 0], [0.45, 0, -0.4, -0.55]], [[-0.4, -1, -0.4, 1], [-0.4, 1, 0.5, 0.4], [-0.4, 0.4, 0.5, -0.2]],
  [[-0.5, -1, -0.5, 1], [-0.5, 1, 0.4, 0.5], [0.4, 0.5, -0.5, 0], [-0.5, 0, 0.5, -1]], [[-0.55, -1, -0.55, 1], [0.55, -1, 0.55, 1], [-0.55, 0.3, 0.55, -0.3]], [[0, -1, 0, 1], [0, 1, -0.6, 0.4], [0, 1, 0.6, 0.4]],
  [[0, -1, 0, 1], [0, 0, -0.65, 0.8], [0, 0, 0.65, 0.8]], [[-0.55, -1, 0.5, 0.3], [0.5, 0.3, 0, 1], [0, 1, -0.5, 0.3], [-0.5, 0.3, 0.55, -1]],
];

/** What the 64 pictures show. Each keeps clear of its rim, so that it can lie anywhere on a hull. */
const PICTURES: ((d: Dot, i: number) => void)[] = [
  // lids
  (d) => { const b = d.box(0, 0, 2.6, 1.8, 0.3); d.gap(b).lift(b + 0.16, 0.05).dye(b, 0.54); for (const x of [-1, 0, 1]) for (const y of [-0.62, 0.62]) d.bolt(x, y); d.lift(d.box(0, 0, 0.8, 0.16, 0.08), 0.12, 0.1).strip(d.box(0, 0, 0.8, 0.16, 0.08), 0.7); },
  (d) => { const c = d.disc(0, 0, 1.1); d.gap(c).lift(c + 0.14, 0.06); for (let a = 0; a < 6.2; a += 1.047) d.bolt(Math.cos(a) * 0.8, Math.sin(a) * 0.8, 0.09); d.gap(d.disc(0, 0, 0.42)).lift(d.box(0, 0, 0.5, 0.12), -0.06).dye(d.box(0, 0, 0.5, 0.12), 0.12); },
  (d) => { const b = d.box(0, 0, 3, 2.2, 0.16); d.gap(b).gap(d.box(0, 0, 0.001, 2.1)); for (const s of [-1, 1]) { d.lift(d.box(s * 0.32, 0, 0.12, 0.7, 0.06), 0.12, 0.1).strip(d.box(s * 0.32, 0, 0.12, 0.7, 0.06), 0.6); for (const y of [-0.7, 0.7]) d.lift(d.box(s * 1.42, y, 0.3, 0.4, 0.05), 0.09).dye(d.box(s * 1.42, y, 0.3, 0.4, 0.05), 0.36); d.gap(d.box(s * 0.92, 0, 0.7, 1.4, 0.1), 0.05); } },
  (d) => { const b = d.box(0, 0, 1.9, 1.9, 0.12); d.gap(b).lift(b, -0.04).dye(b, 0.42); for (const x of [-0.7, 0.7]) for (const y of [-0.7, 0.7]) d.bolt(x, y); d.hole(d.disc(0, 0, 0.34), 0.1).strip(d.disc(0, 0, 0.16), 0.8); },
  (d) => { const b = d.box(0, 0, 3.4, 0.9, 0.1); d.gap(b).lift(b, 0.03); at(5, (k) => { d.bolt(k * 3, 0.3, 0.08).bolt(k * 3, -0.3, 0.08); }); },
  (d) => { const b = d.box(0, 0, 1.9, 1.3, 0.14); d.lift(b, -0.14).dye(b, 0.16).gap(b - 0.05); for (const x of [-0.45, 0.45]) d.lift(d.disc(x, 0, 0.3), 0.16).dye(d.disc(x, 0, 0.3), 0.5).strip(d.disc(x, 0, 0.3), 0.7).dye(d.disc(x, 0, 0.15), 0.05); },
  (d) => { const b = d.box(0, 0, 1.5, 2.4, 0.74); d.gap(b).lift(b, 0.05); d.lift(d.box(0, 0, 1.3, 0.2, 0.06), 0.1).lift(d.box(0, 0, 0.2, 1.7, 0.06), 0.1).bolt(0, 0, 0.18); },
  (d) => { at(3, (k) => { const b = d.box(k * 2.2, 0, 0.86, 1.5, 0.1); d.gap(b).lift(b, 0.04).bolt(k * 2.2, 0.52, 0.08).bolt(k * 2.2, -0.52, 0.08); }); },
  // openings for air
  (d) => { const b = d.box(0, 0, 2.8, 2.1, 0.15); d.gap(b).lift(b + 0.12, -0.03); at(5, (k) => d.hole(d.box(0, k * 1.5, 2.2, 0.2, 0.08))); },
  (d) => { const b = d.box(0, 0, 3, 1.8, 0.15); d.gap(b); at(8, (k) => d.hole(d.box(k * 2.4, 0, 0.17, 1.3, 0.08))); },
  (d) => { const r = Math.hypot(d.x, d.y); d.gap(r - 1.3).lift(r - 1.2, -0.12, 0.1).dye(r - 1.2, 0.05); if (r < 1.2) d.round(Math.abs(((r * 4) % 1) - 0.5) / 4 - 0.05, 0.05).dye(Math.abs(((r * 4) % 1) - 0.5) / 4 - 0.05, 0.4).dye(Math.min(Math.abs(d.x), Math.abs(d.y)) - 0.06, 0.42); },
  (d) => { const b = d.box(0, 0, 2.6, 2.2, 0.3); d.gap(b); if (b < -0.25) { const v = Math.round(d.y / 0.36), u = Math.round(d.x / 0.42 - (v % 2) / 2) + (v % 2) / 2; d.hole(d.disc(u * 0.42, v * 0.36, 0.13), 0.08); } },
  (d) => { for (const s of [-1, 1]) { const b = d.box(s * 0.85, 0, 1.4, 1.9, 0.1); d.gap(b); at(4, (k) => d.hole(d.box(s * 0.85, k * 1.3, 1, 0.22, 0.05))); } },
  (d) => { const b = d.box(0, 0, 3.4, 0.7, 0.3); d.lift(b, 0.08).hole(d.box(0, 0, 2.9, 0.26, 0.12), 0.16); },
  (d) => { const b = d.box(0, 0, 2.2, 2.6, 0.08); d.lift(b, 0.07).gap(b); at(6, (k) => { const s = d.box(0, k * 2, 1.7, 0.26); d.lift(s, 0.09, 0.24).dye(d.box(0, k * 2 - 0.17, 1.7, 0.09), 0.06); }); },
  (d) => { d.gap(d.box(0, 0, 2.6, 1.8, 0.2)); for (const x of [-0.75, 0, 0.75]) for (const y of [-0.42, 0.42]) d.hole(d.disc(x, y, 0.24)); },
  // pipes and cables
  (d) => { d.round(d.line(-1.2, 0, 1.2, 0, 0.3), 0.15).dye(d.line(-1.2, 0, 1.2, 0, 0.3), 0.36); for (const s of [-1, 1]) { const b = d.box(s * 1.35, 0, 0.7, 0.9, 0.08); d.lift(b, 0.14).dye(b, 0.5).bolt(s * 1.35, 0.28, 0.07).bolt(s * 1.35, -0.28, 0.07); } },
  (d) => { for (const y of [-0.5, 0, 0.5]) d.round(d.line(-1.6, y, 1.6, y, 0.3), 0.15).dye(d.line(-1.6, y, 1.6, y, 0.3), y ? 0.4 : 0.62); for (const x of [-1, 1]) { const b = d.box(x, 0, 0.22, 1.6, 0.04); d.lift(b, 0.08).dye(b, 0.24); } },
  (d) => { for (const o of [0, 0.42]) { const l = Math.min(d.line(-1.5, 0.9 - o, 0.6 - o, 0.9 - o, 0.26), d.line(0.6 - o, 0.9 - o, 0.6 - o, -1.4, 0.26)); d.round(l, 0.13).dye(l, o ? 0.34 : 0.58); } const b = d.box(-1.45, 0.7, 0.5, 1.1, 0.06); d.lift(b, 0.14).dye(b, 0.5); },
  (d) => { for (const [x, y] of [[1.6, 0], [-1.6, 0], [0, 1.6], [0, -1.6]] as const) { const l = d.line(0, 0, x, y, 0.22); d.round(l, 0.11).dye(l, 0.32); } const b = d.box(0, 0, 1.2, 1.2, 0.12); d.lift(b, 0.16).dye(b, 0.52); for (const x of [-0.42, 0.42]) for (const y of [-0.42, 0.42]) d.bolt(x, y, 0.08); },
  (d) => { for (let k = 0; k < 2; k++) { const y = Math.sin(d.x * 2.2 + k * 0.5) * 0.45 + (k - 0.5) * 0.5, l = Math.max(Math.abs(d.y - y) * 0.8 - 0.1, Math.abs(d.x) - 1.6); d.round(l, 0.1).dye(l, k ? 0.2 : 0.3); } for (const s of [-1, 1]) { const b = d.box(s * 1.55, 0, 0.4, 1.3, 0.06); d.lift(b, 0.13).dye(b, 0.46); } },
  (d) => { const a = d.line(-1.5, 0, 0.1, 0, 0.62), b = d.line(0, 0, 1.5, 0, 0.3); d.round(b, 0.15).strip(b, 0.9).round(a, 0.31).dye(a, 0.42); for (const s of [-1, 1]) d.bolt(s * 1.55, 0, 0.2); },
  (d) => { for (const y of [-0.6, 0.6]) { const b = d.box(0, y, 3.4, 0.3, 0.04); d.lift(b, 0.1).dye(b, 0.44); at(7, (k) => d.bolt(k * 3, y, 0.07)); } },
  (d) => { at(5, (k) => { const b = d.box(k * 2.8, 0, 0.24, 2.4, 0.1); d.lift(b, 0.12, 0.12).dye(b, 0.54); }); },
  // what makes a plate stiffer
  (d) => { for (const s of [-1, 1]) { const l = d.line(-1.4, -1.1 * s, 1.4, 1.1 * s, 0.26); d.lift(l, 0.07).dye(l, 0.55); } const f = Math.abs(d.box(0, 0, 3, 2.4, 0.1)) - 0.13; d.lift(f, 0.07).dye(f, 0.55).bolt(0, 0, 0.16); },
  (d) => { const f = Math.abs(d.box(0, 0, 2.8, 2.4, 0.1)) - 0.16; d.lift(f, 0.08).dye(f, 0.56); for (const x of [-1.4, 1.4]) for (const y of [-1.2, 1.2]) d.bolt(x, y, 0.12); },
  (d) => { const l = Math.min(d.line(-1.5, -1, 0, 1, 0.24), d.line(0, 1, 1.5, -1, 0.24), d.line(-1.5, -1, 1.5, -1, 0.24)); d.lift(l, 0.08).dye(l, 0.55).bolt(-1.5, -1, 0.14).bolt(1.5, -1, 0.14).bolt(0, 1, 0.14); },
  (d) => { for (let i = 0; i < 3; i++) { const b = d.box(0, 0, 3 - i * 0.8, 2.6 - i * 0.8, 0.12); d.lift(b, 0.05).dye(b, 0.5 + i * 0.03); } },
  (d) => { at(3, (k) => { for (const y of [-0.62, 0.62]) { const b = d.box(k * 2.3, y, 1.02, 1.08, 0.07); d.lift(b, 0.16, 0.12).dye(b, 0.5 + Math.sign(y) * k * 0.09).bolt(k * 2.3, y, 0.09); } }); },
  (d) => { for (const x of [-0.8, 0.8]) for (const y of [-0.55, 0.55]) { const b = d.box(x, y, 1.45, 0.95, 0.07); d.lift(b, 0.16, 0.12).dye(b, 0.5 + x * y * 0.07).bolt(x - 0.5, y, 0.08).bolt(x + 0.5, y, 0.08); } },
  (d) => { at(5, (k) => { const l = d.line(k * 2.4 - 0.5, -0.9, k * 2.4 + 0.5, 0.9, 0.2); d.lift(l, 0.1).dye(l, 0.54); }); },
  (d) => { at(6, (k) => d.bolt(k * 3, 1.3, 0.12).bolt(k * 3, -1.3, 0.12)); d.gap(d.box(0, 0, 3.2, 1.8, 0.05), 0.05); },
  // painted signs
  (d) => { const t = Math.max(Math.abs(d.x) - (1 - d.y) * 0.62, -d.y - 0.1); d.dye(t, 0.86, 0.85).dye(d.box(0, -0.7, 0.46, 1.2), 0.86, 0.85); },
  (d) => { const t = Math.max(Math.abs(d.x) * 0.87 + d.y * 0.5 - 0.62, -d.y - 0.62); d.dye(t, 0.9, 0.9).dye(t + 0.17, 0.08, 0.9).dye(d.box(0, 0.12, 0.14, 0.5), 0.9).dye(d.disc(0, -0.36, 0.09), 0.9); },
  (d) => { const w = [0.1, 0.22, 0.08, 0.3, 0.1, 0.1, 0.26, 0.08, 0.18, 0.1]; let x = -1.1; w.forEach((v, i) => { if (i % 2 === 0) d.dye(d.box(x + v / 2, 0.25, v, 0.9), 0.85, 0.8); x += v + 0.08; }); at(6, (k) => d.dye(d.box(k * 1.7, -0.5, 0.2, 0.16), 0.85, 0.7)); },
  (d) => { for (let i = -1; i <= 1; i++) { const t = Math.abs(d.x * 0.7 - d.y * 0.7 - i * 0.7) - 0.17; d.dye(Math.max(t, d.box(0, 0, 2.6, 1.5)), 0.86, 0.85); } },
  (d) => { const seg = (cx: number, on: number[]) => { const at7: [number, number, number, number][] = [[0, 0.9, 0.7, 0.2], [0.35, 0.46, 0.2, 0.7], [0.35, -0.46, 0.2, 0.7], [0, -0.9, 0.7, 0.2], [-0.35, -0.46, 0.2, 0.7], [-0.35, 0.46, 0.2, 0.7], [0, 0, 0.6, 0.2]]; for (const i of on) d.dye(d.box(cx + at7[i]![0], at7[i]![1], at7[i]![2], at7[i]![3]), 0.88, 0.88); }; seg(-0.62, [0, 1, 2, 3, 4, 5]); seg(0.62, [0, 1, 2]); },
  (d) => { for (const x of [-0.8, 0, 0.8]) d.dye(d.disc(x, 0.3, 0.24), 0.86, 0.85); d.dye(d.box(0, -0.4, 2.4, 0.2), 0.86, 0.85); },
  (d) => { d.dye(Math.abs(d.disc(0, 0, 0.8)) - 0.08, 0.86, 0.85).dye(Math.max(Math.min(Math.abs(d.x), Math.abs(d.y)) - 0.05, d.disc(0, 0, 1.15)), 0.86, 0.85); },
  (d) => { at(4, (k, i) => { const w = [2.4, 1.7, 2.1, 1.2][i]!; if (Math.floor((d.x + 1.2) / 0.2) % 5 !== i) d.dye(d.box(w / 2 - 1.2, -k * 1.2, w, 0.17), 0.85, 0.75); }); },
  // runes
  ...STROKES.map((s) => (d: Dot) => { let l = 9; for (const [a, b, c, e] of s) l = Math.min(l, d.line(a * 1.15, b * 1.15, c * 1.15, e * 1.15, 0.3)); d.dye(l, 0.95, 0.92); }),
  // what a fight and the years have done
  (d) => { const b = d.box(0.1, 0, 2.2, 1.6, 0.08) + (d.n(0) - 0.5) * 0.1; d.lift(b, 0.05).dye(b, 0.36); const w = Math.abs(b) - 0.09; d.lift(w, 0.05 + d.n(1) * 0.06, 0.1).strip(w, 0.7); },
  (d) => { for (const [a, b, c, e] of [[-1.4, 0.5, 1.2, 0.9], [-1, 0.1, 1.5, 0.35], [-1.3, -0.7, 0.4, -0.45], [0.2, -0.9, 1.4, -0.6]] as const) { const l = d.line(a, b, c, e, 0.07) + (d.n(1) - 0.5) * 0.09; d.lift(l, -0.02).strip(l, 0.9); } },
  (d) => { const r = Math.hypot(d.x, d.y * 1.3); d.h -= 0.32 * Math.exp(-r * r * 1.7); d.strip(r - 0.3 + (d.n(0) - 0.5) * 0.6, 0.8).dye(r - 1 + (d.n(1) - 0.5) * 0.8, 0.34, 0.6); },
  (d) => { for (const [x, y, r] of [[-1, 0.6, 0.2], [0.3, 0.9, 0.14], [0.9, 0.1, 0.22], [-0.4, -0.4, 0.17], [0.5, -0.9, 0.2], [-1.2, -0.8, 0.12]] as const) { const c = d.disc(x, y, r); d.strip(c - 0.12 + (d.n(1) - 0.5) * 0.24, 0.9).hole(c, 0.14); } },
  (d) => { const l = d.line(-1.6, -0.9, 1.5, 0.8, 0.14) + (d.n(1) - 0.5) * 0.14; d.lift(l, -0.05).strip(l, 1).dye(l - 0.1, 0.32, 0.6); },
  (d) => { for (const [x, y, w, h] of [[-0.7, 0.3, 1.3, 1.5], [0.8, -0.4, 1.2, 1]] as const) { const b = d.box(x, y, w, h, 0.05); d.lift(b, 0.05).dye(b, x < 0 ? 0.62 : 0.36); const v = Math.abs(b) - 0.07; d.lift(v, 0.04 + d.n(1) * 0.05, 0.08).strip(v, 0.6); } },
  (d) => { const l = Math.hypot(d.x * 0.8, d.y) - 1.2 + (d.n(0) - 0.5) * 2.6 + (d.n(1) - 0.5) * 0.9; d.dye(l - 0.07, 0.3, 0.7).strip(l, 0.95).lift(l, -0.02); },
  (d) => { const x = d.x + (d.n(0) - 0.5) * 0.3, l = Math.max(Math.abs(x) - 0.5 - d.y * 0.12, Math.abs(d.y) - 1.6 + (d.n(1) - 0.5)); d.dye(l, 0.24, 0.55).bolt(0, 1.5, 0.2); },
  // on a floor
  (d) => { const b = d.box(0, 0, 2.4, 2.4, 0.06); d.gap(b); at(7, (k) => d.hole(d.box(k * 1.9, 0, 0.16, 2, 0.05))); },
  (d) => { const l = Math.hypot(d.x, d.y) - 1.1 + (d.n(0) - 0.5) * 1.8; d.dye(l, 0.16, 0.7).dye(l - 0.3, 0.3, 0.4); },
  (d) => { d.dye(d.box(0, 0, 2.8, 0.5), 0.86, 0.75).dye(d.box(0, 0, 0.5, 2.8), 0.86, 0.75); },
  (d) => { d.dye(d.box(0, -0.5, 0.6, 1.8), 0.86, 0.75).dye(Math.max(Math.abs(d.x) - (1.5 - d.y) * 0.9, 0.35 - d.y), 0.86, 0.75); },
  (d) => { const b = d.box(0, 0, 2.4, 1.8, 0.1); d.gap(b, 0.1).lift(b, 0.03).dye(b, 0.36); for (const s of [-1, 1]) d.hole(d.box(s * 0.7, 0, 0.44, 0.2, 0.08), 0.08).bolt(s * 1, 0.66, 0.1).bolt(s * 1, -0.66, 0.1); },
  (d) => { const y = Math.sin(d.x * 2.1) * 0.25 + (d.n(1) - 0.5) * 0.5, l = Math.max(Math.abs(d.y - y) - 0.05 * (1.8 - Math.abs(d.x)), Math.abs(d.x) - 1.7); d.lift(l, -0.08).dye(l, 0.12); },
  (d) => { d.dye(Math.abs(d.disc(0, 0, 1.3)) - 0.12, 0.86, 0.75).dye(d.disc(0, 0, 0.4), 0.86, 0.75); },
  (d) => { d.hole(d.disc(0, 0, 0.5), 0.1); const r = Math.abs(d.disc(0.1, 0.1, 0.36)) - 0.07; d.round(r, 0.07).strip(r, 1); },
];

let made: { parts: THREE.DataTexture; grime: THREE.DataTexture } | undefined;
/**
 * Pictures for hulls, drawn by formula. `parts`: lids, slits, pipes, bolts, signs and dents, see `PICTURES`: red and green
 * are the slope of the surface to the right and up, blue how it is painted, alpha bare metal. `grime`, which repeats: stains,
 * streaks that run down, paint that has come off, scratches.
 */
export function skins(): { parts: THREE.DataTexture; grime: THREE.DataTexture } {
  if (made) return made;
  const rng = new Rng(90210), byte = (v: number) => Math.round(clamp(v) * 255), W = ACROSS * DOTS, out = new Uint8Array(W * W * 4).fill(128), rough = [noise(rng, 5, 5), noise(rng, 17, 17)] as const, h = new Float32Array(DOTS * DOTS);
  PICTURES.forEach((f, p) => {
    const px = (p % ACROSS) * DOTS, py = Math.floor(p / ACROSS) * DOTS, n = (i: number, u: number, v: number) => rough[i]!((u + p * 0.37) % 1, (v + p * 0.61) % 1);
    for (let j = 0; j < DOTS; j++) for (let i = 0; i < DOTS; i++) {
      const u = (i + 0.5) / DOTS, v = (j + 0.5) / DOTS, d = new Dot((u - 0.5) * SPAN, (v - 0.5) * SPAN, (k) => n(k, u, v));
      f(d, p);
      // nothing reaches the rim
      const in2 = clamp(Math.min(u, v, 1 - u, 1 - v) * 16 - 0.25), o = ((py + j) * W + px + i) * 4;
      h[j * DOTS + i] = d.h * in2; out[o + 2] = byte(0.5 + (d.tone - 0.5) * in2); out[o + 3] = byte(d.bare * in2);
    }
    const get = (i: number, j: number) => h[Math.max(0, Math.min(DOTS - 1, j)) * DOTS + Math.max(0, Math.min(DOTS - 1, i))]!, k = DOTS / SPAN / 2;
    for (let j = 0; j < DOTS; j++) for (let i = 0; i < DOTS; i++) { const o = ((py + j) * W + px + i) * 4; out[o] = byte(0.5 + (get(i + 1, j) - get(i - 1, j)) * k * 0.25); out[o + 1] = byte(0.5 + (get(i, j + 1) - get(i, j - 1)) * k * 0.25); }
  });
  const N = 512, dirt = new Uint8Array(N * N * 4), f = (l: [number, number, number][]) => { const g = l.map(([x, y, a]) => [noise(rng, x, y), a] as const); return (u: number, v: number) => g.reduce((s, [q, a]) => s + q(u, v) * a, 0); };
  const stain = f([[4, 4, 0.4], [9, 9, 0.3], [21, 21, 0.2], [47, 47, 0.1]]), run = f([[37, 2, 0.4], [83, 3, 0.35], [151, 5, 0.25]]), chip = f([[13, 13, 0.3], [31, 31, 0.25], [79, 79, 0.25], [171, 171, 0.2]]), lines = new Float32Array(N * N);
  for (let i = 0; i < 230; i++) {
    let x = rng.range(0, N), y = rng.range(0, N); const a = rng.range(0, 6.28), l = rng.range(10, 90), b = rng.range(0.25, 1), bend = rng.range(-0.004, 0.004);
    for (let s = 0; s < l; s += 0.5) { const t = a + bend * s; x += Math.cos(t) * 0.5; y += Math.sin(t) * 0.5; const k = ((Math.floor(y) % N) + N) % N * N + ((Math.floor(x) % N) + N) % N; lines[k] = Math.max(lines[k]!, b * Math.min(1, s / 6, (l - s) / 6)); }
  }
  for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) { const u = i / N, v = j / N; dirt[k * 4] = byte(stain(u, v)); dirt[k * 4 + 1] = byte(run(u, v)); dirt[k * 4 + 2] = byte(chip(u, v)); dirt[k * 4 + 3] = byte(lines[k]!); }
  return (made = { parts: texture(out, W, THREE.ClampToEdgeWrapping), grime: texture(dirt, N) });
}
