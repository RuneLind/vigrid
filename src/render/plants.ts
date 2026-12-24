import * as THREE from "three";
import { Rng } from "../sim/rng.ts";
import type { V3 } from "./kit.ts";
import { BIRCH, PINE, SHRUB, SPRUCE } from "./leaves.ts";

/** How finely it is made: 2 close up, 1 further away, 0 from afar. */
type Fine = 0 | 1 | 2;
export type Kind = "spruce" | "tall" | "young" | "pine" | "birch" | "dead" | "log" | "stump" | "bush" | "rock" | "slab" | "crag" | "stone" | "ore";

const TAU = Math.PI * 2;
const unit = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mix = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];

/** A place on a leaf: where in the picture, which picture, and how far the wind moves it. */
type Leaf = [u: number, v: number, picture: number, sway: number];

/** What grows or lies about, put together from triangles that each know their light and their colour. */
class Growth {
  readonly pos: number[] = []; readonly nor: number[] = []; readonly col: number[] = []; readonly leaf: number[] = []; readonly idx: number[] = [];
  constructor(readonly rng: Rng) {}
  /** @param c root of the colour. open: how much light gets there. leaf: none for wood and stone */
  put(p: V3, n: V3, c: V3, open = 1, leaf?: Leaf): number {
    this.pos.push(...p); this.nor.push(...unit(n)); this.col.push(...c, open);
    if (leaf) this.leaf.push(leaf[0], leaf[1], (leaf[2] + 1) / 16, leaf[3]); else this.leaf.push(0, 0, 0, 0);
    return this.pos.length / 3 - 1;
  }
  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c); }

  /** A trunk or a bough along some points, thinner towards its end. */
  limb(way: { p: V3; r: number }[], seg: number, c: V3, top = c, open = 1): void {
    let last: number[] | undefined;
    way.forEach(({ p, r }, i) => {
      const a = way[Math.max(0, i - 1)]!.p, b = way[Math.min(way.length - 1, i + 1)]!.p, d = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]), u = unit(cross(Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], d)), v = cross(d, u), k = i / (way.length - 1);
      const ring = Array.from({ length: seg }, (_, j) => { const t = (j / seg) * TAU, n: V3 = [u[0] * Math.cos(t) + v[0] * Math.sin(t), u[1] * Math.cos(t) + v[1] * Math.sin(t), u[2] * Math.cos(t) + v[2] * Math.sin(t)]; return this.put([p[0] + n[0] * r, p[1] + n[1] * r, p[2] + n[2] * r], n, mix(c, top, k), open); });
      if (last) for (let j = 0; j < seg; j++) { const m = (j + 1) % seg; this.tri(last[j]!, last[m]!, ring[m]!); this.tri(last[j]!, ring[m]!, ring[j]!); }
      last = ring;
    });
  }

  /** A bough of a spruce, bent like a roof over its stem. a: which way it grows, y: where it starts, r: how far it reaches, rise and drop: how it goes up first and then hangs down */
  frond(a: number, y: number, r: number, rise: number, drop: number, wide: number, seg: number, c: V3, open: number, roll = 0): void {
    const s = Math.sin(a), q = Math.cos(a), rows: number[][] = [];
    for (let i = 0; i <= seg; i++) {
      const t = i / seg, l = r * t * (1 - 0.06 * t), h = y + rise * t - drop * t * t, light = open * (0.46 + 0.54 * t);
      rows.push([-1, 0, 1].map((side) => this.put([s * l + q * side * wide, h - Math.abs(side) * wide * 0.34 + side * roll * wide, q * l - s * side * wide], [s * 0.62 + q * side * 0.42, 0.78, q * 0.62 - s * side * 0.42], c, light, [0.5 + side * 0.5, t, SPRUCE, t * 0.7])));
    }
    for (let i = 0; i < seg; i++) for (const j of [0, 1]) { const [a0, b0, a1, b1] = [rows[i]![j]!, rows[i]![j + 1]!, rows[i + 1]![j]!, rows[i + 1]![j + 1]!]; this.tri(a0, b0, b1); this.tri(a0, b1, a1); }
  }

  /** A cloud of twigs: pictures lying on a ball, lit as if they were one body. heart: the middle of the whole crown. hang: how much they point down */
  cloud(p: V3, r: V3, n: number, size: number, picture: number, c: V3, heart: V3, sway: number, hang = 0): void {
    const { rng } = this;
    for (let i = 0; i < n; i++) {
      const h = 1 - (1.72 * (i + 0.5)) / n, t = i * 2.39996 + rng.range(-0.4, 0.4), q = Math.sqrt(1 - h * h), d: V3 = [Math.cos(t) * q, h, Math.sin(t) * q], k = 0.62 + 0.36 * rng.next(), m: V3 = [p[0] + d[0] * r[0] * k, p[1] + d[1] * r[1] * k, p[2] + d[2] * r[2] * k];
      const away = unit([m[0] - heart[0], (m[1] - heart[1]) * 1.05 + r[1] * 0.7, m[2] - heart[2]]), out = unit([away[0], Math.max(-0.05, away[1]), away[2]]), n0 = unit([d[0] + rng.range(-0.55, 0.55), d[1] * 0.8 + 0.45 + rng.range(-0.35, 0.35), d[2] + rng.range(-0.55, 0.55)]);
      // up in the picture goes out from the middle of the cloud, and down where twigs hang
      const w = unit([d[0] + rng.range(-0.4, 0.4), -hang + rng.range(-0.3, 0.3), d[2] + rng.range(-0.4, 0.4)]), u = unit(cross(w, n0)), v = cross(n0, u), s = size * (0.8 + 0.45 * rng.next()), open = 0.72 + 0.28 * Math.max(0, Math.min(1, (m[1] - (heart[1] - r[1] * 1.5)) / (r[1] * 3.4) + 0.12)), tone = mix(c, [c[0] * 1.14, c[1] * 1.08, c[2] * 1.0], rng.next()), dim = 0.80 + 0.28 * rng.next();
      const at = (x: number, y: number, z: number): V3 => [m[0] + (u[0] * x + v[0] * y + n0[0] * z) * s, m[1] + (u[1] * x + v[1] * y + n0[1] * z) * s, m[2] + (u[2] * x + v[2] * y + n0[2] * z) * s], col: V3 = [tone[0] * dim, tone[1] * dim, tone[2] * dim];
      const bend = (x: number, y: number): V3 => unit([out[0] * 1.5 + u[0] * x + v[0] * y, out[1] * 1.5 + u[1] * x + v[1] * y, out[2] * 1.5 + u[2] * x + v[2] * y]);
      const a = this.put(at(-1, -1, -0.28), bend(-0.6, -0.6), col, open * 0.8, [0, 0, picture, sway]), b = this.put(at(1, -1, -0.28), bend(0.6, -0.6), col, open * 0.8, [1, 0, picture, sway]), e = this.put(at(1, 1, -0.28), bend(0.6, 0.6), col, open, [1, 1, picture, sway]), f = this.put(at(-1, 1, -0.28), bend(-0.6, 0.6), col, open, [0, 1, picture, sway]), o = this.put(at(0, 0, 0.12), out, col, open, [0.5, 0.5, picture, sway]);
      for (const [x, y] of [[a, b], [b, e], [e, f], [f, a]] as const) this.tri(o, x, y);
    }
  }
}

