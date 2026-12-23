import * as THREE from "three";
import type { DefId } from "../sim/defs.ts";

/** The size of a face is a whole number of 1/64, so that the shader can get it back exactly. */
export const GRID = 64;
const snap = (v: number) => Math.round(v * GRID) / GRID;
/** What the shader paints on a surface: armour plates with seams, track links, nothing, a grille, solar cells. */
const PLATE = 0, LINKS = 1, PLAIN = 2, GRILLE = 3, CELLS = 4;
type Opt = { rx?: number; ry?: number; rz?: number; /** shrink the top */ taper?: number | [number, number]; team?: boolean; glow?: number; skin?: number; /** small part, left out when the camera is far away */ fine?: boolean };
type Buf = { pos: number[]; nor: number[]; col: number[]; info: number[]; face: number[] };
const FLOATS = { pos: 3, nor: 3, col: 3, info: 3, face: 4 } as const, NAMES = { pos: "position", nor: "normal", col: "color", info: "info", face: "face" } as const;

/** Tiny modelling kit: coloured boxes and cylinders merged into one flat-shaded mesh. +z is forward. */
export class Kit {
  /** what it leaves on the ground: distance from the middle and width of each belt */
  track: [number, number] | null = null;
  private big: Buf = { pos: [], nor: [], col: [], info: [], face: [] };
  private small: Buf = { pos: [], nor: [], col: [], info: [], face: [] };

  /** @param face where a corner lies on its face, and how large that face is. Seams and worn edges follow from it. */
  private add(g: THREE.BufferGeometry, x: number, y: number, z: number, color: string, o: Opt, face: (i: number, uv: THREE.BufferAttribute) => [number, number, number, number]): this {
    const uv = g.getAttribute("uv") as THREE.BufferAttribute, f = new Float32Array(uv.count * 4);
    for (let i = 0; i < uv.count; i++) f.set(face(i, uv), i * 4);
    g.setAttribute("face", new THREE.BufferAttribute(f, 4));
    if (o.taper !== undefined) {
      const [tx, tz] = Array.isArray(o.taper) ? o.taper : [o.taper, o.taper], p = g.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * tx, p.getY(i), p.getZ(i) * tz);
    }
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, "YXZ")).setPosition(x, y, z));
    const flat = g.index ? g.toNonIndexed() : g, to = o.fine ? this.small : this.big;
    flat.computeVertexNormals();
    const p = flat.getAttribute("position"), n = flat.getAttribute("normal"), q = flat.getAttribute("face"), c = new THREE.Color(color);
    for (let i = 0; i < p.count; i++) {
      to.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      to.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      to.col.push(c.r, c.g, c.b);
      to.info.push(o.team ? 1 : 0, o.glow ?? 0, o.skin ?? PLATE);
      to.face.push(q.getX(i), q.getY(i), snap(q.getZ(i)), snap(q.getW(i)));
    }
    return this;
  }
  box(w: number, h: number, l: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    const size = [[l, h], [l, h], [w, l], [w, l], [w, h], [w, h]] as const; // the order three.js builds the sides in
    return this.add(new THREE.BoxGeometry(w, h, l), x, y, z, color, o, (i, uv) => { const [a, b] = size[i >> 2]!; return [uv.getX(i) * a, uv.getY(i) * b, a, b]; });
  }
  cyl(top: number, bottom: number, h: number, seg: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    const r = Math.max(top, bottom), side = (seg + 1) * 2, around = r * 6.283;
    // round the side the face has no end, hence the minus, and treads run forwards over the top of a wheel. On a lid only the way in from the rim counts.
    return this.add(new THREE.CylinderGeometry(top, bottom, h, seg), x, y, z, color, o, (i, uv) => {
      if (top > 0 && i < side) return [(o.skin === LINKS ? 1 - uv.getX(i) : uv.getX(i)) * around, uv.getY(i) * h, -around, h];
      const rim = Math.hypot(uv.getX(i) - 0.5, uv.getY(i) - 0.5) * 2;
      return top > 0 ? [(1 - rim) * r, 500, 1000, 1000] : [500, 500, 1000, 1000];
    });
  }
  ball(r: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    return this.add(new THREE.IcosahedronGeometry(r, 2), x, y, z, color, { skin: PLAIN, ...o }, () => [500, 500, 1000, 1000]);
  }
  /** barrel lying along +z */
  tube(r: number, l: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    return this.cyl(r, r, l, 9, x, y, z, color, { rx: Math.PI / 2, ...o });
  }
  /** rod between two points: aerials, struts, cables */
  rod(a: [number, number, number], b: [number, number, number], r: number, color: string, o: Opt = {}): this {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], flat = Math.hypot(dx, dz);
    return this.cyl(r, r, Math.hypot(flat, dy), 5, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2, color, { skin: PLAIN, fine: true, ry: Math.atan2(dx, dz), rx: Math.atan2(flat, dy), ...o });
  }
  /** cable that sags between two points */
  cable(a: [number, number, number], b: [number, number, number], sag: number, r = 0.22): this {
    const at = (k: number): [number, number, number] => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k - sag * 4 * k * (1 - k), a[2] + (b[2] - a[2]) * k];
    for (let i = 0; i < 5; i++) this.rod(at(i / 5), at((i + 1) / 5), r, K);
    return this;
  }
  /** a side view, corners as [z, y], pulled out to a width along x */
  slab(side: [number, number][], w: number, x: number, color: string, o: Opt = {}): this {
    const pos: number[] = [], uv: number[] = [], face: number[] = [], n = side.length;
    const put = (px: number, [z, y]: [number, number], f: [number, number, number, number]) => { pos.push(px, y, z); uv.push(0, 0); face.push(...f); };
    let run = 0;
    side.forEach((a, i) => {
      const b = side[(i + 1) % n]!, l = Math.hypot(b[0] - a[0], b[1] - a[1]), h = w / 2;
      for (const [px, p, u, v] of [[h, a, w, run], [-h, a, 0, run], [h, b, w, run + l], [h, b, w, run + l], [-h, a, 0, run], [-h, b, 0, run + l]] as const) put(px, p as [number, number], [u, v, w, -1000]);
      run += l;
    });
    for (const s of [1, -1]) for (let i = 1; i < n - 1; i++) for (const p of s > 0 ? [side[0]!, side[i]!, side[i + 1]!] : [side[0]!, side[i + 1]!, side[i]!]) put((s * w) / 2, p, [500, 500, 1000, 1000]);
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    return this.add(g, x, 0, 0, color, o, (i) => face.slice(i * 4, i * 4 + 4) as [number, number, number, number]);
  }
  /** The middle of what is foremost: on a turret, where the gun ends. There are two if nothing lies right in front. */
  private tips(): { x: number; y: number; z: number }[] {
    const p = [...this.big.pos, ...this.small.pos], at: [number, number][] = [];
    let z = -Infinity;
    for (let i = 2; i < p.length; i += 3) z = Math.max(z, p[i]!);
    for (let i = 2; i < p.length; i += 3) if (p[i]! > z - 0.4) at.push([p[i - 2]!, p[i - 1]!]);
    const mid = (v: number[]) => (Math.min(...v) + Math.max(...v)) / 2, two = !at.some(([x]) => Math.abs(x) < 0.1);
    return (two ? [at.filter(([x]) => x > 0), at.filter(([x]) => x < 0)] : [at]).filter((g) => g.length).map((g) => ({ x: mid(g.map(([x]) => x)), y: mid(g.map(([, y]) => y)), z }));
  }
  /** The small parts come last, so a far camera can stop drawing before them: `userData.far` is where. */
  geo(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    for (const k of Object.keys(FLOATS) as (keyof Buf)[]) g.setAttribute(NAMES[k], new THREE.Float32BufferAttribute([...this.big[k], ...this.small[k]], FLOATS[k]));
    g.userData = { far: this.big.pos.length / 3, track: this.track, tips: this.tips() };
    return g;
  }
}

