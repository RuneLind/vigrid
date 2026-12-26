import * as THREE from "three";

export type V3 = [number, number, number];

/** What the shader paints on a surface, see `material.ts`. */
export const PLATE = 0, TREAD = 1, PLAIN = 2, GRILLE = 3, CELLS = 4, EDGE = 5, HAZARD = 6, CONCRETE = 7, GLASS = 8, MESH = 9, HOT = 10, BARE = 11, BELT = 12;
/** How a part moves by itself, see `material.ts`. */
export const KICK = 1, SHIFT = 2, ROLL = 3, SPIN = 4, PUMP = 5, TURBINE = 6, SWAY = 7, CRANE = 8;

/** The size of a face is a whole number of 1/64, so that the shader can get it back exactly. */
export const GRID = 64;
/** From one link of a belt to the next. */
export const LINK = 0.95;
/** What is smaller than this is left out of the second best version of a model. */
const SMALL = 0.62;
/** Which version of a model: 3 in full, 2 as it looks from a little further away, 1 without the small parts, 0 only the shape. */
export type Level = 0 | 1 | 2 | 3;

/** `at` is a point on the axis, in the same place as the part itself. The numbers mean what `motion` in `material.ts` makes of them. */
export interface Move { kind: number; at?: V3; a?: number; b?: number; c?: number; d?: number }
export interface Opt {
  rx?: number; ry?: number; rz?: number;
  /** shrink the top, the same both ways or by x and z */
  taper?: number | [number, number];
  /** painted in the colour of its side */
  team?: boolean; glow?: number; skin?: number;
  /** the first version of the model that has it */
  lod?: 0 | 1 | 2;
  /** how much of an edge is rounded off */
  bevel?: number;
  /** corners around a round part */
  seg?: number;
  move?: Move;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const along = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const snap = (v: number) => Math.max(1, Math.round(v * GRID)) / GRID;
/** The way a flat outline faces. */
function facing(p: V3[]): V3 {
  const n: V3 = [0, 0, 0];
  p.forEach((a, i) => { const b = p[(i + 1) % p.length]!; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); });
  return unit(n);
}
type Face = [number, number, number, number];
/** A surface without a place on it, such as a rounded edge: nothing is painted there that needs one. */
const NOWHERE: Face = [500, 500, 1000, 1000];

/**
 * A modelling kit. Everything is made from flat-sided bodies whose edges are rounded off, and from round
 * bodies; +z is forward. The same model is made four times, see `Level`.
 */
export class Kit {
  /** what it leaves on the ground: distance from the middle and width of each belt */
  track: [number, number] | null = null;
  /** where shots leave it */
  readonly tips: { x: number; y: number; z: number }[] = [];
  /** where the beam of a builder starts */
  tool: V3 | null = null;
  readonly pos: number[] = []; readonly nor: number[] = []; readonly col: number[] = []; readonly info: number[] = []; readonly face: number[] = []; readonly move: number[] = []; readonly idx: number[] = [];
  /** where each body begins in the list of triangles */
  readonly bodies: number[] = [];
  private frame = new THREE.Matrix4();
  private m = new THREE.Matrix4();
  private e = this.m.elements;
  private flip = false;
  private paint = [0, 0, 0];
  private mark = [0, 0, 0, 0];
  private motion = [0, 0, 0, 0];
  /** decides how the plates on the next part are laid out */
  seed = 0;

  /** @param grid large faces are cut into squares of about this size, so that shade can change across them */
  constructor(readonly q: Level = 3, readonly grid = 3) {}

  // ---------------------------------------------------------------- where things go