const NEEDLES: V3 = [0.255, 0.345, 0.225], BARK: V3 = [0.36, 0.30, 0.25];

function spruce(g: Growth, q: Fine, h: number, r: number, bare: number, thick: number): void {
  const { rng } = g, rows = Math.round([7, 11, 16][q]! * thick), seg = [1, 2, 3][q]!;
  g.limb([{ p: [0, -1, 0], r: r * 0.12 }, { p: [0, h * 0.4, 0], r: r * 0.075 }, { p: [0, h * 0.93, 0], r: 0.03 }], q ? 6 : 4, BARK, BARK, 0.5);
  for (let i = 0; i < rows; i++) {
    const k = i / (rows - 1), y = h * (bare + (0.955 - bare) * k ** 0.94), far = (r * (1 - k) ** 0.86 + 0.42) * rng.range(0.90, 1.08), n = Math.round((q ? 6 : 5) + (q === 2 ? 4 : 2) * (1 - k)), from = i * 2.4 + rng.range(-0.2, 0.2);
    for (let j = 0; j < n; j++) { const l = far * rng.range(0.78, 1.14); g.frond(from + (j / n) * TAU + rng.range(-0.22, 0.22), y + rng.range(-0.018, 0.018) * h, l, l * (0.10 + 0.55 * k * k), l * (0.62 - 0.42 * k), Math.max(0.34, l * [0.62, 0.52, 0.46][q]!), seg, NEEDLES, 0.50 + 0.50 * k, rng.range(-0.15, 0.15)); }
  }
  for (let j = 0; j < 3; j++) g.frond(j * 2.1, h * 0.93, 0.5, h * 0.085, 0, 0.3, 1, NEEDLES, 1); // the shoot at the top
}
function pine(g: Growth, q: Fine): void {
  const { rng } = g, red: V3 = [0.56, 0.38, 0.27], lean = rng.range(-0.8, 0.8), top: V3 = [lean, 15.4, -lean * 0.6], n = 11, heart: V3 = [lean * 0.8, 12.4, -lean * 0.4];
  g.limb([{ p: [0, -1, 0], r: 0.62 }, { p: [lean * 0.1, 5, 0], r: 0.46 }, { p: [lean * 0.6, 10, -lean * 0.3], r: 0.32 }, { p: top, r: 0.10 }], q ? 7 : 4, BARK, red);
  for (let i = 0; i < n; i++) {
    const k = i / (n - 1), a = i * 2.4 + 0.5, far = (1 - k * 0.85) * 3.7 + 0.2, y = 9.6 + k * 6.2, p: V3 = [Math.sin(a) * far + lean * 0.7, y + rng.range(-0.5, 0.5), Math.cos(a) * far - lean * 0.4];
    if (q) g.limb([{ p: [lean * 0.5 * k, y - 1.5, 0], r: 0.2 }, { p: [p[0] * 0.6, y - 0.7, p[2] * 0.6], r: 0.13 }, { p: [p[0], p[1] - 0.2, p[2]], r: 0.05 }], 4, red);
    g.cloud(p, [2.2 - k * 0.6, 1.0, 2.2 - k * 0.6], [5, 9, 17][q]!, [1.75, 1.35, 1.08][q]!, PINE, [0.31, 0.41, 0.275], heart, 0.5);
  }
}
function birch(g: Growth, q: Fine): void {
  const { rng } = g, white: V3 = [0.80, 0.79, 0.75], dark: V3 = [0.42, 0.38, 0.35], lean = rng.range(-1, 1), n = 13, heart: V3 = [lean * 0.6, 10, lean * 0.2];
  g.limb([{ p: [0, -1, 0], r: 0.40 }, { p: [lean * 0.3, 5, lean * 0.2], r: 0.28 }, { p: [lean * 0.8, 10, lean * 0.3], r: 0.16 }, { p: [lean, 15, 0], r: 0.04 }], q ? 6 : 4, white, [0.62, 0.60, 0.56]);
  for (let i = 0; i < n; i++) {
    const k = i / (n - 1), a = i * 2.4 + 1, far = Math.sin(0.35 + k * 2.6) * 2.9, y = 5.0 + k * 10, p: V3 = [Math.sin(a) * far + lean * 0.6 * k, y, Math.cos(a) * far];
    if (q) g.limb([{ p: [lean * 0.6 * k, y - 1.8, 0], r: 0.12 }, { p: [p[0] * 0.8, y - 0.3, p[2] * 0.8], r: 0.04 }], 3, dark);
    g.cloud(p, [1.9, 1.5, 1.9], [4, 8, 15][q]!, [1.8, 1.4, 1.12][q]!, BIRCH, [0.40, 0.50, 0.225], heart, 1, 0.9);
  }
}
function dead(g: Growth, q: Fine): void {
  const { rng } = g, grey: V3 = [0.50, 0.47, 0.44];
  g.limb([{ p: [0, -1, 0], r: 0.5 }, { p: [0.2, 5, 0.1], r: 0.34 }, { p: [0.5, 10, -0.1], r: 0.18 }, { p: [0.4, 13, 0], r: 0.04 }], q ? 6 : 4, grey);
  for (let i = 0; i < [7, 13, 22][q]!; i++) {
    const a = i * 2.4, y = 2.6 + i * [1.45, 0.75, 0.46][q]!, l = rng.range(1.4, 3.6) * (1.12 - y / 15), d = rng.range(-0.7, 0.35), b = a + rng.range(-0.5, 0.5), end: V3 = [Math.sin(b) * l + 0.3, y + d + l * 0.12, Math.cos(b) * l];
    g.limb([{ p: [0.3, y, 0], r: 0.11 }, { p: [Math.sin(a) * l * 0.55 + 0.3, y + d * 0.4, Math.cos(a) * l * 0.55], r: 0.06 }, { p: end, r: 0.018 }], 3, grey);
    if (q === 2) g.limb([{ p: [Math.sin(a) * l * 0.55 + 0.3, y + d * 0.4, Math.cos(a) * l * 0.55], r: 0.045 }, { p: [Math.sin(a + 0.8) * l * 0.85 + 0.3, y + d * 0.7 + 0.3, Math.cos(a + 0.8) * l * 0.85], r: 0.014 }], 3, grey);
  }
}
function log(g: Growth, q: Fine): void {
  const { rng } = g, end = (z: number, r: number, way: number) => { const c = g.put([0, r * 0.7, z], [0, 0, way], [0.62, 0.50, 0.36]); const ring = Array.from({ length: 8 }, (_, i) => g.put([Math.cos((i / 8) * TAU) * r, r * 0.7 + Math.sin((i / 8) * TAU) * r, z], [0, 0, way], [0.50, 0.40, 0.30])); ring.forEach((a, i) => (way > 0 ? g.tri(c, a, ring[(i + 1) % 8]!) : g.tri(c, ring[(i + 1) % 8]!, a))); };
  g.limb([{ p: [0, 0.48, -5.5], r: 0.68 }, { p: [0.1, 0.42, 0], r: 0.56 }, { p: [0, 0.32, 5], r: 0.36 }], q ? 8 : 5, [0.38, 0.33, 0.26], [0.36, 0.36, 0.25]);
  end(-5.5, 0.66, -1); end(5, 0.34, 1);
  if (q) for (let i = 0; i < 6; i++) { const z = -2 + i * 1.2, a = rng.range(-1.2, 1.2), l = rng.range(0.5, 1.5); g.limb([{ p: [0, 0.6, z], r: 0.1 }, { p: [Math.sin(a) * l, 0.6 + Math.cos(a) * l, z + 0.4], r: 0.03 }], 3, [0.42, 0.38, 0.34]); }
}
function stump(g: Growth, q: Fine): void {
  const n = q ? 9 : 5; g.limb([{ p: [0, -0.8, 0], r: 1.15 }, { p: [0, 0.2, 0], r: 0.78 }, { p: [0, 1.25, 0], r: 0.68 }], n, [0.36, 0.30, 0.24]);
  const c = g.put([0, 1.3, 0], [0, 1, 0], [0.60, 0.48, 0.34]), ring = Array.from({ length: n }, (_, i) => g.put([Math.cos((i / n) * TAU) * 0.68, 1.22 + 0.12 * Math.sin(i * 2.1), Math.sin((i / n) * TAU) * 0.68], [0, 1, 0], [0.50, 0.40, 0.29])); ring.forEach((a, i) => g.tri(c, ring[(i + 1) % n]!, a));
}
function bush(g: Growth, q: Fine): void {
  const { rng } = g;
  for (let i = 0; i < 5; i++) { const a = i * 1.7, d = i ? 1.25 : 0, r = i ? rng.range(0.8, 1.2) : 1.5; g.cloud([Math.sin(a) * d, r * 0.62, Math.cos(a) * d], [r, r * 0.80, r], [4, 7, 13][q]!, [1.2, 0.92, 0.72][q]!, SHRUB, [0.325, 0.395, 0.235], [0, 0.3, 0], 0.35); }
}