const D = "#3a4147", M = "#626b72", L = "#959da2", B = "#86693f", K = "#1f2327", W = "#ffffff", STEEL = "#a9b0b3", RUST = "#5a4030";
const T: Opt = { team: true };
const G = (g: number): Opt => ({ team: true, glow: g, skin: PLAIN });
const F: Opt = { fine: true }, P: Opt = { fine: true, skin: PLAIN };
type V3 = [number, number, number];

/** Running gear on both sides: a belt with links, road wheels, and a guard above. */
const treads = (k: Kit, w: number, l: number, h: number, off: number) => {
  k.track = [off, w];
  const e = l / 2, n = Math.max(3, Math.round((l - h) / (h * 0.92)));
  for (const s of [-1, 1]) {
    k.slab([[-e, h * 0.58], [-e + h * 0.45, h * 0.96], [e - h * 0.45, h * 0.96], [e, h * 0.58], [e - h * 0.62, 0], [-e + h * 0.62, 0]], w, s * off, K, { skin: LINKS });
    k.box(w * 0.86, h * 0.16, l * 0.84, s * off, h * 1.05, 0, D);
    for (let i = 0; i < n; i++) k.cyl(h * 0.36, h * 0.36, 0.4, 9, s * (off + w / 2), h * 0.4, (i / (n - 1) - 0.5) * (l - h * 1.5), M, { ...F, rz: Math.PI / 2 });
    k.box(0.25, h * 0.3, l * 0.8, s * (off + w / 2 + 0.05), h * 0.98, 0, M, F);
  }
  return k;
};
const pad = (k: Kit, s: number, h = 2) => {
  k.box(s, h, s, 0, h / 2, 0, D, { taper: 0.95 }).box(s * 0.86, 0.6, s * 0.86, 0, h + 0.2, 0, M);
  for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(s * 0.07, 0.7, s * 0.07, x * s * 0.445, h + 0.3, z * s * 0.445, "#b08d3c", F).cyl(0.35, 0.35, 0.5, 6, x * s * 0.445, h + 0.8, z * s * 0.445, K, P);
  return k;
};
/** round hatch with its hinge */
const hatch = (k: Kit, r: number, x: number, y: number, z: number, c = M) => k.cyl(r * 0.92, r, 0.35, 10, x, y + 0.17, z, c, F).box(r * 0.5, 0.3, 0.4, x, y + 0.35, z - r, D, P).box(r * 0.2, 0.25, r * 0.8, x, y + 0.45, z, D, P);
const vent = (k: Kit, w: number, l: number, x: number, y: number, z: number, o: Opt = {}) => k.box(w, 0.35, l, x, y, z, K, { fine: true, skin: GRILLE, ...o });
const aerial = (k: Kit, x: number, y: number, z: number, h: number) => k.rod([x, y, z], [x - h * 0.05, y + h, z - h * 0.16], 0.09, K).cyl(0.2, 0.3, 0.7, 6, x, y + 0.3, z, D, P);
const lamp = (k: Kit, x: number, y: number, z: number, s = 0.7) => k.box(s, s * 0.7, 0.3, x, y, z, "#ffe9b8", { ...P, glow: 1.3 }).box(s * 1.35, s, 0.3, x, y, z - 0.2, D, P);
const pipe = (k: Kit, x: number, y: number, z: number, l: number, r = 0.4) => k.tube(r, l, x, y, z, RUST, P).tube(r * 1.25, l * 0.3, x, y, z - l * 0.2, D, P);

export interface Model { body: THREE.BufferGeometry; turret?: THREE.BufferGeometry; /** turret pivot height */ ty?: number }

