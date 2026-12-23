import * as THREE from "three";
import type { DefId } from "../sim/defs.ts";

type Opt = { rx?: number; ry?: number; rz?: number; /** shrink the top */ taper?: number | [number, number]; team?: boolean; glow?: number };

/** Tiny modelling kit: coloured boxes and cylinders merged into one flat-shaded mesh. +z is forward. */
export class Kit {
  private pos: number[] = []; private nor: number[] = []; private col: number[] = []; private info: number[] = [];

  private add(g: THREE.BufferGeometry, x: number, y: number, z: number, color: string, o: Opt): this {
    if (o.taper !== undefined) {
      const [tx, tz] = Array.isArray(o.taper) ? o.taper : [o.taper, o.taper], p = g.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) p.setXYZ(i, p.getX(i) * tx, p.getY(i), p.getZ(i) * tz);
    }
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, "YXZ")).setPosition(x, y, z));
    const flat = g.index ? g.toNonIndexed() : g;
    flat.computeVertexNormals();
    const p = flat.getAttribute("position"), n = flat.getAttribute("normal"), c = new THREE.Color(color);
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.col.push(c.r, c.g, c.b);
      this.info.push(o.team ? 1 : 0, o.glow ?? 0);
    }
    return this;
  }
  box(w: number, h: number, l: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    return this.add(new THREE.BoxGeometry(w, h, l), x, y, z, color, o);
  }
  cyl(top: number, bottom: number, h: number, seg: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    return this.add(new THREE.CylinderGeometry(top, bottom, h, seg), x, y, z, color, o);
  }
  ball(r: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    return this.add(new THREE.IcosahedronGeometry(r, 1), x, y, z, color, o);
  }
  /** barrel lying along +z */
  tube(r: number, l: number, x: number, y: number, z: number, color: string, o: Opt = {}): this {
    return this.add(new THREE.CylinderGeometry(r, r, l, 7), x, y, z, color, { rx: Math.PI / 2, ...o });
  }
  geo(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute("info", new THREE.Float32BufferAttribute(this.info, 2));
    return g;
  }
}

const D = "#2b3035", M = "#565e65", L = "#8b949a", B = "#7d6440", K = "#16191c", W = "#ffffff";
const T: Opt = { team: true };
const G = (g: number): Opt => ({ team: true, glow: g });

const treads = (k: Kit, w: number, l: number, h: number, off: number) => {
  for (const s of [-1, 1]) k.box(w, h, l, s * off, h / 2, 0, K).box(w * 0.7, h * 0.35, l * 0.92, s * off, h * 0.98, 0, D);
  return k;
};
const pad = (k: Kit, s: number, h = 2) => k.box(s, h, s, 0, h / 2, 0, D, { taper: 0.95 }).box(s * 0.86, 0.6, s * 0.86, 0, h + 0.2, 0, M);

export interface Model { body: THREE.BufferGeometry; turret?: THREE.BufferGeometry; /** turret pivot height */ ty?: number }