/** A lump of rock, broken along flat faces: how far each way it reaches is given by the nearest of some planes. ore: how much of it is metal. sharp: how little its edges are worn */
function rock(g: Growth, q: Fine, size: V3, cuts: number, sink: number, at: V3 = [0, 0, 0], ore = 0, sharp = [7, 16, 26][q]!): void {
  const { rng } = g, planes = Array.from({ length: cuts }, (_, i) => { const h = 1 - (2 * (i + 0.5)) / cuts, t = i * 2.39996 + rng.range(-0.5, 0.5), s = Math.sqrt(1 - h * h); return { n: unit([Math.cos(t) * s + rng.range(-0.25, 0.25), h + rng.range(-0.2, 0.2), Math.sin(t) * s + rng.range(-0.25, 0.25)]), d: rng.range(0.72, 1.06) }; });
  const ball = new THREE.IcosahedronGeometry(1, [1, 3, 6][q]!).getAttribute("position"), seen = new Map<string, number>();
  for (let i = 0; i < ball.count; i++) {
    const v: V3 = [ball.getX(i), ball.getY(i), ball.getZ(i)], key = v.map((c) => c.toFixed(4)).join();
    let k = seen.get(key);
    if (k === undefined) {
      // the nearest plane counts most, those just as near round the edge off
      let sum = 0; const n: V3 = [0, 0, 0];
      for (const p of planes) { const c = v[0] * p.n[0] + v[1] * p.n[1] + v[2] * p.n[2]; if (c <= 0.05) continue; const w = (c / p.d) ** sharp; sum += w; for (const a of [0, 1, 2] as const) n[a] += p.n[a] * w; }
      const r = Math.min(1.5, sum ** (-1 / sharp)), p: V3 = [v[0] * r * size[0] + at[0], v[1] * r * size[1] + size[1] * sink + at[1], v[2] * r * size[2] + at[2]];
      k = g.put(p, [n[0] / size[0], n[1] / size[1], n[2] / size[2]], [ore, 1, 1], 0.45 + 0.55 * Math.max(0, Math.min(1, p[1] / size[1] + 0.35)));
      seen.set(key, k);
    }
    g.idx.push(k);
  }
}
/** A crystal of bare metal: a square rod with a slanting end, sticking out of the ground along `way`. */
function crystal(g: Growth, foot: V3, way: V3, w: number, l: number): void {
  const d = unit(way), u = unit(cross(d, [0.3, 0.2, 1])), v = cross(d, u), cut = g.rng.range(0.25, 0.75), thin = g.rng.range(0.62, 1);
  const at = (x: number, y: number, z: number): V3 => [foot[0] + (u[0] * x + v[0] * y * thin) * w + d[0] * z, foot[1] + (u[1] * x + v[1] * y * thin) * w + d[1] * z, foot[2] + (u[2] * x + v[2] * y * thin) * w + d[2] * z];
  const top = (x: number) => l * (1 - cut * 0.42 * (x * 0.5 + 0.5)), face = (p: V3[], n: V3) => { const k = p.map((c, i) => g.put(c, n, [1, 0, 1], i < 2 ? 0.5 : 1)); g.tri(k[0]!, k[1]!, k[2]!); g.tri(k[0]!, k[2]!, k[3]!); };
  for (const [x0, y0, x1, y1] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]] as const) { const m: V3 = [u[0] * (x0 + x1) + v[0] * (y0 + y1), u[1] * (x0 + x1) + v[1] * (y0 + y1), u[2] * (x0 + x1) + v[2] * (y0 + y1)]; face([at(x0, y0, 0), at(x1, y1, 0), at(x1, y1, top(x1)), at(x0, y0, top(x0))], m); }
  const a = at(-1, -1, top(-1)), b = at(1, -1, top(1)), c = at(1, 1, top(1)); face([a, b, c, at(-1, 1, top(-1))], cross([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]));
}
/** What a mine is built on: a heap of broken rock with metal growing out of it. */
function ore(g: Growth, q: Fine): void {
  const { rng } = g, fine = Math.max(0, q - 1) as Fine;
  // the crystals stand in bunches between the rocks
  for (let i = 0; i < 5; i++) { const a = i * 1.257 + 0.4 + rng.range(-0.25, 0.25), d = i ? rng.range(4.2, 5.4) : 1.4; for (let k = 0; k < [3, 5, 5][q]!; k++) { const b = a + rng.range(-1.2, 1.2), w = k ? rng.range(0.26, 0.52) : 0.78, lean = k ? rng.range(0.35, 1.0) : 0.3; crystal(g, [Math.sin(a) * d + rng.range(-0.7, 0.7), i ? -0.4 : 1.8, Math.cos(a) * d + rng.range(-0.7, 0.7)], [Math.sin(b) * lean, 1, Math.cos(b) * lean], w, k ? w * rng.range(4.5, 7) + 1 : 5.6); } }
  rock(g, q, [4.6, 3.4, 4.2], 13, 0.34, [0, 0, 0], 0.9);
  for (let i = 0; i < 9; i++) { const a = i * 0.698 + rng.range(-0.2, 0.2), d = rng.range(5.4, 8.6), s = rng.range(1.0, 2.4); rock(g, fine, [s * 1.25, s, s * 1.1], 11, 0.34, [Math.sin(a) * d, 0, Math.cos(a) * d], i % 3 === 1 ? 0.1 : 0.85); }
  for (let i = 0; i < [0, 10, 18][q]!; i++) { const a = i * 2.4, d = rng.range(4, 11.5), s = rng.range(0.3, 0.8); rock(g, 0, [s * 1.2, s, s], 9, 0.3, [Math.sin(a) * d, 0, Math.cos(a) * d], rng.next()); }
}