  /** Everything `f` adds is placed at (x, y, z) and turned. */
  at(x: number, y: number, z: number, f: (k: this) => void, turn: { rx?: number; ry?: number; rz?: number; scale?: number } = {}): this {
    const was = this.frame;
    this.frame = was.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(turn.rx ?? 0, turn.ry ?? 0, turn.rz ?? 0, "YXZ")), new THREE.Vector3().setScalar(turn.scale ?? 1)));
    f(this);
    this.frame = was;
    return this;
  }
  /** Both sides: what `f` adds on the left is mirrored on the right. `s` is 1 the first time and -1 the second, for what should differ. */
  both(f: (k: this, s: 1 | -1) => void): this {
    const was = this.frame;
    f(this, 1);
    this.frame = was.clone().multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
    f(this, -1);
    this.frame = was;
    return this;
  }
  /** `n` times around the middle, the first one at angle `from`. Each is made as if it stood at the front (+z). */
  around(n: number, f: (k: this, i: number) => void, from = 0, whole = Math.PI * 2): this {
    for (let i = 0; i < n; i++) this.at(0, 0, 0, (k) => f(k, i), { ry: from + (i / n) * whole });
    return this;
  }
  /** A place in the frame that is being worked in, as it ends up in the model. */
  private there(p: V3): V3 { return new THREE.Vector3(...p).applyMatrix4(this.frame).toArray() as V3; }
  /** Shots start here. */
  muzzle(x: number, y: number, z: number): this { const p = this.there([x, y, z]); this.tips.push({ x: p[0], y: p[1], z: p[2] }); return this; }

  // ---------------------------------------------------------------- corners and triangles

  /** Get ready for a part. False if it is too small for this version of the model. @param size how long it is at most */
  private begin(x: number, y: number, z: number, color: string, o: Opt, size: number): boolean {
    this.seed = (this.seed * 5 + 3) % 16; // also for what is left out, so that all versions are painted alike
    if ((o.lod ?? 0) > this.q || (this.q === 2 && size < SMALL)) return false;
    this.bodies.push(this.idx.length);
    this.m.makeRotationFromEuler(new THREE.Euler(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, "YXZ")).setPosition(x, y, z).premultiply(this.frame);
    this.flip = this.m.determinant() < 0;
    const c = new THREE.Color(color);
    this.paint = [c.r, c.g, c.b].map((v) => Math.round(Math.sqrt(v) * 255));
    this.mark = [o.team ? 1 : 0, Math.round((o.glow ?? 0) * 100), (o.skin ?? PLATE) + 16 * this.seed, o.move?.kind ?? 0];
    this.motion = [0, 0, 0, 0];
    if (o.move) {
      const { kind, a = 0, b = 0, c = 0, d = 0 } = o.move, p = this.there(o.move.at ?? [0, 0, 0]);
      this.motion = kind === ROLL ? [p[2], p[1], a, b] : kind === SPIN ? [p[0], p[2], a, b] : kind === TURBINE ? [p[0], p[1], a, b] : [a, b, c, d];
    }
    return true;
  }
  private put(p: V3, n: V3, f: Face, edge = false): number {
    const e = this.e, [x, y, z] = p, [a, b, c] = n;
    this.pos.push(e[0]! * x + e[4]! * y + e[8]! * z + e[12]!, e[1]! * x + e[5]! * y + e[9]! * z + e[13]!, e[2]! * x + e[6]! * y + e[10]! * z + e[14]!);
    const t = unit([e[0]! * a + e[4]! * b + e[8]! * c, e[1]! * a + e[5]! * b + e[9]! * c, e[2]! * a + e[6]! * b + e[10]! * c]);
    this.nor.push(...t);
    this.col.push(this.paint[0]!, this.paint[1]!, this.paint[2]!, 255);
    const skin = this.mark[2]! % 16;
    this.info.push(this.mark[0]!, this.mark[1]!, edge && (skin === PLATE || skin === HAZARD || skin === GRILLE || skin === CELLS) ? this.mark[2]! - skin + EDGE : this.mark[2]!, this.mark[3]!);
    this.face.push(...f); this.move.push(...this.motion);
    return this.pos.length / 3 - 1;
  }
  private tri(a: number, b: number, c: number): void { if (this.flip) this.idx.push(a, c, b); else this.idx.push(a, b, c); }
  private quad(a: number, b: number, c: number, d: number): void { this.tri(a, b, c); this.tri(a, c, d); }

  // ---------------------------------------------------------------- flat-sided bodies

  /** A body with flat faces. `faces` lists the corners of each, counter-clockwise as seen from outside. */
  poly(at: V3[], faces: number[][], x: number, y: number, z: number, color: string, o: Opt = {}): this {
    if (!this.begin(x, y, z, color, o, Math.max(...[0, 1, 2].map((i) => Math.max(...at.map((p) => p[i]!)) - Math.min(...at.map((p) => p[i]!)))))) return this;
    let short = Infinity;
    for (const f of faces) f.forEach((a, i) => { const l = len(sub(at[a]!, at[f[(i + 1) % f.length]!]!)); if (l > 1e-6) short = Math.min(short, l); });
    const b = this.q < 2 || (this.q === 2 && short < 0.8) ? 0 : Math.min(o.bevel ?? Math.min(0.5, 0.04 + short * 0.09), short * 0.3);
    const sides = faces.map((f) => {
      const p = f.map((i) => at[i]!), k = p.length, n = facing(p);
      // sideways and up on a wall, right and back on a roof
      const u: V3 = Math.abs(n[1]) > 0.92 ? unit(sub([1, 0, 0], along([0, 0, 0], n, n[0]))) : unit(cross([0, 1, 0], n)), v = cross(n, u);
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const c of p) { const i = dot(c, u), j = dot(c, v); x0 = Math.min(x0, i); x1 = Math.max(x1, i); y0 = Math.min(y0, j); y1 = Math.max(y1, j); }
      const w = snap(x1 - x0), h = snap(y1 - y0), place = (c: V3): Face => [dot(c, u) - x0, dot(c, v) - y0, w, h];
      const q = !b ? p : p.map((c, i) => {
        const e = unit(sub(p[(i + k - 1) % k]!, c)), g = unit(sub(p[(i + 1) % k]!, c)), s = b / Math.max(0.35, len(cross(e, g)));
        return along(along(c, e, s), g, s);
      });
      return { f, n, q, place };
    });
    for (const { n, q, place } of sides) {
      if (q.length === 4) { this.sheet(q as [V3, V3, V3, V3], n, place); continue; }
      const c = q.map((p) => this.put(p, n, place(p)));
      for (let i = 1; i < c.length - 1; i++) this.tri(c[0]!, c[i]!, c[i + 1]!);
    }
    if (!b) return this;
    // the rounded edges: a strip from each face to the next, on which light turns the corner
    const rim = sides.map(({ n, q }) => q.map((p) => this.put(p, n, NOWHERE, true))), next = new Map<number, [number, number]>();
    faces.forEach((f, i) => f.forEach((a, j) => next.set(a * 4096 + f[(j + 1) % f.length]!, [i, j])));
    const seen = new Set<number>();
    faces.forEach((f, i) => f.forEach((a, j) => {
      const c = f[(j + 1) % f.length]!, over = next.get(c * 4096 + a);
      if (over && a < c) { const r = rim[over[0]]!, s = rim[i]!; this.quad(r[(over[1] + 1) % r.length]!, r[over[1]]!, s[(j + 1) % s.length]!, s[j]!); }
      if (seen.has(a)) return;
      seen.add(a);
      const ring: number[] = [];
      for (let g = i, h = j; ;) {
        ring.push(rim[g]![h]!);
        const go = next.get(faces[g]![(h + 1) % faces[g]!.length]! * 4096 + a);
        if (!go || ring.length > 12) return;
        g = go[0]; h = (go[1] + 1) % faces[g]!.length;
        if (g === i) break;
      }
      for (let k = 1; k < ring.length - 1; k++) this.tri(ring[0]!, ring[k + 1]!, ring[k]!);
    }));
    return this;
  }
  /** A face with four corners, cut into squares if it is large. */
  private sheet([a, b, c, d]: [V3, V3, V3, V3], n: V3, place: (p: V3) => Face): void {
    const cell = this.q ? this.grid * [2, 1.7, 1][this.q - 1]! : 1e9, cut = (l: number) => Math.max(1, Math.min(14, Math.round(l / cell)));
    const nu = cut(Math.max(len(sub(b, a)), len(sub(c, d)))), nv = cut(Math.max(len(sub(d, a)), len(sub(c, b)))), rows: number[][] = [];
    for (let j = 0; j <= nv; j++) {
      const l = along(a, sub(d, a), j / nv), r = along(b, sub(c, b), j / nv);
      rows.push(Array.from({ length: nu + 1 }, (_, i) => { const p = along(l, sub(r, l), i / nu); return this.put(p, n, place(p)); }));
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) this.quad(rows[j]![i]!, rows[j]![i + 1]!, rows[j + 1]![i + 1]!, rows[j + 1]![i]!);
  }

  box(w: number, h: number, l: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    const [tx, tz] = Array.isArray(o.taper) ? o.taper : [o.taper ?? 1, o.taper ?? 1], a = w / 2, b = h / 2, c = l / 2;
    return this.poly([[-a, -b, -c], [a, -b, -c], [a, -b, c], [-a, -b, c], [-a * tx, b, -c * tz], [a * tx, b, -c * tz], [a * tx, b, c * tz], [-a * tx, b, c * tz]],
      [[0, 1, 2, 3], [7, 6, 5, 4], [3, 2, 6, 7], [1, 0, 4, 5], [2, 1, 5, 6], [0, 3, 7, 4]], x, y, z, color, o);
  }
  /**
   * A side view, corners as [z, y] and bulging outwards everywhere, pulled out to a width. `lean`: how much wider
   * the body gets, on each side, for each unit up and for each unit forwards.
   */
  prism(side: [number, number][], w: number, x: number, y: number, z: number, color: string, o: Opt & { lean?: [number, number] } = {}): this {
    const n = side.length, [up, fore] = o.lean ?? [0, 0];
    // counter-clockwise as seen from the right, whichever way it is written down
    const turn = side.reduce((s, [a, b], i) => { const [c, d] = side[(i + 1) % n]!; return s + a * d - c * b; }, 0), s = turn < 0 ? side : [...side].reverse();
    const at = (k: 1 | -1) => s.map(([c, b]): V3 => [k * Math.max(0.02, w / 2 + b * up + c * fore), b, c]);
    return this.poly([...at(1), ...at(-1)], [s.map((_, i) => i), s.map((_, i) => 2 * n - 1 - i), ...s.map((_, i) => [n + i, n + ((i + 1) % n), (i + 1) % n, i])], x, y, z, color, o);
  }
  /** An outline seen from above, corners as [x, z] and bulging outwards everywhere, pulled up from height 0 to `h`. `taper` shrinks its top. */
  plate(outline: [number, number][], h: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    const n = outline.length, [tx, tz] = Array.isArray(o.taper) ? o.taper : [o.taper ?? 1, o.taper ?? 1];
    // counter-clockwise as seen from above, where z points towards the one who looks
    const s = outline.reduce((t, [a, b], i) => { const [c, d] = outline[(i + 1) % n]!; return t + a * d - c * b; }, 0) > 0 ? [...outline].reverse() : outline;
    return this.poly([...s.map(([a, b]): V3 => [a, 0, b]), ...s.map(([a, b]): V3 => [a * tx, h, b * tz])], [s.map((_, i) => n - 1 - i), s.map((_, i) => n + i), ...s.map((_, i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i])], x, y, z, color, o);
  }
  /** A flat outline somewhere in space, bulging outwards everywhere, as thick as `through` is long. For wings and fins. */
  slab(outline: V3[], through: V3, color: string, o: Opt = {}): this {
    const n = outline.length, s = dot(facing(outline), through) > 0 ? outline : [...outline].reverse();
    return this.poly([...s.map((p) => along(p, through, -0.5)), ...s.map((p) => along(p, through, 0.5))], [s.map((_, i) => n - 1 - i), s.map((_, i) => n + i), ...s.map((_, i) => [i, (i + 1) % n, n + ((i + 1) % n), n + i])], 0, 0, 0, color, o);
  }
  /** Outlines one behind the other along z, corners as [x, y] from the lowest around to the right (+x) and over the top, with a skin over them. For fuselages and helmets. */
  loft(rings: { z: number; at: [number, number][] }[], x: number, y: number, z: number, color: string, o: Opt & { /** edges sharper than this stay sharp */ crease?: number } = {}): this {
    if (!this.begin(x, y, z, color, o, 9)) return this;
    const R = rings.length, N = rings[0]!.at.length, P = rings.map((r) => r.at.map(([a, b]): V3 => [a, b, r.z])), sharp = Math.cos(o.crease ?? 0.6);
    const flat = P.slice(1).map((r, i) => r.map((_, j) => { const k = (j + 1) % N, a = P[i]![j]!, b = P[i]![k]!, c = r[k]!, d = r[j]!; const n = cross(sub(c, a), sub(d, b)); return len(n) > 1e-9 ? unit(n) : ([0, 0, 0] as V3); }));
    let run = 0;
    for (let i = 0; i < R - 1; i++) {
      const long = Math.abs(rings[i + 1]!.z - rings[i]!.z), whole = snap(Math.abs(rings[R - 1]!.z - rings[0]!.z));
      let round = 0;
      const girth = snap(P[i]!.reduce((s, p, j) => s + len(sub(p, P[i]![(j + 1) % N]!)), 0) || 1);
      for (let j = 0; j < N; j++) {
        const k = (j + 1) % N, n = flat[i]![j]!, step = len(sub(P[i]![k]!, P[i]![j]!));
        const soft = (a: number, b: number): V3 => {
          const s: V3 = [0, 0, 0];
          for (const g of [a - 1, a]) for (const h of [(b + N - 1) % N, b % N]) { const m = flat[g]?.[h]; if (m && dot(m, n) > sharp) { s[0] += m[0]; s[1] += m[1]; s[2] += m[2]; } }
          return unit(s);
        };
        const f = (u: number, v: number): Face => [Math.max(0, Math.min(girth, u)), Math.max(0, Math.min(whole, v)), -girth, whole];
        this.quad(this.put(P[i]![j]!, soft(i, j), f(round, run)), this.put(P[i]![k]!, soft(i, k), f(round + step, run)), this.put(P[i + 1]![k]!, soft(i + 1, k), f(round + step, run + long)), this.put(P[i + 1]![j]!, soft(i + 1, j), f(round, run + long)));
        round += step;
      }
      run += long;
    }
    const way = Math.sign(rings[R - 1]!.z - rings[0]!.z) || 1;
    for (const [r, n] of [[P[0]!, -way], [P[R - 1]!, way]] as const) {
      const c = r.map((p) => this.put(p, [0, 0, n], NOWHERE));
      for (let i = 1; i < N - 1; i++) if (r === P[0]!) this.tri(c[0]!, c[i + 1]!, c[i]!); else this.tri(c[0]!, c[i]!, c[i + 1]!);
    }
    return this;
  }

  // ---------------------------------------------------------------- round bodies

  private segs(r: number, o: Opt): number {
    const n = o.seg ?? Math.min(48, 4 + 10 * Math.sqrt(r)); // more for what is larger
    return Math.max(this.q === 3 ? 6 : 5, Math.round(o.seg && this.q ? n : n * [0.4, 0.62, 0.78, 1][this.q]!));
  }
  /**
   * A side view, corners as [radius, height] from the bottom to the top, turned around the vertical axis. Its edges are
   * rounded off, or with `soft` the whole of it is one smooth curve. `arc`: only from one angle to another, which leaves it open.
   */
  lathe(line: [number, number][], x: number, y: number, z: number, color: string, o: Opt & { soft?: boolean; arc?: [number, number] } = {}): this {
    const top = Math.max(...line.map(([r]) => r));
    if (!this.begin(x, y, z, color, o, Math.max(top * 2, Math.max(...line.map(([, h]) => h)) - Math.min(...line.map(([, h]) => h))))) return this;
    const seg = this.segs(top, o), from = o.arc?.[0] ?? 0, whole = o.arc ? o.arc[1] - from : Math.PI * 2;
    type P2 = [number, number];
    const norm = (a: P2, b: P2): P2 => { const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[1] - a[1]) / l, (a[0] - b[0]) / l]; };
    const strips: { a: P2; b: P2; na: P2; nb: P2; edge: boolean }[] = [], ways = line.slice(1).map((b, i) => norm(line[i]!, b)), long = line.slice(1).map((b, i) => Math.hypot(b[0] - line[i]![0], b[1] - line[i]![1]));
    const mix = (a: P2, b: P2): P2 => { const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
    let start = line[0]!, carry: P2 | undefined;
    ways.forEach((n, i) => {
      const a = line[i]!, b = line[i + 1]!, after = ways[i + 1];
      if (o.soft) { strips.push({ a, b, na: ways[i - 1] ? mix(ways[i - 1]!, n) : n, nb: after ? mix(n, after) : n, edge: false }); return; }
      let end = b;
      const turn = after ? Math.acos(Math.max(-1, Math.min(1, n[0] * after[0] + n[1] * after[1]))) : 0, r = (this.q === 3 || (this.q === 2 && top > 1.4)) && turn > 0.3 ? Math.min(o.bevel ?? Math.min(0.4, 0.03 + top * 0.05), long[i]! * 0.35, long[i + 1]! * 0.35) : 0;
      if (r > 0) end = [b[0] - ((b[0] - a[0]) / long[i]!) * r, b[1] - ((b[1] - a[1]) / long[i]!) * r];
      strips.push({ a: start, b: end, na: carry ?? n, nb: n, edge: false });
      start = b; carry = undefined;
      if (r > 0) { const c = line[i + 2]!; start = [b[0] + ((c[0] - b[0]) / long[i + 1]!) * r, b[1] + ((c[1] - b[1]) / long[i + 1]!) * r]; strips.push({ a: end, b: start, na: n, nb: after!, edge: true }); }
      else if (after && turn <= 0.3) strips[strips.length - 1]!.nb = carry = mix(n, after);
    });
    const height = snap(line.slice(1).reduce((s, b, i) => s + (Math.abs(ways[i]![0]) > 0.1 ? long[i]! : 0), 0) || 1), girth = snap(top * whole);
    let run = 0;
    for (const { a, b, na, nb, edge } of strips) {
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]), lid = Math.abs(na[0]) < 0.1 && !o.soft, n = lid || this.q < 2 ? 1 : Math.max(1, Math.min(10, Math.round(l / (this.q === 3 ? this.grid : this.grid * 1.7)))), rows: number[][] = [];
      const rings = lid && this.q === 3 && Math.abs(b[0] - a[0]) > this.grid * 1.5 ? 3 : n;
      for (let j = 0; j <= rings; j++) {
        const k = j / rings, r = a[0] + (b[0] - a[0]) * k, h = a[1] + (b[1] - a[1]) * k, nr = na[0] + (nb[0] - na[0]) * k, nh = na[1] + (nb[1] - na[1]) * k;
        rows.push(Array.from({ length: seg + 1 }, (_, i) => {
          const t = from + (i / seg) * whole, s = Math.sin(t), c = Math.cos(t);
          // round the side the face has no end, hence the minus. On a lid only the way in from the rim counts
          return this.put([r * s, h, r * c], [nr * s, nh, nr * c], edge ? NOWHERE : lid ? [Math.max(0, Math.max(a[0], b[0]) - r), 500, 1000, 1000] : [(i / seg) * girth, Math.min(height, run + l * k), -girth, height], edge);
        }));
      }
      if (!lid && !edge) run += l;
      for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
        const p = rows[j]!, q = rows[j + 1]!, r0 = a[0] + (b[0] - a[0]) * (j / rings), r1 = a[0] + (b[0] - a[0]) * ((j + 1) / rings);
        if (r1 > 1e-6) this.tri(p[i]!, q[i + 1]!, q[i]!);
        if (r0 > 1e-6) this.tri(p[i]!, p[i + 1]!, q[i + 1]!);
      }
    }
    return this;
  }
  cyl(top: number, bottom: number, h: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    return this.lathe([[0, -h / 2], [bottom, -h / 2], [top, h / 2], [0, h / 2]], x, y, z, color, o);
  }
  /** round, lying along +z */
  tube(r: number, l: number, x: number, y: number, z: number, color: string, o: Opt = {}): this { return this.cyl(r, r, l, x, y, z, color, { ...o, rx: Math.PI / 2 + (o.rx ?? 0) }); }
  /** round, lying across */
  axle(r: number, l: number, x: number, y: number, z: number, color: string, o: Opt = {}): this { return this.cyl(r, r, l, x, y, z, color, { ...o, rz: Math.PI / 2 }); }
  ball(r: number, x: number, y: number, z: number, color: string, o: Opt & { /** height compared with its width */ flat?: number } = {}): this {
    const n = Math.max(3, Math.round(this.segs(r, o) / 2)), f = o.flat ?? 1;
    return this.lathe(Array.from({ length: n + 1 }, (_, i) => { const a = (i / n) * Math.PI; return [Math.max(0, r * Math.sin(a)), -r * f * Math.cos(a)] as [number, number]; }), x, y, z, color, { skin: PLAIN, ...o, soft: true });
  }
  /** upper half of a ball on a short wall */
  dome(r: number, h: number, wall: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    const n = this.q === 3 ? 7 : 4;
    return this.lathe([[r, 0], ...(wall > 0 ? [[r, wall] as [number, number]] : []), ...Array.from({ length: n }, (_, i) => { const a = ((i + 1) / n) * Math.PI / 2; return [Math.max(0, r * Math.cos(a)), wall + h * Math.sin(a)] as [number, number]; })], x, y, z, color, { ...o, soft: true });
  }
  /** ring lying flat; `r` to the middle of its thickness */
  ring(r: number, thick: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    const n = this.q === 3 ? 8 : this.q ? 6 : 4;
    return this.lathe(Array.from({ length: n + 1 }, (_, i) => { const a = -Math.PI / 2 - Math.PI / n + (i / n) * Math.PI * 2; return [r + thick * Math.cos(a), thick * Math.sin(a)] as [number, number]; }), x, y, z, color, { skin: PLAIN, ...o, soft: true, seg: o.seg ?? Math.min(48, 8 + 9 * Math.sqrt(r)) });
  }

  /** A pipe through points, bent smoothly at each of them. `bend`: how early it starts to turn. */
  pipe(way: V3[], r: number, color: string, o: Opt & { bend?: number } = {}): this {
    if (!this.begin(0, 0, 0, color, { skin: PLAIN, lod: 2, ...o }, way.reduce((s, p, i) => (i ? s + len(sub(p, way[i - 1]!)) : 0), 0))) return this;
    const line: V3[] = [way[0]!], n = Math.max(4, Math.round(this.segs(r, { seg: Math.min(12, o.seg ?? 5 + r * 5) }) * (this.q === 3 ? 1 : 0.8)));
    for (let i = 1; i < way.length - 1; i++) {
      const p = way[i]!, a = sub(way[i - 1]!, p), c = sub(way[i + 1]!, p), d = Math.min(o.bend ?? r * 2.6, len(a) * 0.45, len(c) * 0.45), s = along(p, unit(a), d), e = along(p, unit(c), d), k = this.q === 3 ? 4 : 2;
      for (let j = 0; j <= k; j++) { const t = j / k, u = 1 - t; line.push([0, 1, 2].map((h) => u * u * s[h]! + 2 * u * t * p[h]! + t * t * e[h]!) as V3); }
    }
    line.push(way[way.length - 1]!);
    let side: V3 | undefined, last: number[] | undefined, run = 0;
    const whole = snap(line.reduce((s, p, i) => (i ? s + len(sub(p, line[i - 1]!)) : 0), 0) || 1), girth = snap(r * 6.283);
    line.forEach((p, i) => {
      const a = line[i - 1], b = line[i + 1], d = unit(a && b ? along(unit(sub(b, p)), unit(sub(p, a)), 1) : b ? sub(b, p) : sub(p, a!));
      side = unit(sub(side ?? (Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]), along([0, 0, 0], d, dot(side ?? (Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]), d))));
      const up = cross(d, side);
      if (a) run += len(sub(p, a));
      const ring = Array.from({ length: n + 1 }, (_, j) => { const t = (j / n) * Math.PI * 2, m = along(along([0, 0, 0], side!, Math.cos(t)), up, Math.sin(t)); return this.put(along(p, m, r), m, [(j / n) * girth, Math.min(whole, run), -girth, whole]); });
      if (last) for (let j = 0; j < n; j++) this.quad(last[j]!, last[j + 1]!, ring[j + 1]!, ring[j]!);
      if (!a || !b) { const cap = Array.from({ length: n }, (_, j) => { const t = (j / n) * Math.PI * 2; return this.put(along(p, along(along([0, 0, 0], side!, Math.cos(t)), up, Math.sin(t)), r), along([0, 0, 0], d, a ? 1 : -1), NOWHERE); }); for (let j = 1; j < n - 1; j++) if (a) this.tri(cap[0]!, cap[j]!, cap[j + 1]!); else this.tri(cap[0]!, cap[j + 1]!, cap[j]!); }
      last = ring;
    });
    return this;
  }
  rod(a: V3, b: V3, r: number, color: string, o: Opt = {}): this { return this.pipe([a, b], r, color, o); }
  /** cable that sags between two points */
  cable(a: V3, b: V3, sag: number, r = 0.2, color = "#1b1e21", o: Opt = {}): this {
    const n = this.q === 3 ? 7 : 4;
    return this.pipe(Array.from({ length: n + 1 }, (_, i) => { const k = i / n; return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k - sag * 4 * k * (1 - k), a[2] + (b[2] - a[2]) * k] as V3; }), r, color, { ...o, seg: 5 });
  }
}