const make: Record<DefId, () => Model> = {
  commander: () => {
    const k = new Kit();
    for (const s of [-1, 1]) k.box(3.4, 7, 4, s * 4, 4.2, 0, M, { taper: 0.8 }).box(4.4, 1.8, 7, s * 4, 0.9, 1, D).box(2, 4, 2.4, s * 4, 8.6, 0, D);
    k.box(9, 3, 5.5, 0, 10.6, 0, D);
    const t = new Kit().box(11, 6, 7.5, 0, 3, 0, M, { taper: [1.12, 0.85] }).box(8, 1.2, 7.7, 0, 5, 0.1, W, T).box(3.4, 3.2, 3.8, 0, 7.6, 0.4, L, { taper: 0.75 }).box(2.6, 0.8, 0.5, 0, 7.8, 2.3, W, G(1.6));
    for (const s of [-1, 1]) t.box(4, 4.6, 5, s * 7.6, 4, 0, W, { ...T, taper: 0.8 }).box(2.4, 5, 2.6, s * 7.8, 0.4, 0.6, D);
    t.tube(1.4, 9, 7.8, -0.6, 5, K).tube(0.8, 2, 7.8, -0.6, 10, W, G(1.4)).box(2.8, 2.2, 6, -7.8, -0.6, 3.4, B).box(1.2, 1.2, 2, -7.8, -0.6, 7, W, G(1.2)).cyl(0.2, 0.3, 6, 4, -3, 11, -2, D);
    return { body: k.geo(), turret: t.geo(), ty: 11.5 };
  },
  engineer: () => ({
    body: treads(new Kit(), 2.4, 11, 3, 3.9).box(6.4, 3.4, 9, 0, 3.6, -0.4, "#a07a3a", { taper: 0.85 }).box(5, 2.6, 3.4, 0, 6, 1.6, D, { taper: 0.8 }).box(5.2, 0.6, 4, 0, 5.5, -2.6, W, T).geo(),
    turret: new Kit().box(1.6, 1.6, 7, 0, 1.4, 2.2, L, { rx: -0.35 }).box(2.6, 2, 2, 0, 2.6, 5.6, D).box(1.4, 0.8, 0.8, 0, 2.6, 6.8, W, G(1.6)).geo(), ty: 5.4,
  }),
  scout: () => ({
    body: new Kit().box(4, 1.8, 8, 0, 2.2, 0, M, { taper: [0.7, 0.8] }).box(2.4, 0.7, 5, 0, 3.4, -0.4, W, T).cyl(1.5, 1.5, 1, 8, 2.4, 1.5, 2.6, K, { rz: 1.57 }).cyl(1.5, 1.5, 1, 8, -2.4, 1.5, 2.6, K, { rz: 1.57 }).cyl(1.5, 1.5, 1, 8, 2.4, 1.5, -2.6, K, { rz: 1.57 }).cyl(1.5, 1.5, 1, 8, -2.4, 1.5, -2.6, K, { rz: 1.57 }).cyl(0.1, 0.2, 5, 4, -1, 6, -2.4, D).geo(),
    turret: new Kit().box(1.6, 1, 2.4, 0, 0.5, 0, D).tube(0.3, 3, 0, 0.6, 2, K).geo(), ty: 3.7,
  }),
  raider: () => ({
    body: treads(new Kit(), 2, 11, 2.4, 3.6).box(5.6, 2.4, 10.4, 0, 2.9, 0.2, M, { taper: [0.8, 0.72] }).box(3.6, 0.6, 3.4, 0, 4.2, -2.8, W, T).box(4.6, 0.4, 0.5, 0, 2.6, 5.2, W, G(1)).geo(),
    turret: new Kit().box(4, 1.8, 4.8, 0, 0.9, -0.2, L, { taper: 0.75 }).tube(0.42, 5.4, 0.8, 0.9, 4, K).tube(0.42, 5.4, -0.8, 0.9, 4, K).box(1.4, 0.4, 2.2, 0, 1.9, -0.6, W, T).geo(), ty: 4.1,
  }),
  tank: () => ({
    body: treads(new Kit(), 3.2, 15.4, 3.6, 5.3).box(8.6, 3.6, 14.4, 0, 4.1, 0, M, { taper: [0.86, 0.8] }).box(2.4, 1, 12.6, 5.4, 4.5, 0, W, T).box(2.4, 1, 12.6, -5.4, 4.5, 0, W, T).box(6, 1.2, 3.2, 0, 6, -5, D).geo(),
    turret: new Kit().box(7.6, 3, 8.2, 0, 1.5, -0.6, L, { taper: [0.74, 0.78] }).tube(0.95, 10, 0, 1.6, 7.6, D).tube(1.25, 2, 0, 1.6, 12, K).box(3.6, 0.6, 3.6, 0, 3.2, -1.2, W, T).cyl(0.9, 1, 0.9, 6, 1.8, 3.4, -2.2, D).geo(), ty: 5.9,
  }),
  artillery: () => ({
    body: treads(new Kit(), 2.8, 14, 3.2, 4.6).box(7.4, 2.8, 13, 0, 3.7, 0, M, { taper: 0.88 }).box(7, 1.8, 3.6, 0, 5.4, 4, D, { taper: 0.8 }).box(4.4, 0.6, 4, 0, 5.3, -4, W, T).geo(),
    turret: new Kit().box(5, 3, 5.6, 0, 1.4, -1.6, L, { taper: 0.8 }).tube(1.15, 15, 0, 5, 4.4, D, { rx: Math.PI / 2 - 0.5 }).tube(1.5, 2.6, 0, 8.4, 10.7, K, { rx: Math.PI / 2 - 0.5 }).box(5.2, 0.7, 2, 0, 2.4, -3, W, T).geo(), ty: 5.2,
  }),
  flak: () => ({
    body: treads(new Kit(), 2.4, 12, 2.8, 4).box(6.6, 2.8, 11, 0, 3.4, 0, M, { taper: 0.85 }).box(5, 0.6, 3, 0, 5, 3, W, T).geo(),
    turret: new Kit().box(3, 2.4, 3.6, 0, 1.2, 0, D).box(2.6, 2.6, 6, 2.7, 2.6, 0.6, L, { rx: -0.6 }).box(2.6, 2.6, 6, -2.7, 2.6, 0.6, L, { rx: -0.6 }).box(1.8, 1.8, 0.6, 2.7, 4.3, 3.1, W, G(0.9)).box(1.8, 1.8, 0.6, -2.7, 4.3, 3.1, W, G(0.9)).geo(), ty: 4.8,
  }),
  jotun: () => {
    const k = new Kit();
    for (const [x, z] of [[-1, 1], [1, 1], [-1, -1], [1, -1]] as const)
      k.box(5, 17, 5, x * 14, 20, z * 9, M, { rz: x * 0.42, taper: 0.8 }).box(4.4, 18, 4.6, x * 18, 9, z * 11, D, { rz: -x * 0.1, taper: 1.2 }).box(9, 2.6, 10, x * 18.5, 1.3, z * 11.5, K, { taper: 0.8 }).box(3, 6, 5.4, x * 17.4, 14, z * 10.4, W, T);
    k.box(18, 8, 24, 0, 27, 0, D, { taper: 0.85 }).cyl(7, 8, 4, 8, 0, 32, 0, M);
    const t = new Kit().box(22, 9, 26, 0, 5, -2, M, { taper: [0.72, 0.74] }).box(16.4, 1, 14, 0, 9.8, -3, W, T).box(9, 5, 7, 0, 5, 12, L, { taper: 0.7 }).box(5, 1.2, 0.8, 0, 6, 15.6, W, G(2));
    for (const s of [-1, 1]) t.tube(2.2, 20, s * 12.5, 4.5, 11, D).tube(2.8, 6, s * 12.5, 4.5, 6, W, T).tube(1.5, 2, s * 12.5, 4.5, 21.6, W, G(1.8)).box(3, 9, 3, s * 7, 12, -9, D, { taper: 0.6 });
    return { body: k.geo(), turret: t.geo(), ty: 33 };
  },
  fighter: () => ({ body: new Kit().box(2, 1.8, 12, 0, 0, 0, L, { taper: [0.6, 0.8] }).box(13, 0.5, 5, 0, -0.2, -1.6, M, { taper: [0.9, 0.6] }).box(3.4, 0.6, 4.2, 5, 0, -1.8, W, T).box(3.4, 0.6, 4.2, -5, 0, -1.8, W, T).box(0.5, 2.8, 2.6, 0, 1.6, -4.8, D, { taper: [1, 0.5] }).box(1.4, 1.2, 0.8, 0, 0, -6.3, W, G(2)).geo() }),
  bomber: () => ({ body: new Kit().box(4, 3, 15, 0, 0, 0, M, { taper: [0.7, 0.85] }).box(24, 0.8, 7, 0, 0.2, -1, L, { taper: [0.92, 0.55] }).box(6, 0.9, 5.4, 8, 0.4, -1.4, W, T).box(6, 0.9, 5.4, -8, 0.4, -1.4, W, T).box(9, 0.6, 3.4, 0, 1, -7.4, D).box(1.6, 1.6, 4, 4.4, -0.8, -1.6, D).box(1.6, 1.6, 4, -4.4, -0.8, -1.6, D).box(1.2, 1.2, 0.6, 4.4, -0.8, -3.9, W, G(2)).box(1.2, 1.2, 0.6, -4.4, -0.8, -3.9, W, G(2)).geo() }),
  mex: () => ({ body: pad(new Kit(), 30).cyl(6, 9, 6, 8, 0, 5, 0, M).cyl(3, 3.6, 8, 8, 0, 10, 0, L).cyl(3.8, 3.8, 1.2, 8, 0, 12.4, 0, W, G(0.7)).box(3, 5, 9, 10, 4.5, 0, D, { taper: 0.8 }).box(3, 5, 9, -10, 4.5, 0, D, { taper: 0.8 }).box(9, 1, 3, 0, 3, 11, W, T).box(9, 1, 3, 0, 3, -11, W, T).geo() }),
  solar: () => {
    const k = pad(new Kit(), 46);
    for (const x of [-11, 11]) for (const z of [-11, 11]) k.box(19, 0.8, 19, x, 7, z, "#1b2f4a", { rx: z > 0 ? 0.32 : -0.32 }).box(17.6, 0.2, 0.5, x, 7.6, z, L, { rx: z > 0 ? 0.32 : -0.32 }).box(0.5, 0.2, 17.6, x, 7.6, z, L, { rx: z > 0 ? 0.32 : -0.32 }).cyl(0.8, 1.2, 6, 5, x, 4, z, D);
    return { body: k.cyl(3, 4, 7, 6, 0, 5, 0, W, T).ball(1.8, 0, 9.4, 0, W, G(0.9)).geo() };
  },
  fusion: () => {
    const k = pad(new Kit(), 78, 3).cyl(16, 20, 14, 12, 0, 10, 0, M).cyl(11, 15, 7, 12, 0, 20, 0, L).ball(9, 0, 24, 0, "#bfe9ff", { glow: 1.1 });
    for (let i = 0; i < 6; i++) { const a = i * 1.047; k.box(3.4, 22, 5, Math.sin(a) * 19, 13, Math.cos(a) * 19, D, { ry: a, taper: 0.6 }).box(3.8, 5, 5.4, Math.sin(a) * 19.4, 8, Math.cos(a) * 19.4, W, { ...T, ry: a }); }
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) k.cyl(5, 5.6, 12, 8, x * 30, 9, z * 30, D).cyl(3.4, 3.4, 1, 8, x * 30, 15.4, z * 30, W, G(0.8));
    return { body: k.geo() };
  },
  fabricator: () => ({ body: pad(new Kit(), 30).box(17, 9, 17, 0, 6, 0, M, { taper: 0.8 }).cyl(4.6, 6, 5, 6, 0, 12.6, 0, D).cyl(3.6, 3.6, 0.8, 6, 0, 15.3, 0, W, G(1.5)).box(18, 2, 5, 0, 5, 0, W, T).box(5, 2, 18, 0, 5, 0, W, T).geo() }),
  silo: () => { const k = pad(new Kit(), 46); for (const x of [-10, 10]) for (const z of [-10, 10]) k.cyl(8, 8.4, 16, 10, x, 10, z, M).cyl(3, 8, 4, 10, x, 20, z, L).cyl(8.6, 8.6, 2, 10, x, 12, z, W, T); return { body: k.geo() }; },
  radar: () => ({
    body: pad(new Kit(), 28).cyl(2.4, 6, 24, 6, 0, 14, 0, M).cyl(4, 4, 2, 6, 0, 25, 0, W, T).geo(),
    turret: new Kit().box(18, 8, 1.4, 0, 4, 1.4, L, { rx: -0.25, taper: [0.7, 1] }).box(14, 0.8, 1.6, 0, 4, 1.8, W, G(1.1)).cyl(1.4, 1.4, 4, 6, 0, 1.6, 0, D).geo(), ty: 26,
  }),
  land_factory: () => {
    const k = pad(new Kit(), 78, 3);
    for (const s of [-1, 1]) k.box(15, 19, 66, s * 30, 12, 0, M, { taper: [0.75, 0.94] }).box(5, 1, 54, s * 30, 22, 0, W, T).box(1, 6, 50, s * 21.6, 10, 0, W, G(0.35)).box(6, 6, 6, s * 30, 24, -20, D, { taper: 0.7 });
    k.box(48, 22, 14, 0, 14, -31, L, { taper: [0.9, 0.7] }).box(30, 4, 1, 0, 18, -23.4, W, G(0.7)).box(46, 3, 5, 0, 24, 2, D).box(46, 3, 5, 0, 24, 22, D).box(38, 0.6, 52, 0, 3.6, 4, "#3b3326");
    return { body: k.geo() };
  },
  air_factory: () => {
    const k = pad(new Kit(), 78, 3).box(56, 0.8, 56, 0, 4, 4, K).box(3, 0.4, 44, 0, 4.6, 4, W, G(0.8));
    for (let i = 0; i < 5; i++) k.box(18, 0.4, 1.4, 0, 4.6, -14 + i * 9, W, G(0.5));
    k.box(60, 14, 13, 0, 10, -31, M, { taper: [0.86, 0.7] }).box(50, 1, 7, 0, 17.4, -31, W, T).cyl(5, 6, 16, 8, 28, 14, -26, L).cyl(7, 6, 4, 8, 28, 23, -26, W, G(0.6));
    for (const s of [-1, 1]) k.box(8, 9, 40, s * 33, 7, 6, D, { taper: 0.7 }).box(3, 1, 30, s * 33, 12, 6, W, T);
    return { body: k.geo() };
  },
  forge: () => {
    const k = pad(new Kit(), 110, 4);
    for (const x of [-1, 1]) for (const z of [-1, 1]) k.box(13, 42, 13, x * 42, 25, z * 38, M, { taper: 0.6 }).box(14, 5, 14, x * 42, 16, z * 38, W, T).box(5, 6, 5, x * 42, 48, z * 38, W, G(1.2));
    k.box(96, 6, 8, 0, 42, -38, D).box(96, 6, 8, 0, 42, 38, D).box(8, 6, 78, -42, 42, 0, L).box(8, 6, 78, 42, 42, 0, L).cyl(26, 28, 2, 16, 0, 5, 0, K).cyl(22, 22, 0.8, 16, 0, 6.4, 0, "#ff9a4a", { glow: 0.9 });
    return { body: k.geo() };
  },
  laser_tower: () => ({
    body: pad(new Kit(), 26).cyl(4, 8.5, 16, 6, 0, 10, 0, M).cyl(5.4, 5.4, 2.4, 6, 0, 15, 0, W, T).geo(),
    turret: new Kit().box(7, 4.6, 8.4, 0, 2.4, -0.6, L, { taper: 0.8 }).tube(1, 9, 1.8, 2.4, 6.6, D).tube(1, 9, -1.8, 2.4, 6.6, D).tube(0.7, 1, 1.8, 2.4, 11.4, W, G(1.4)).tube(0.7, 1, -1.8, 2.4, 11.4, W, G(1.4)).geo(), ty: 18,
  }),
  aa_tower: () => ({
    body: pad(new Kit(), 26).cyl(6, 9, 9, 8, 0, 6.4, 0, M).cyl(6.6, 6.6, 2, 8, 0, 10, 0, W, T).geo(),
    turret: new Kit().box(5, 4, 5, 0, 2, 0, D).box(4.6, 5, 10, 5, 4.6, 0.6, L, { rx: -0.7 }).box(4.6, 5, 10, -5, 4.6, 0.6, L, { rx: -0.7 }).box(3.2, 3.6, 0.6, 5, 8, 4.8, W, G(0.9)).box(3.2, 3.6, 0.6, -5, 8, 4.8, W, G(0.9)).geo(), ty: 11,
  }),
  bastion: () => {
    const k = pad(new Kit(), 46, 3).cyl(13, 19, 11, 8, 0, 8, 0, M).cyl(14, 14, 2, 8, 0, 13.4, 0, W, T);
    for (let i = 0; i < 4; i++) { const a = i * 1.571 + 0.785; k.box(7, 9, 7, Math.sin(a) * 23, 6, Math.cos(a) * 23, D, { ry: a, taper: 0.7 }); }
    return { body: k.geo(), turret: new Kit().box(17, 8, 19, 0, 4, -2, L, { taper: [0.72, 0.76] }).box(9, 1, 10, 0, 8.4, -3, W, T).tube(1.9, 20, 3.6, 4, 15, D).tube(1.9, 20, -3.6, 4, 15, D).tube(2.5, 4, 3.6, 4, 24, K).tube(2.5, 4, -3.6, 4, 24, K).geo(), ty: 14 };
  },
};

const cache = new Map<DefId, Model>();
export function model(id: DefId): Model {
  let m = cache.get(id);
  if (!m) cache.set(id, (m = make[id]()));
  return m;
}