const MAKE: Record<Kind, { seed: number; f: (g: Growth, q: Fine) => void }> = {
  spruce: { seed: 11, f: (g, q) => spruce(g, q, 19, 5.0, 0.06, 1) },
  tall: { seed: 12, f: (g, q) => spruce(g, q, 24, 4.1, 0.12, 1.2) },
  young: { seed: 13, f: (g, q) => spruce(g, q, 8.6, 2.9, 0.03, 0.62) },
  pine: { seed: 14, f: pine }, birch: { seed: 15, f: birch }, dead: { seed: 16, f: dead }, log: { seed: 17, f: log }, stump: { seed: 18, f: stump }, bush: { seed: 19, f: bush },
  rock: { seed: 21, f: (g, q) => rock(g, q, [4.6, 3.6, 4.0], 15, 0.42) },
  slab: { seed: 22, f: (g, q) => rock(g, q, [6.2, 2.1, 4.4], 13, 0.36) },
  crag: { seed: 25, f: (g, q) => rock(g, q, [3.6, 5.6, 3.2], 17, 0.50) },
  stone: { seed: 23, f: (g) => rock(g, 0, [4.6, 3.6, 3.7], 9, 0.42, [0, 0, 0], 0, 30) },
  ore: { seed: 27, f: ore },
};