// -------------------------------------------------------------------- shade

const CELLS_ACROSS = 40, STEPS = [1.3, 3, 6.5];
/**
 * How much of the sky each corner of a model sees. The model is thrown into a coarse grid, and each corner looks at how
 * much lies in front of it, near by and farther off. `floor`: there is ground under it, at height 0.
 */
class Dark {
  private n: V3; private low: V3; private cell: number; private levels: Float32Array[];
  constructor(parts: { k: Kit; up: number; /** how far in front the axis is that it turns around */ fore?: number; /** the same, seen from the part itself */ own?: number; /** it turns, so it counts as spread around the axis */ turns: boolean }[], floor: number | null) {
    const low: V3 = [1e9, 1e9, 1e9], top: V3 = [-1e9, -1e9, -1e9];
    for (const { k, up, fore = 0, own = 0, turns } of parts) for (let i = 0; i < k.pos.length; i += 3) {
      const r = turns ? Math.hypot(k.pos[i]!, k.pos[i + 2]! - own) : 0;
      [turns ? r : Math.abs(k.pos[i]!), k.pos[i + 1]! + up, (turns ? r : Math.abs(k.pos[i + 2]!)) + Math.abs(fore)].forEach((v, a) => { low[a] = Math.min(low[a]!, a === 1 ? v : -v); top[a] = Math.max(top[a]!, v); });
    }
    this.cell = Math.max(...top.map((v, a) => v - low[a]!)) / CELLS_ACROSS;
    this.low = low.map((v) => v - this.cell * 2) as V3;
    this.n = top.map((v, a) => Math.ceil((v - low[a]!) / this.cell) + 4) as V3;
    const [nx, ny, nz] = this.n, full = new Float32Array(nx * ny * nz), c = this.cell, area = c * c;
    const add = (x: number, y: number, z: number, a: number) => { const i = Math.floor((x - this.low[0]) / c), j = Math.floor((y - this.low[1]) / c), k = Math.floor((z - this.low[2]) / c); if (i >= 0 && j >= 0 && k >= 0 && i < nx && j < ny && k < nz) full[(k * ny + j) * nx + i]! += a / area; };
    for (const { k: { pos: p, idx }, up, fore = 0, own = 0, turns } of parts) for (let t = 0; t < idx.length; t += 3) {
      const [a, b, d] = [idx[t]! * 3, idx[t + 1]! * 3, idx[t + 2]! * 3], ux = p[b]! - p[a]!, uy = p[b + 1]! - p[a + 1]!, uz = p[b + 2]! - p[a + 2]!, vx = p[d]! - p[a]!, vy = p[d + 1]! - p[a + 1]!, vz = p[d + 2]! - p[a + 2]!;
      const size = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2, m = Math.max(1, Math.min(24, Math.ceil(Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz)) / c * 1.3)));
      for (let i = 0; i < m; i++) for (let j = 0; j < m - i; j++) for (let s = 0; s < (j < m - i - 1 ? 2 : 1); s++) {
        const u = (i + (s ? 2 / 3 : 1 / 3)) / m, v = (j + (s ? 2 / 3 : 1 / 3)) / m, x = p[a]! + ux * u + vx * v, y = p[a + 1]! + uy * u + vy * v + up, z = p[a + 2]! + uz * u + vz * v, w = size / (m * m);
        if (!turns) add(x, y, z + fore, w);
        else { const r = Math.hypot(x, z - own); for (let g = 0; g < 16; g++) add(r * Math.sin(g * 0.3927), y, r * Math.cos(g * 0.3927) + fore, w / 16); }
      }
    }
    for (let i = 0; i < full.length; i++) full[i] = Math.min(1, full[i]!);
    if (floor !== null) for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) if (this.low[1] + (j + 1) * c <= floor + 1e-6 && this.low[1] + (j + 2) * c > floor) for (let i = 0; i < nx; i++) full[(k * ny + j) * nx + i] = 1;
    // what lies within so many cells of each: three sizes
    this.levels = STEPS.map((s) => { const r = Math.max(1, Math.round(s)); let g: Float32Array = full; for (const [step, count] of [[1, nx], [nx, ny], [nx * ny, nz]] as const) g = Dark.blur(g, step, count, r); return g; });
  }
  /** Sum over `r` cells to each side along one axis, for the first two axes, and the mean for all. */
  private static blur(g: Float32Array, step: number, n: number, r: number): Float32Array {
    const out = new Float32Array(g.length), w = 2 * r + 1;
    for (let i = 0; i < g.length; i++) {
      if (Math.floor(i / step) % n) continue; // the first of each line
      let sum = 0;
      for (let k = 0; k < Math.min(n, r); k++) sum += g[i + k * step]!;
      for (let k = 0; k < n; k++) { if (k + r < n) sum += g[i + (k + r) * step]!; if (k - r - 1 >= 0) sum -= g[i + (k - r - 1) * step]!; out[i + k * step] = sum / w; }
    }
    return out;
  }
  private get(g: Float32Array, x: number, y: number, z: number): number {
    const [nx, ny, nz] = this.n, c = this.cell, a = Math.max(0, Math.min(nx - 1.001, (x - this.low[0]) / c - 0.5)), b = Math.max(0, Math.min(ny - 1.001, (y - this.low[1]) / c - 0.5)), d = Math.max(0, Math.min(nz - 1.001, (z - this.low[2]) / c - 0.5));
    const i = Math.floor(a), j = Math.floor(b), k = Math.floor(d), u = a - i, v = b - j, w = d - k, o = (k * ny + j) * nx + i, s = nx * ny;
    const row = (q: number) => (g[q]! * (1 - u) + g[q + 1]! * u) * (1 - v) + (g[q + nx]! * (1 - u) + g[q + nx + 1]! * u) * v;
    return row(o) * (1 - w) + row(o + s) * w;
  }
  /** From 0, buried, to 1, in the open. */
  open(x: number, y: number, z: number, nx: number, ny: number, nz: number): number {
    let dark = 0;
    STEPS.forEach((s, i) => { const r = Math.max(1, Math.round(s)), d = (r + 1.9) * this.cell, w = 2 * r + 1; dark += Math.min(1, this.get(this.levels[i]!, x + nx * d, y + ny * d, z + nz * d) * w) * [0.35, 0.5, 0.6][i]!; });
    return Math.exp(-dark * 1.15);
  }
}