const make: Record<DefId, () => Model> = {
  commander: () => {
    const k = new Kit();
    for (const s of [-1, 1]) {
      k.box(3.4, 7, 4, s * 4, 4.2, 0, M, { taper: 0.8 }).box(4.4, 1.8, 7, s * 4, 0.9, 1, D).box(2, 4, 2.4, s * 4, 8.6, 0, D);
      k.box(3, 2.6, 0.8, s * 4, 4.6, 2, L, { ...F, taper: 0.8 }).cyl(0.9, 0.9, 4.2, 9, s * 4, 7.4, 0, K, { ...F, rz: Math.PI / 2 }).box(1.2, 1, 1.6, s * 4 - 1.2, 0.7, 4.9, M, F).box(1.2, 1, 1.6, s * 4 + 1.2, 0.7, 4.9, M, F).rod([s * 5.4, 2, -1.4], [s * 5, 7.6, -1.6], 0.28, STEEL).rod([s * 2.6, 2, -1.4], [s * 3, 7.6, -1.6], 0.28, STEEL);
    }
    k.box(9, 3, 5.5, 0, 10.6, 0, D).box(5, 1.4, 0.5, 0, 10.6, 2.8, "#b08d3c", F);
    const t = new Kit().box(11, 6, 7.5, 0, 3, 0, M, { taper: [1.12, 0.85] }).box(8, 1.2, 7.7, 0, 5, 0.1, W, T).box(3.4, 3.2, 3.8, 0, 7.6, 0.4, L, { taper: 0.75 }).box(2.6, 0.8, 0.5, 0, 7.8, 2.3, W, G(1.6));
    for (const s of [-1, 1]) {
      t.box(4, 4.6, 5, s * 7.6, 4, 0, W, { ...T, taper: 0.8 }).box(2.4, 5, 2.6, s * 7.8, 0.4, 0.6, D);
      t.box(4.3, 0.7, 5.3, s * 7.6, 2, 0, D, F).box(2.6, 3, 1.6, s * 2.6, 3.4, -4, D, { ...F, taper: 0.8 }).cyl(0.8, 0.6, 1.6, 9, s * 2.6, 5.2, -4.4, RUST, P).cable([s * 1.5, 7, -1.2], [s * 5.6, 5.4, -1.8], 0.7, 0.25).box(2.2, 1.6, 0.5, s * 2.7, 2.2, 3.7, D, F);
    }
    vent(t, 3.4, 1.6, 0, 6.1, -2.4);
    t.box(3.6, 0.5, 4, 0, 9.1, 0.3, D, F).tube(1.4, 9, 7.8, -0.6, 5, K).tube(0.8, 2, 7.8, -0.6, 10, W, G(1.4)).box(2.8, 2.2, 6, -7.8, -0.6, 3.4, B).box(1.2, 1.2, 2, -7.8, -0.6, 7, W, G(1.2)).cyl(0.2, 0.3, 6, 5, -3, 11, -2, D, { skin: PLAIN });
    for (const z of [2.6, 4.4, 6.2]) t.tube(1.75, 0.6, 7.8, -0.6, z, M, F);
    t.tube(0.35, 5.6, 7.8, 0.9, 4.2, STEEL, P).box(0.5, 1.6, 2.2, -8.9, -0.6, 6.4, STEEL, F).box(0.5, 1.6, 2.2, -6.7, -0.6, 6.4, STEEL, F);
    aerial(t, 2.4, 6.4, -2.4, 4.6);
    return { body: k.geo(), turret: t.geo(), ty: 11.5 };
  },
  engineer: () => {
    const k = treads(new Kit(), 2.4, 11, 3, 3.9).box(6.4, 3.4, 9, 0, 3.6, -0.4, "#a8803c", { taper: 0.85 }).box(5, 2.6, 3.4, 0, 6, 1.6, D, { taper: 0.8 }).box(5.2, 0.6, 4, 0, 5.5, -2.6, W, T);
    k.box(3.6, 1.2, 0.3, 0, 6.2, 3.1, "#20404c", { ...P, rx: -0.25, glow: 0.35 }).box(4.4, 0.5, 0.5, 0, 2.6, 4.4, K, F).box(1.6, 1.5, 3, -2.2, 6.4, -3, D, F).cyl(0.75, 0.75, 2.8, 9, 1.8, 6.6, -3.2, STEEL, { ...F, rx: Math.PI / 2 }).cyl(0.3, 0.38, 2, 7, 2.6, 7.4, -0.2, RUST, P).cyl(0.4, 0.4, 0.45, 8, -1.6, 7.6, 1.4, "#ffb347", { ...P, glow: 1.4 });
    vent(k, 2.6, 1.4, 0, 5.7, -4.4);
    for (const s of [-1, 1]) { lamp(k, s * 2.4, 4.6, 4.2); for (let i = 0; i < 4; i++) k.box(0.1, 0.9, 0.9, s * 3.22, 3.2, -3.4 + i * 1.8, K, { ...P, rx: 0.7 }); }
    const t = new Kit().box(1.6, 1.6, 7, 0, 1.4, 2.2, L, { rx: -0.35 }).box(2.6, 2, 2, 0, 2.6, 5.6, D).box(1.4, 0.8, 0.8, 0, 2.6, 6.8, W, G(1.6));
    t.rod([0.6, 0.4, -0.6], [0.6, 3, 4], 0.24, STEEL).rod([-0.6, 0.4, -0.6], [-0.6, 3, 4], 0.24, STEEL).cyl(1.3, 1.5, 0.8, 10, 0, 0.3, 0, K, F).cable([1, 1.2, -0.8], [1, 3.4, 5], -0.5, 0.16);
    for (const s of [-1, 1]) t.box(0.4, 0.8, 1.8, s * 1.2, 2.6, 7, STEEL, { ...F, ry: -s * 0.25 });
    return { body: k.geo(), turret: t.geo(), ty: 5.4 };
  },
  scout: () => {
    const k = new Kit().box(4, 1.8, 8, 0, 2.2, 0, M, { taper: [0.7, 0.8] }).box(2.4, 0.7, 5, 0, 3.4, -0.4, W, T).cyl(0.1, 0.2, 5, 5, -1, 6, -2.4, D, { skin: PLAIN });
    for (const x of [-1, 1]) for (const z of [-2.6, 2.6]) k.cyl(1.55, 1.55, 1.1, 12, x * 2.5, 1.55, z, K, { rz: Math.PI / 2, skin: LINKS }).cyl(0.8, 0.8, 0.3, 8, x * 3.08, 1.55, z, STEEL, { ...F, rz: Math.PI / 2 }).box(1.3, 0.25, 3.2, x * 2.5, 3.2, z, D, F).rod([x * 1.4, 2.6, z], [x * 2.2, 1.6, z], 0.2, STEEL);
    k.track = [2.5, 1.1];
    k.box(2.6, 0.35, 0.4, 0, 1.7, 4.2, K, F).rod([-1.2, 3.6, -3], [-1.2, 4.8, -2.4], 0.12, K).rod([1.2, 3.6, -3], [1.2, 4.8, -2.4], 0.12, K).rod([-1.2, 4.8, -2.4], [1.2, 4.8, -2.4], 0.12, K).box(1, 0.8, 1.4, 0.9, 3.9, -3, B, F).cyl(0.95, 0.95, 0.5, 10, 0, 2.6, -4, K, { ...P, rx: Math.PI / 2 });
    lamp(k, 1.1, 2.6, 4, 0.5); lamp(k, -1.1, 2.6, 4, 0.5);
    return { body: k.geo(), turret: new Kit().box(1.6, 1, 2.4, 0, 0.5, 0, D).tube(0.3, 3, 0, 0.6, 2, K).box(0.25, 1.4, 1.2, 0.95, 0.8, 0.5, M, F).box(0.25, 1.4, 1.2, -0.95, 0.8, 0.5, M, F).box(0.7, 0.7, 0.9, 0.5, 1.2, -0.6, B, F).tube(0.42, 0.7, 0, 0.6, 2.6, D, P).geo(), ty: 3.7 };
  },
  raider: () => {
    const k = treads(new Kit(), 2, 11, 2.4, 3.6).box(5.6, 2.4, 10.4, 0, 2.9, 0.2, M, { taper: [0.8, 0.72] }).box(3.6, 0.6, 3.4, 0, 4.2, -2.8, W, T).box(4.6, 0.4, 0.5, 0, 2.6, 5.2, W, G(1));
    vent(k, 2.6, 1.2, 0, 4.6, -3.4); vent(k, 2.6, 0.9, 0, 4.6, -2);
    for (const s of [-1, 1]) { pipe(k, s * 1.9, 3.3, -4.8, 2.4, 0.42); k.box(1.4, 0.3, 3.2, s * 3.5, 3.1, 2, L, F).box(1.1, 0.7, 1.7, s * 3.5, 3.3, -1.6, B, F); lamp(k, s * 1.8, 3.6, 4.2, 0.5); }
    const t = new Kit().box(4, 1.8, 4.8, 0, 0.9, -0.2, L, { taper: 0.75 }).tube(0.42, 5.4, 0.8, 0.9, 4, K).tube(0.42, 5.4, -0.8, 0.9, 4, K).box(1.4, 0.4, 2.2, 0, 1.9, -0.6, W, T);
    for (const s of [-1, 1]) t.tube(0.6, 1.1, s * 0.8, 0.9, 6.3, D, F).tube(0.62, 0.5, s * 0.8, 0.9, 3, M, F);
    t.box(3, 1.3, 0.6, 0, 0.9, 2.2, D, F).box(2.6, 0.9, 1.2, 0, 0.8, -2.8, B, F).box(0.5, 0.45, 0.6, -1.1, 2, 0.9, K, P);
    aerial(t, 1.2, 1.7, -1.8, 3.6);
    return { body: k.geo(), turret: t.geo(), ty: 4.1 };
  },
  tank: () => {
    const k = treads(new Kit(), 3.2, 15.4, 3.6, 5.3).box(8.6, 3.6, 14.4, 0, 4.1, 0, M, { taper: [0.86, 0.8] }).box(2.4, 1, 12.6, 5.4, 4.5, 0, W, T).box(2.4, 1, 12.6, -5.4, 4.5, 0, W, T).box(6, 1.2, 3.2, 0, 6, -5, D);
    vent(k, 2.3, 2.3, 1.4, 6.6, -5); vent(k, 2.3, 2.3, -1.4, 6.6, -5);
    for (const s of [-1, 1]) {
      pipe(k, s * 2.6, 4.6, -7.4, 3, 0.55); lamp(k, s * 2.7, 5, 6.7, 0.8);
      k.rod([s * 1.6, 3.4, 7.2], [s * 1.6, 3.4, 7.9], 0.3, STEEL).box(1.7, 0.9, 2.2, s * 5.4, 5.3, -4.6, B, F).tube(0.18, 7, s * 5.9, 5.15, 1.2, STEEL, P).box(0.3, 0.9, 2.6, s * 6.9, 3.4, 4.6, M, F).box(0.3, 0.9, 2.6, s * 6.9, 3.4, 1.4, M, F);
    }
    k.box(3.2, 0.4, 0.8, 0, 5.4, 5.6, D, { ...F, rx: 0.5 }).tube(0.5, 7.4, 0, 3.1, 7.2, STEEL, { ...F, rx: 0, rz: Math.PI / 2 });
    const t = new Kit().box(7.6, 3, 8.2, 0, 1.5, -0.6, L, { taper: [0.74, 0.78] }).tube(0.95, 10, 0, 1.6, 7.6, D).tube(1.25, 2, 0, 1.6, 12, K).box(3.6, 0.6, 3.6, 0, 3.2, -1.2, W, T).cyl(0.9, 1, 0.9, 8, 1.8, 3.4, -2.2, D);
    t.box(3.4, 2.4, 1.6, 0, 1.6, 3.2, D, { ...F, taper: 0.8 }).tube(1.15, 1.8, 0, 1.6, 7, M, F).tube(0.75, 0.2, 0, 1.6, 13.05, "#08090a", P).box(5.6, 1.6, 1.8, 0, 1.4, -5, D, F).rod([-1.6, 3.2, 1.2], [-1.6, 4, 1.2], 0.3, K).box(0.7, 0.55, 0.9, -1.7, 3.4, 1.2, K, F).box(0.5, 0.1, 0.6, -1.7, 3.45, 1.66, "#8fd8ff", { ...P, glow: 0.7 });
    for (const s of [-1, 1]) for (let i = 0; i < 3; i++) t.tube(0.26, 1, s * 3.5, 1.9, 1.2 - i * 0.7, K, { ...P, ry: s * 0.7, rx: Math.PI / 2 - 0.4 });
    hatch(t, 0.95, -1.5, 3, -2.6); aerial(t, 2.8, 2.6, -3.4, 5.4);
    return { body: k.geo(), turret: t.geo(), ty: 5.9 };
  },
  artillery: () => {
    const k = treads(new Kit(), 2.8, 14, 3.2, 4.6).box(7.4, 2.8, 13, 0, 3.7, 0, M, { taper: 0.88 }).box(7, 1.8, 3.6, 0, 5.4, 4, D, { taper: 0.8 }).box(4.4, 0.6, 4, 0, 5.3, -4, W, T);
    k.box(4.4, 0.7, 0.3, 0, 5.8, 5.7, "#20404c", { ...P, rx: -0.35, glow: 0.3 }); vent(k, 3.2, 1.6, 0, 6.35, 3.8);
    for (const s of [-1, 1]) {
      lamp(k, s * 2.6, 4.4, 6.5); k.box(1.2, 1.2, 5, s * 2.9, 5.6, -0.2, B, F).box(0.8, 3.6, 0.8, s * 2.6, 2.8, -6.8, D, { ...F, rx: 0.4 }).box(1.8, 0.4, 1.8, s * 2.6, 1, -7.6, M, F).rod([s * 2.6, 4.6, -6], [s * 2.6, 1.4, -7.4], 0.25, STEEL);
      for (let i = 0; i < 3; i++) k.tube(0.42, 2.6, s * 4.6, 3.9, -4 + i * 3, "#b9a35c", P);
    }
    const t = new Kit().box(5, 3, 5.6, 0, 1.4, -1.6, L, { taper: 0.8 }).tube(1.15, 15, 0, 5, 4.4, D, { rx: Math.PI / 2 - 0.5 }).tube(1.5, 2.6, 0, 8.4, 10.7, K, { rx: Math.PI / 2 - 0.5 }).box(5.2, 0.7, 2, 0, 2.4, -3, W, T);
    t.tube(1.5, 5, 0, 2.9, 0.6, M, { ...F, rx: Math.PI / 2 - 0.5 }).tube(0.42, 7, 0.95, 4.9, 2.6, STEEL, { ...P, rx: Math.PI / 2 - 0.5 }).tube(0.42, 7, -0.95, 4.9, 2.6, STEEL, { ...P, rx: Math.PI / 2 - 0.5 }).tube(1.7, 0.5, 0, 7.9, 9.7, M, { ...F, rx: Math.PI / 2 - 0.5 }).box(3, 1.4, 1.4, 0, 1.6, -5, D, F).cyl(2.9, 3.1, 0.5, 14, 0, 0.1, -0.6, K, F);
    for (const s of [-1, 1]) t.box(0.5, 3.4, 3, s * 2, 2.6, 0.2, M, { ...F, taper: [1, 0.5] });
    aerial(t, -1.8, 2.8, -3, 4.4);
    return { body: k.geo(), turret: t.geo(), ty: 5.2 };
  },
  flak: () => {
    const k = treads(new Kit(), 2.4, 12, 2.8, 4).box(6.6, 2.8, 11, 0, 3.4, 0, M, { taper: 0.85 }).box(5, 0.6, 3, 0, 5, 3, W, T);
    vent(k, 3.6, 1.6, 0, 4.9, -3.8);
    for (const s of [-1, 1]) { lamp(k, s * 2.2, 4, 5.4, 0.6); pipe(k, s * 2.2, 3.7, -5.6, 2.2, 0.45); k.box(1, 1, 2.2, s * 4, 3.6, 2.6, B, F).box(0.3, 0.8, 4, s * 5.2, 2.6, 0, M, F); }
    const t = new Kit().box(3, 2.4, 3.6, 0, 1.2, 0, D);
    for (const s of [-1, 1]) {
      t.box(2.6, 2.6, 6, s * 2.7, 2.6, 0.6, L, { rx: -0.6 }).box(1.8, 1.8, 0.6, s * 2.7, 4.3, 3.1, W, G(0.9));
      for (const [x, y] of [[-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]] as const) t.tube(0.36, 1.1, s * 2.7 + x, 4.35 + y * 0.82, 3.35 + y * -0.56, K, { ...P, rx: Math.PI / 2 - 0.6 });
      t.box(2.75, 0.4, 0.5, s * 2.7, 3.4, 0, D, { ...F, rx: -0.6 }).cable([s * 1.2, 1, -1.6], [s * 2.6, 1.2, -1.8], 0.4, 0.17);
    }
    t.cyl(0.25, 0.3, 1.8, 6, 0, 3.2, -0.6, D, P).box(2.4, 1.1, 0.35, 0, 4.2, -0.4, L, { ...F, rx: -0.3 }).box(1.4, 0.8, 1, 0, 2, 1.8, K, F);
    return { body: k.geo(), turret: t.geo(), ty: 4.8 };
  },
  jotun: () => {
    const k = new Kit();
    for (const [x, z] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const) {
      k.box(5, 17, 5, x * 14, 20, z * 9, M, { rz: x * 0.42, taper: 0.8 }).box(4.4, 18, 4.6, x * 18, 9, z * 11, D, { rz: -x * 0.1, taper: 1.2 }).box(9, 2.6, 10, x * 18.5, 1.3, z * 11.5, K, { taper: 0.8 }).box(3, 6, 5.4, x * 17.4, 14, z * 10.4, W, T);
      k.cyl(2.7, 2.7, 6.6, 12, x * 17, 17.4, z * 10, K, { ...F, rx: Math.PI / 2 }).cyl(1.4, 1.4, 7.2, 10, x * 17, 17.4, z * 10, STEEL, { ...F, rx: Math.PI / 2 }).rod([x * 13, 14, z * 6.4], [x * 18, 4, z * 8.6], 0.7, STEEL).rod([x * 8, 26, z * 6], [x * 15, 18.4, z * 7], 0.8, STEEL).cable([x * 9, 28, z * 11], [x * 18, 13, z * 13.4], 2, 0.4);
      for (const a of [-1, 0, 1]) k.box(2, 1.6, 3, x * 18.5 + a * 2.7, 0.8, z * 11.5 + 5.6, M, { ...F, taper: 0.7 }).box(2, 1.6, 3, x * 18.5 + a * 2.7, 0.8, z * 11.5 - 5.6, M, { ...F, taper: 0.7 });
    }
    k.box(18, 8, 24, 0, 27, 0, D, { taper: 0.85 }).cyl(7, 8, 4, 12, 0, 32, 0, M).cyl(7.6, 7.6, 0.8, 16, 0, 33, 0, K, F);
    for (const s of [-1, 1]) { k.box(0.7, 3.6, 14, s * 9, 26.4, 0, K, { fine: true, skin: GRILLE }).box(6, 3, 0.8, s * 4.5, 26, 12, M, F); lamp(k, s * 4.5, 24, 12.6, 1.6); }
    const t = new Kit().box(22, 9, 26, 0, 5, -2, M, { taper: [0.72, 0.74] }).box(16.4, 1, 14, 0, 9.8, -3, W, T).box(9, 5, 7, 0, 5, 12, L, { taper: 0.7 }).box(5, 1.2, 0.8, 0, 6, 15.6, W, G(2));
    for (const s of [-1, 1]) {
      t.tube(2.2, 20, s * 12.5, 4.5, 11, D).tube(2.8, 6, s * 12.5, 4.5, 6, W, T).tube(1.5, 2, s * 12.5, 4.5, 21.6, W, G(1.8)).box(3, 9, 3, s * 7, 12, -9, D, { taper: 0.6 });
      for (const z of [11, 14, 17]) t.tube(2.65, 0.9, s * 12.5, 4.5, z, M, F);
      t.tube(0.5, 13, s * 12.5, 6.9, 12, STEEL, P).cable([s * 8, 9, 2], [s * 12.4, 7, 5], 1.4, 0.45).cyl(1.6, 1.2, 1.8, 10, s * 7, 17, -9, RUST, P).box(4.4, 2.8, 8, s * 8.6, 7.2, -11, B, { ...F, taper: 0.8 }).box(4.6, 1.6, 4, s * 5, 10.8, 1.6, D, F);
      vent(t, 4, 5, s * 4.4, 10.4, -7);
      for (let i = 0; i < 4; i++) t.box(0.5, 1.4, 1.4, s * 10.6, 4 + (i % 2) * 2.4, -10 + i * 4, L, F);
    }
    t.box(5, 3, 3, 0, 8.6, 11, D, { ...F, taper: 0.7 }).box(12, 5, 2, 0, 5, -14.4, D, F); vent(t, 10, 0.8, 0, 5, -15.6, { rx: Math.PI / 2, rz: 0 });
    hatch(t, 1.8, 0, 10.3, -4); aerial(t, 3, 10.2, -8, 11); aerial(t, -3, 10.2, -9, 8);
    return { body: k.geo(), turret: t.geo(), ty: 33 };
  },
  fighter: () => {
    const k = new Kit().box(2, 1.8, 12, 0, 0, 0, L, { taper: [0.6, 0.8] }).box(13, 0.5, 5, 0, -0.2, -1.6, M, { taper: [0.9, 0.6] }).box(3.4, 0.6, 4.2, 5, 0, -1.8, W, T).box(3.4, 0.6, 4.2, -5, 0, -1.8, W, T).box(0.5, 2.8, 2.6, 0, 1.6, -4.8, D, { taper: [1, 0.5] }).box(1.4, 1.2, 0.8, 0, 0, -6.3, W, G(2));
    k.box(1, 0.8, 3, 0, 1, 1.6, "#1d3b48", { ...P, taper: [0.6, 0.6], glow: 0.3 }).cyl(0.05, 0.6, 2.6, 8, 0, -0.1, 7.2, D, { ...F, rx: Math.PI / 2 }).rod([0, -0.1, 8.4], [0, -0.1, 9.8], 0.08, K).box(4.4, 0.35, 1.8, 0, 0.2, -5.4, M, F).tube(0.85, 1.6, 0, 0, -5.6, K, F);
    for (const s of [-1, 1]) k.box(0.9, 1.1, 4, s * 1.4, -0.1, -0.6, D, { ...F, taper: 0.8 }).tube(0.3, 3.4, s * 4.6, -0.8, -0.8, STEEL, P).cyl(0.02, 0.3, 0.9, 7, s * 4.6, -0.8, 1.3, "#c4563a", { ...P, rx: Math.PI / 2 }).box(0.3, 0.9, 2.4, s * 6.4, 0.2, -2.2, D, F).box(0.3, 0.3, 0.3, s * 6.5, 0.1, -0.7, W, { ...G(1.6), fine: true });
    return { body: k.geo() };
  },
  bomber: () => {
    const k = new Kit().box(4, 3, 15, 0, 0, 0, M, { taper: [0.7, 0.85] }).box(24, 0.8, 7, 0, 0.2, -1, L, { taper: [0.92, 0.55] }).box(6, 0.9, 5.4, 8, 0.4, -1.4, W, T).box(6, 0.9, 5.4, -8, 0.4, -1.4, W, T).box(9, 0.6, 3.4, 0, 1, -7.4, D);
    k.box(2, 0.9, 2.4, 0, 1.4, 5, "#1d3b48", { ...P, taper: [0.7, 0.6], glow: 0.3 }).cyl(0.7, 1.5, 2, 10, 0, -0.2, 8.2, D, { ...F, rx: Math.PI / 2 }).cyl(0.9, 1, 0.8, 10, 0, 1.8, -1.6, K, F).tube(0.18, 2.4, 0.3, 2, -3, K, P).tube(0.18, 2.4, -0.3, 2, -3, K, P).box(2.6, 0.3, 6, 0, -1.6, 0, K, { fine: true, skin: GRILLE });
    for (const s of [-1, 1]) {
      k.box(1.6, 1.6, 4, s * 4.4, -0.8, -1.6, D).box(1.2, 1.2, 0.6, s * 4.4, -0.8, -3.9, W, G(2)).tube(0.95, 0.8, s * 4.4, -0.8, 0.8, K, F).tube(0.95, 0.9, s * 4.4, -0.8, -3.4, RUST, P);
      k.box(0.5, 2.4, 2.4, s * 4.2, 2, -7.6, D, { ...F, taper: [1, 0.6] }).box(5, 0.25, 0.9, s * 7, 0.62, -4.1, D, F).box(0.35, 0.35, 0.35, s * 11.8, 0.4, 0.6, W, { ...G(1.6), fine: true }).box(0.3, 0.3, 4, s * 2.2, 0.9, -1, STEEL, P);
    }
    return { body: k.geo() };
  },
  mex: () => {
    const k = pad(new Kit(), 30).cyl(6, 9, 6, 12, 0, 5, 0, M).cyl(3, 3.6, 8, 10, 0, 10, 0, L).cyl(3.8, 3.8, 1.2, 12, 0, 12.4, 0, W, G(0.7)).box(3, 5, 9, 10, 4.5, 0, D, { taper: 0.8 }).box(3, 5, 9, -10, 4.5, 0, D, { taper: 0.8 }).box(9, 1, 3, 0, 3, 11, W, T).box(9, 1, 3, 0, 3, -11, W, T);
    k.cyl(4.2, 3.2, 1, 12, 0, 13.4, 0, D, F).cyl(1.2, 1.6, 2.4, 9, 0, 14.6, 0, STEEL, F);
    for (const s of [-1, 1]) {
      k.cyl(0.8, 0.8, 7, 9, s * 7, 6.4, 0, STEEL, { ...F, rz: Math.PI / 2 }).cyl(1.8, 1.8, 6, 10, s * 10, 8, 0, RUST, { ...F, rx: Math.PI / 2 }).cable([s * 9, 8.6, 2.6], [s * 2.6, 11, 1.4], 1.6, 0.35).box(4.4, 2.2, 2.6, 6 * s, 3.6, 8.6, B, F);
      vent(k, 2, 5, s * 10, 7.2, 0, { fine: true }); k.box(0.3, 2.4, 6, s * 11.7, 4.4, 0, K, { fine: true, skin: GRILLE });
      for (const z of [-1, 1]) k.rod([s * 5.6, 2.4, z * 5.6], [s * 2.2, 11, z * 2.2], 0.4, STEEL);
    }
    lamp(k, 0, 6.6, 8, 1.2);
    return { body: k.geo() };
  },
  solar: () => {
    const k = pad(new Kit(), 46);
    for (const x of [-11, 11]) for (const z of [-11, 11]) {
      const r = z > 0 ? 0.32 : -0.32;
      k.box(19, 0.8, 19, x, 7, z, "#2b3238", { rx: r }).box(18, 0.2, 18, x, 7.45, z, "#23446e", { rx: r, skin: CELLS }).cyl(0.8, 1.2, 6, 6, x, 4, z, D);
      k.rod([x - 6, 2.4, z], [x - 6, 6.8, z + 5], 0.35, STEEL).rod([x + 6, 2.4, z], [x + 6, 6.8, z + 5], 0.35, STEEL).rod([x - 6, 2.4, z], [x - 6, 6.8, z - 5], 0.35, STEEL).rod([x + 6, 2.4, z], [x + 6, 6.8, z - 5], 0.35, STEEL).cable([x, 3, z * 0.6], [Math.sign(x) * 2.6, 3, Math.sign(z) * 2.6], 0.4, 0.3).box(2.6, 2, 2, x * 1.72, 3.2, z * 0.2, B, F);
    }
    k.cyl(3, 4, 7, 10, 0, 5, 0, W, T).ball(1.8, 0, 9.4, 0, W, G(0.9)).cyl(3.4, 3.4, 0.7, 10, 0, 7.6, 0, D, F);
    return { body: k.geo() };
  },
  fusion: () => {
    const k = pad(new Kit(), 78, 3).cyl(16, 20, 14, 18, 0, 10, 0, M).cyl(11, 15, 7, 18, 0, 20, 0, L).ball(9, 0, 24, 0, "#bfe9ff", { glow: 1.1 }).cyl(16.6, 16.6, 1, 18, 0, 17, 0, D, F).cyl(11.6, 11.6, 1, 18, 0, 23.4, 0, D, F);
    for (let i = 0; i < 6; i++) { const a = i * 1.047; k.box(3.4, 22, 5, Math.sin(a) * 19, 13, Math.cos(a) * 19, D, { ry: a, taper: 0.6 }).box(3.8, 5, 5.4, Math.sin(a) * 19.4, 8, Math.cos(a) * 19.4, W, { ...T, ry: a }).rod([Math.sin(a) * 18.6, 23, Math.cos(a) * 18.6], [Math.sin(a) * 11, 24, Math.cos(a) * 11], 0.6, STEEL).box(1.2, 0.8, 1.2, Math.sin(a) * 19, 24.4, Math.cos(a) * 19, W, { ...G(1.4), fine: true }); }
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
      k.cyl(5, 5.6, 12, 14, x * 30, 9, z * 30, D).cyl(3.4, 3.4, 1, 12, x * 30, 15.4, z * 30, W, G(0.8)).cyl(5.7, 5.7, 0.9, 14, x * 30, 11, z * 30, L, F).cyl(5.4, 5.4, 0.8, 14, x * 30, 14.6, z * 30, M, F);
      k.rod([x * 27, 6, z * 27], [x * 15, 6, z * 15], 1.3, RUST).rod([x * 26, 9.4, z * 28], [x * 14, 10, z * 16], 0.7, STEEL).box(5, 3.4, 4, x * 33, 4.8, z * 12, B, F).box(3.4, 2.6, 0.4, x * 33, 5, z * 12 + 2.2, K, { fine: true, skin: GRILLE });
    }
    for (const s of [-1, 1]) k.box(10, 4, 6, 0, 5, s * 31, M, { ...F, taper: 0.8 }), vent(k, 7, 3, 0, 7.1, s * 31);
    return { body: k.geo() };
  },
  fabricator: () => {
    const k = pad(new Kit(), 30).box(17, 9, 17, 0, 6, 0, M, { taper: 0.8 }).cyl(4.6, 6, 5, 10, 0, 12.6, 0, D).cyl(3.6, 3.6, 0.8, 10, 0, 15.3, 0, W, G(1.5)).box(18, 2, 5, 0, 5, 0, W, T).box(5, 2, 18, 0, 5, 0, W, T).cyl(5, 5, 0.7, 10, 0, 14.4, 0, L, F);
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.cyl(1.4, 1.6, 7, 9, x * 9.6, 5.8, z * 9.6, L, F).cyl(1.6, 1.6, 0.5, 9, x * 9.6, 8, z * 9.6, D, F).cable([x * 9, 9, z * 9], [x * 3.6, 13, z * 3.6], 1.6, 0.4);
    for (const s of [-1, 1]) vent(k, 4, 4, s * 4.4, 10.6, 0), k.box(5, 2.6, 0.4, s * 5, 7.6, 8.1, K, { fine: true, skin: GRILLE, rx: -0.18 });
    return { body: k.geo() };
  },
  silo: () => {
    const k = pad(new Kit(), 46);
    for (const x of [-10, 10]) for (const z of [-10, 10]) {
      k.cyl(8, 8.4, 16, 16, x, 10, z, M).cyl(3, 8, 4, 16, x, 20, z, L).cyl(8.6, 8.6, 2, 16, x, 12, z, W, T).cyl(8.5, 8.5, 0.6, 16, x, 5.6, z, D, F).cyl(8.3, 8.3, 0.6, 16, x, 17.6, z, D, F).cyl(1.6, 2, 1.4, 9, x, 22.4, z, D, F);
      const a = Math.atan2(x, z), px = x + Math.sin(a) * 8.7, pz = z + Math.cos(a) * 8.7, dx = Math.cos(a) * 0.9, dz = -Math.sin(a) * 0.9;
      k.rod([px + dx, 2, pz + dz], [px + dx, 18.4, pz + dz], 0.18, STEEL).rod([px - dx, 2, pz - dz], [px - dx, 18.4, pz - dz], 0.18, STEEL);
      for (let y = 3.4; y < 18; y += 1.6) k.rod([px + dx, y, pz + dz], [px - dx, y, pz - dz], 0.13, STEEL);
    }
    for (const s of [-1, 1]) k.rod([s * 10, 21.6, -9], [s * 10, 21.6, 9], 0.9, RUST).rod([-9, 21.6, s * 10], [9, 21.6, s * 10], 0.9, RUST);
    k.box(6, 4, 6, 0, 4.4, 0, B, { ...F, taper: 0.8 });
    return { body: k.geo() };
  },
  radar: () => {
    const k = pad(new Kit(), 28).cyl(2.4, 6, 24, 8, 0, 14, 0, M).cyl(4, 4, 2, 10, 0, 25, 0, W, T).cyl(3.2, 3.2, 0.7, 10, 0, 19, 0, D, F).cyl(4.6, 4.6, 0.6, 8, 0, 9, 0, D, F).box(5, 4, 5, 8, 4.4, 6, B, F).box(0.4, 2.6, 3.4, 10.7, 4.4, 6, K, { fine: true, skin: GRILLE }).cable([6, 5, 5], [2.6, 17, 0], 1.6, 0.35);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.rod([x * 10, 2.4, z * 10], [x * 2.4, 18, z * 2.4], 0.3, STEEL);
    const t = new Kit().box(18, 8, 1.4, 0, 4, 1.4, L, { rx: -0.25, taper: [0.7, 1] }).box(14, 0.8, 1.6, 0, 4, 1.8, W, G(1.1)).cyl(1.4, 1.4, 4, 8, 0, 1.6, 0, D);
    t.rod([0, 3.6, 2], [0, 4.4, 8], 0.35, STEEL).box(1.4, 1.4, 1.4, 0, 4.4, 8.4, K, F).rod([-7, 1.4, 1.6], [0, 4.4, 8], 0.22, STEEL).rod([7, 1.4, 1.6], [0, 4.4, 8], 0.22, STEEL).box(4, 2.4, 2.4, 0, 3, -1.4, D, F);
    for (const x of [-6, -3, 3, 6]) t.box(0.4, 7, 0.5, x, 4, 0.5, D, { ...F, rx: -0.25 });
    return { body: k.geo(), turret: t.geo(), ty: 26 };
  },
  land_factory: () => {
    const k = pad(new Kit(), 78, 3);
    for (const s of [-1, 1]) {
      k.box(15, 19, 66, s * 30, 12, 0, M, { taper: [0.75, 0.94] }).box(5, 1, 54, s * 30, 22, 0, W, T).box(1, 6, 50, s * 21.6, 10, 0, W, G(0.35)).box(6, 6, 6, s * 30, 24, -20, D, { taper: 0.7 });
      for (let i = 0; i < 5; i++) k.box(2.2, 17, 2.4, s * 37, 11, -24 + i * 12, D, { ...F, rz: s * 0.1 }).box(4, 2.6, 0.5, s * 21.4, 16, -20 + i * 10, L, F);
      k.cyl(1.7, 2, 9, 10, s * 27, 26, -26, RUST, { fine: true, skin: PLAIN }).cyl(1.7, 2, 7, 10, s * 33, 25, -26, RUST, { fine: true, skin: PLAIN }).rod([s * 34.6, 18, -28], [s * 34.6, 18, 28], 0.8, STEEL).rod([s * 34.8, 15.6, -28], [s * 34.8, 15.6, 28], 0.5, RUST).box(5, 5, 7, s * 38, 5.4, 22, B, F);
      vent(k, 4, 8, s * 30, 23.4, -6); vent(k, 4, 8, s * 30, 23.4, 10);
      for (let i = 0; i < 6; i++) k.box(3, 0.1, 1.4, s * 17, 4, -14 + i * 8, "#c9a23a", { ...P, ry: s * 0.6 });
    }
    k.box(48, 22, 14, 0, 14, -31, L, { taper: [0.9, 0.7] }).box(30, 4, 1, 0, 18, -23.4, W, G(0.7)).box(46, 3, 5, 0, 24, 2, D).box(46, 3, 5, 0, 24, 22, D).box(38, 0.6, 52, 0, 3.6, 4, "#453c2d");
    k.box(28, 11, 0.6, 0, 9, -23.6, D, { fine: true, skin: GRILLE }).box(6, 3.4, 6, -8, 21.4, 2, "#b08d3c", F).rod([-8, 20, 2], [-8, 14, 2], 0.25, K).box(2.2, 1.6, 2.2, -8, 13.4, 2, STEEL, F).box(6, 3.4, 6, 9, 21.4, 22, "#b08d3c", F).rod([9, 20, 22], [9, 12, 22], 0.25, K).box(2.2, 1.6, 2.2, 9, 11.4, 22, STEEL, F).box(10, 2, 6, -12, 26, -31, D, F).box(10, 2, 6, 10, 26, -31, D, F);
    vent(k, 8, 4, -12, 27.1, -31); vent(k, 8, 4, 10, 27.1, -31); aerial(k, 0, 25, -30, 10);
    return { body: k.geo() };
  },
  air_factory: () => {
    const k = pad(new Kit(), 78, 3).box(56, 0.8, 56, 0, 4, 4, K).box(3, 0.4, 44, 0, 4.6, 4, W, G(0.8));
    for (let i = 0; i < 5; i++) k.box(18, 0.4, 1.4, 0, 4.6, -14 + i * 9, W, G(0.5));
    k.box(60, 14, 13, 0, 10, -31, M, { taper: [0.86, 0.7] }).box(50, 1, 7, 0, 17.4, -31, W, T).cyl(5, 6, 16, 12, 28, 14, -26, L).cyl(7, 6, 4, 12, 28, 23, -26, W, G(0.6)).cyl(7.6, 7.6, 0.8, 12, 28, 25.2, -26, D, F).cyl(7.4, 7.4, 0.6, 12, 28, 20.8, -26, D, F);
    for (const s of [-1, 1]) {
      k.box(8, 9, 40, s * 33, 7, 6, D, { taper: 0.7 }).box(3, 1, 30, s * 33, 12, 6, W, T);
      for (let i = 0; i < 4; i++) k.box(1.4, 8, 2, s * 36, 7, -8 + i * 9, M, { ...F, rz: s * 0.18 }), k.box(0.8, 0.8, 0.8, s * 26.5, 4.8, -16 + i * 13, "#ffd27a", { ...P, glow: 1.4 });
      k.cyl(2.4, 2.4, 10, 12, s * 24, 6.8, 27, STEEL, { ...F, rx: Math.PI / 2 }).box(6, 1, 1.4, s * 24, 4.8, 24, D, F).box(6, 1, 1.4, s * 24, 4.8, 30, D, F).cable([s * 24, 7, 22], [s * 30, 9, 16], 2, 0.4);
    }
    k.box(36, 7, 0.6, 0, 8.4, -23.6, D, { fine: true, skin: GRILLE, rx: -0.14 }).box(8, 3, 6, -18, 18.6, -31, D, F); vent(k, 6, 4, -18, 20.2, -31); vent(k, 10, 4, 2, 18, -31); aerial(k, -26, 17, -31, 12); aerial(k, 28, 25, -26, 7);
    k.rod([-10, 4.5, -18], [-10, 4.5, 28], 0.3, STEEL).rod([10, 4.5, -18], [10, 4.5, 28], 0.3, STEEL);
    return { body: k.geo() };
  },
  forge: () => {
    const k = pad(new Kit(), 110, 4);
    for (const x of [-1, 1]) for (const z of [-1, 1]) {
      k.box(13, 42, 13, x * 42, 25, z * 38, M, { taper: 0.6 }).box(14, 5, 14, x * 42, 16, z * 38, W, T).box(5, 6, 5, x * 42, 48, z * 38, W, G(1.2)).box(9, 2, 9, x * 42, 45, z * 38, D, F).box(16, 4, 16, x * 42, 6, z * 38, D, { ...F, taper: 0.9 });
      k.rod([x * 35, 6, z * 38], [x * 38.6, 40, z * 38], 0.8, STEEL).cable([x * 38, 40, z * 34], [x * 16, 12, z * 14], 9, 0.8).box(5, 4, 5, x * 24, 6, z * 24, B, F).rod([x * 24, 7, z * 24], [x * 42, 7, z * 30], 1.3, RUST).box(0.5, 9, 5, x * 48.4, 25, z * 38, K, { fine: true, skin: GRILLE, rz: x * 0.06 });
    }
    k.box(96, 6, 8, 0, 42, -38, D).box(96, 6, 8, 0, 42, 38, D).box(8, 6, 78, -42, 42, 0, L).box(8, 6, 78, 42, 42, 0, L).cyl(26, 28, 2, 24, 0, 5, 0, K).cyl(22, 22, 0.8, 24, 0, 6.4, 0, "#ff9a4a", { glow: 0.9, skin: PLAIN }).cyl(24, 25, 1.4, 24, 0, 6, 0, D, F);
    for (const s of [-1, 1]) {
      k.box(10, 5, 10, s * 16, 38, -38, "#b08d3c", { ...F, taper: 0.8 }).rod([s * 16, 36, -38], [s * 16, 24, -34], 0.5, K).box(4, 3, 4, s * 16, 23, -34, STEEL, F).box(10, 5, 10, s * -12, 38, 38, "#b08d3c", { ...F, taper: 0.8 }).rod([s * -12, 36, 38], [s * -12, 26, 34], 0.5, K).box(4, 3, 4, s * -12, 25, 34, STEEL, F).rod([s * 42, 45.6, -34], [s * 42, 45.6, 34], 0.8, RUST);
      for (let i = 0; i < 7; i++) k.box(1, 3, 1, s * 42, 46.6, -27 + i * 9, STEEL, P).box(4, 0.1, 1.8, s * 34, 4.5, -24 + i * 8, "#c9a23a", { ...P, ry: 0.6 });
    }
    return { body: k.geo() };
  },
  laser_tower: () => {
    const k = pad(new Kit(), 26).cyl(4, 8.5, 16, 8, 0, 10, 0, M).cyl(5.4, 5.4, 2.4, 10, 0, 15, 0, W, T).cyl(5.8, 5.8, 0.6, 10, 0, 16.6, 0, D, F).box(4, 3.4, 4, -8, 4, 7, B, F).cable([-7, 5, 6], [-4, 14, 1], 1.4, 0.35);
    for (let i = 0; i < 4; i++) { const a = i * 1.571; k.box(2, 12, 1.4, Math.sin(a) * 6.8, 7.4, Math.cos(a) * 6.8, D, { ...F, ry: a, rx: 0, taper: 0.7 }); }
    const t = new Kit().box(7, 4.6, 8.4, 0, 2.4, -0.6, L, { taper: 0.8 }).tube(1, 9, 1.8, 2.4, 6.6, D).tube(1, 9, -1.8, 2.4, 6.6, D).tube(0.7, 1, 1.8, 2.4, 11.4, W, G(1.4)).tube(0.7, 1, -1.8, 2.4, 11.4, W, G(1.4));
    for (const s of [-1, 1]) { for (const z of [5, 6.6, 8.2]) t.tube(1.35, 0.5, s * 1.8, 2.4, z, STEEL, F); t.cable([s * 2.6, 4, -2], [s * 1.8, 3.4, 4], 0.3, 0.24).box(0.4, 2.4, 4, s * 3.4, 2.2, -1, K, { fine: true, skin: GRILLE }); }
    t.box(1.4, 1, 1.8, 0, 5.1, 1, K, F).box(1, 0.6, 0.2, 0, 5.1, 2, "#ff6a4a", { ...P, glow: 1.2 }); vent(t, 3.4, 2, 0, 4.9, -2.2);
    return { body: k.geo(), turret: t.geo(), ty: 18 };
  },
  aa_tower: () => {
    const k = pad(new Kit(), 26).cyl(6, 9, 9, 10, 0, 6.4, 0, M).cyl(6.6, 6.6, 2, 12, 0, 10, 0, W, T).box(3.6, 3.6, 5, 8.6, 4, 7, B, F).box(3.6, 3.6, 5, -8.6, 4, 7, B, F);
    for (let i = 0; i < 6; i++) { const a = i * 1.047; k.box(1.6, 7, 1, Math.sin(a) * 8.2, 5.4, Math.cos(a) * 8.2, D, { ...F, ry: a }); }
    const t = new Kit().box(5, 4, 5, 0, 2, 0, D);
    for (const s of [-1, 1]) {
      t.box(4.6, 5, 10, s * 5, 4.6, 0.6, L, { rx: -0.7 }).box(3.2, 3.6, 0.6, s * 5, 8, 4.8, W, G(0.9));
      for (const x of [-1, 1]) for (const y of [-1, 1]) t.tube(0.62, 1.3, s * 5 + x * 0.95, 8.1 + y * 0.85, 5 - y * 0.72, K, { ...P, rx: Math.PI / 2 - 0.7 });
      t.box(4.9, 0.6, 0.8, s * 5, 6.2, -1.2, D, { ...F, rx: -0.7 }).box(4.9, 0.6, 0.8, s * 5, 3.4, -4.4, D, { ...F, rx: -0.7 }).cable([s * 1.6, 1.4, -2.4], [s * 4.6, 1.8, -3.4], 0.6, 0.28);
    }
    t.cyl(0.4, 0.5, 4, 7, 0, 5.6, 0, D, P).box(5, 2, 0.5, 0, 7.6, 0.2, L, { ...F, rx: -0.3 }).box(2.6, 1.6, 1.4, 0, 2.6, 2.8, K, F);
    return { body: k.geo(), turret: t.geo(), ty: 11 };
  },
  bastion: () => {
    const k = pad(new Kit(), 46, 3).cyl(13, 19, 11, 12, 0, 8, 0, M).cyl(14, 14, 2, 14, 0, 13.4, 0, W, T).cyl(13.4, 13.4, 0.6, 14, 0, 14.6, 0, K, F);
    for (let i = 0; i < 4; i++) {
      const a = i * 1.571 + 0.785, x = Math.sin(a), z = Math.cos(a);
      k.box(7, 9, 7, x * 23, 6, z * 23, D, { ry: a, taper: 0.7 }).box(5.4, 0.7, 5.4, x * 23, 10.7, z * 23, M, { ...F, ry: a }).rod([x * 20, 8, z * 20], [x * 13.6, 11, z * 13.6], 0.9, STEEL).cyl(0.4, 0.4, 1, 7, x * 23, 11.4, z * 23, "#ffb347", { ...P, glow: 1.3 });
      k.box(6, 4, 1.4, Math.sin(a + 0.785) * 17, 6, Math.cos(a + 0.785) * 17, D, { fine: true, ry: a + 0.785, rx: 0, skin: GRILLE });
    }
    const t = new Kit().box(17, 8, 19, 0, 4, -2, L, { taper: [0.72, 0.76] }).box(9, 1, 10, 0, 8.4, -3, W, T);
    for (const s of [-1, 1]) {
      t.tube(1.9, 20, s * 3.6, 4, 15, D).tube(2.5, 4, s * 3.6, 4, 24, K).tube(2.4, 5, s * 3.6, 4, 10, M, F).tube(1.4, 0.3, s * 3.6, 4, 26.1, "#08090a", P).tube(0.45, 11, s * 3.6, 6.2, 14, STEEL, P);
      t.box(3, 3, 7, s * 8, 3, -5, B, { ...F, taper: 0.8 }).box(0.6, 3, 4, s * 8.1, 3.4, 2.6, D, F).cable([s * 5, 7.6, 0], [s * 3.6, 6.4, 7], 0.6, 0.35); hatch(t, 1.5, s * 2.6, 8.9, -6);
    }
    t.box(10, 5.4, 3, 0, 4, 7.4, D, { ...F, taper: 0.85 }).box(11, 4.6, 2.4, 0, 3.6, -12.2, D, F).box(2.6, 1.2, 2, 0, 9, 1.6, K, F).box(1.8, 0.6, 0.2, 0, 9, 2.7, "#8fd8ff", { ...P, glow: 0.9 }); vent(t, 5, 2.4, 0, 9, -1.4); aerial(t, 5, 7.6, -8, 8);
    return { body: k.geo(), turret: t.geo(), ty: 14 };
  },
};

const cache = new Map<DefId, Model>();
export function model(id: DefId): Model {
  let m = cache.get(id);
  if (!m) cache.set(id, (m = make[id]()));
  return m;
}

/** How much of a part is solid, from the bottom up, when a unit is this far along. What has a turret gets its body in the first half of the time and the turret in the second. */
export const solid = (id: DefId, part: "body" | "turret", progress: number): number => (model(id).turret ? Math.max(0, Math.min(1, part === "body" ? progress * 2 : progress * 2 - 1)) : progress);