export const KINDS = Object.keys(MAKE) as Kind[];
const grown = new Map<Kind, THREE.BufferGeometry>();

/** What grows and lies on the land, each in three versions in one geometry. `userData.lod`: where each of them is, from the simplest to the full one. */
export function growth(kind: Kind): THREE.BufferGeometry {
  const have = grown.get(kind);
  if (have) return have;
  const { seed, f } = MAKE[kind], out: Growth[] = ([0, 1, 2] as const).map((q) => { const g = new Growth(new Rng(seed)); f(g, q); return g; }), g = new THREE.BufferGeometry(), lod: { start: number; count: number }[] = [], idx: number[] = [];
  let base = 0;
  for (const o of out) { lod.push({ start: idx.length, count: o.idx.length }); for (const i of o.idx) idx.push(i + base); base += o.pos.length / 3; }
  const all = (get: (o: Growth) => number[]) => { const r: number[] = []; for (const o of out) for (const v of get(o)) r.push(v); return r; }, bytes = (v: number[]) => new THREE.Uint8BufferAttribute(v.map((n) => Math.round(Math.min(1, n) * 255)), 4, true);
  g.setAttribute("position", new THREE.Float32BufferAttribute(all((o) => o.pos), 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(all((o) => o.nor), 3));
  g.setAttribute("color", bytes(all((o) => o.col))); // roots of the colour, and how open it lies
  g.setAttribute("leaf", bytes(all((o) => o.leaf))); // see `Leaf`
  g.setIndex(idx);
  g.userData = { lod };
  grown.set(kind, g);
  return g;
}