/** The versions of a part in one geometry. `userData.lod` says where each of them is in the list of triangles, from the bare shape to the full one. */
export function pack(k: Kits, dark: Dark | null, up = 0): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry(), all = (f: (k: Kit) => number[]) => { const out: number[] = []; for (const q of k) { const from = f(q); for (let i = 0; i < from.length; i++) out.push(from[i]!); } return out; };
  const pos = all((q) => q.pos), nor = all((q) => q.nor), col = all((q) => q.col), idx: number[] = [], lod: { start: number; count: number }[] = [];
  let base = 0;
  for (const q of k) { lod.push({ start: idx.length, count: q.idx.length }); for (const i of q.idx) idx.push(i + base); base += q.pos.length / 3; }
  if (dark) for (let i = 0; i < pos.length / 3; i++) col[i * 4 + 3] = Math.round(255 * dark.open(pos[i * 3]!, pos[i * 3 + 1]! + up, pos[i * 3 + 2]!, nor[i * 3]!, nor[i * 3 + 1]!, nor[i * 3 + 2]!));
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("color", new THREE.Uint8BufferAttribute(col, 4, true)); // roots of the colour, and how open it lies
  g.setAttribute("info", new THREE.Uint8BufferAttribute(all((q) => q.info), 4)); // team, glow in 1/100, surface + 16 * a number of its own, how it moves
  g.setAttribute("face", new THREE.Float32BufferAttribute(all((q) => q.face), 4));
  g.setAttribute("move", new THREE.Float32BufferAttribute(all((q) => q.move), 4));
  g.setIndex(idx);
  g.userData = { lod, track: k[3].track, tips: k[3].tips, tool: k[3].tool };
  return g;
}

export type Kits = [Kit, Kit, Kit, Kit];
/** Packs the parts of one model, with the shade they throw on each other. `ty`: how high the turret sits, and `tz` how far in front of the middle. ground: it stands on the ground. */
export function assemble(body: Kits, turret: Kits | undefined, ty: number, tz: number, ground: boolean): { body: THREE.BufferGeometry; turret?: THREE.BufferGeometry } {
  const low = ground ? 0 : null;
  const b = pack(body, new Dark([{ k: body[1], up: 0, turns: false }, ...(turret ? [{ k: turret[1], up: ty, fore: tz, turns: true }] : [])], low));
  return turret ? { body: b, turret: pack(turret, new Dark([{ k: turret[1], up: 0, turns: false }, { k: body[1], up: -ty, own: tz, turns: true }], null)) } : { body: b };
}
/** A part that moves on its own, such as a leg. */
export const single = (k: Kits): THREE.BufferGeometry => pack(k, new Dark([{ k: k[1], up: 0, turns: false }], null));
