import type { DefId } from "../sim/defs.ts";
import { CELLS, CONCRETE, CRANE, GLASS, GRILLE, HOT, KICK, MESH, PLAIN, PUMP, SPIN, SWAY, TREAD, type Kit, type Opt, type V3 } from "./kit.ts";
import { AMBER, BRASS, CONC, DARK, HULL, IRON, LAMP, M, MP, OCHRE, OLIVE, PALE, RUBBER, RUST, S, SP, STEEL, TEAM, WHITE, aerial, bolts, crate, danger, drum, hatch, ladder, lamp, pane, piston, railing, shine, vent } from "./parts.ts";
import type { Plan } from "./units.ts";

const FORE: Opt = { rx: Math.PI / 2 };
/** A barrel: how far it jumps back, and on which side it is. */
const kick = (a: number, b = 0): Opt => ({ move: { kind: KICK, a, b } });
const eight = (r: number, cut = 0.42): [number, number][] => { const c = r * cut; return [[c, r], [r, c], [r, -c], [c, -r], [-c, -r], [-r, -c], [-r, c], [-c, r]]; };

/** The ground a building stands on: slabs of concrete with cut corners, not all at the same height, on a dark bed. `h` is where it ends. */
function base(k: Kit, s: number, h = 1.6, tile = 9.6): void {
  const n = Math.max(2, Math.round(s / tile)), t = s / n, e = s / 2;
  if (!k.q) { k.plate(eight(e, 1 - (t * 0.8) / e), h, 0, 0, 0, CONC, { skin: CONCRETE, taper: 0.97 }); return; }
  k.plate(eight(e - 0.35, 1 - (t * 0.8) / e), h - 0.35, 0, 0, 0, "#3f3d39", { skin: PLAIN, taper: 0.985 });
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * t - e, z = (j + 0.5) * t - e, edge = i === 0 || j === 0 || i === n - 1 || j === n - 1, r = (Math.sin(i * 12.9 + j * 78.2 + s) * 43758.5) % 1, up = h + (r - 0.5) * (edge ? 0.26 : 0.1), c = ["#7f7d77", "#76746e", "#878580", "#6f6e69"][Math.floor(Math.abs(r) * 4)]!, a = t / 2 - 0.09, o: Opt = { skin: CONCRETE, bevel: 0.14 };
    const cx = i === 0 ? -1 : i === n - 1 ? 1 : 0, cz = j === 0 ? -1 : j === n - 1 ? 1 : 0;
    if (cx && cz) k.plate(([[a, a], [a, -a], [-a, -a], [-a, a]] as [number, number][]).flatMap(([p, q]): [number, number][] => (p * cx > 0 && q * cz > 0 ? (cx * cz > 0 ? [[p * 0.2 - cx * a * 0.2, q], [p, q * 0.2 - cz * a * 0.2]] : [[p, q * 0.2 - cz * a * 0.2], [p * 0.2 - cx * a * 0.2, q]]) : [[p, q]])), up, x, 0, z, c, o);
    else k.box(t - 0.18, up, t - 0.18, x, up / 2, z, c, o);
  }
  // steel along the cut corners, and lamps on them
  for (const x of [-1, 1]) for (const z of [-1, 1]) { const m = e - t * 0.42; k.box(t * 1.02, 0.5, 0.35, x * m, h - 0.05, z * m, OCHRE, { ...M, ry: (x * z > 0 ? 1 : -1) * (Math.PI / 4), skin: 6 }); k.lathe([[0, 0], [0.42, 0], [0.42, 0.5], [0, 0.5]], x * (m - 1.3), h, z * (m - 1.3), IRON, SP).ball(0.34, x * (m - 1.3), h + 0.62, z * (m - 1.3), LAMP, { ...SP, glow: 1.4 }); }
}
/** Steel uprights with braces between them, from a wide square to a narrow one. */
function lattice(k: Kit, r0: number, r1: number, y0: number, y1: number, floors: number, r = 0.3, color = STEEL): void {
  const at = (i: number, y: number): V3 => { const t = (y - y0) / (y1 - y0), q = r0 + (r1 - r0) * t, a = i * (Math.PI / 2) + Math.PI / 4; return [Math.sin(a) * q * Math.SQRT2, y, Math.cos(a) * q * Math.SQRT2]; };
  for (let i = 0; i < 4; i++) {
    k.pipe([at(i, y0), at(i, y1)], r, color, { lod: 0, seg: 6 });
    for (let f = 0; f < floors; f++) { const a = y0 + ((y1 - y0) * f) / floors, b = y0 + ((y1 - y0) * (f + 1)) / floors; k.rod(at(i, a), at(i + 1, b), r * 0.5, color, { lod: 1 }).rod(at(i + 1, a), at(i, b), r * 0.5, color, { lod: 1 }).rod(at(i, b), at(i + 1, b), r * 0.62, color, { lod: 1 }); }
  }
}
/** A fan under a grating, lying flat. */
function fan(k: Kit, r: number, x: number, y: number, z: number, speed = 7): void {
  k.lathe([[r * 0.98, 0], [r * 1.18, 0], [r * 1.12, 0.9], [r * 0.96, 0.9]], x, y, z, DARK, { skin: PLAIN, lod: 1 }).cyl(r, r, 0.08, x, y + 0.1, z, "#0a0b0c", { skin: PLAIN, lod: 1 });
  if (k.q < 2) return;
  for (let i = 0; i < 5; i++) k.at(x, y + 0.45, z, () => k.box(r * 0.42, 0.06, r * 0.82, 0, 0, r * 0.48, STEEL, { ...SP, rz: 0.45, bevel: 0, move: { kind: SPIN, a: speed } }), { ry: i * 1.2566 });
  k.cyl(r * 0.2, r * 0.2, 0.4, x, y + 0.5, z, IRON, SP); for (let i = -1; i <= 1; i++) k.box(r * 2, 0.07, 0.09, x, y + 0.92, z + i * r * 0.5, IRON, SP).box(0.09, 0.07, r * 2, x + i * r * 0.5, y + 0.92, z, IRON, SP);
}
/** A box of a building with a door, for all kinds of small rooms. */
function shed(k: Kit, w: number, h: number, l: number, x: number, y: number, z: number, turn = 0, color = HULL): void {
  k.at(x, y, z, () => { k.box(w, h, l, 0, h / 2, 0, color, { bevel: 0.16 }).box(w * 1.06, 0.3, l * 1.06, 0, h + 0.1, 0, DARK, M).box(1.5, 2.4, 0.16, -w * 0.2, 1.25, l / 2 + 0.04, DARK, S).box(0.5, 0.3, 0.12, -w * 0.2, 2.75, l / 2 + 0.1, AMBER, { ...SP, glow: 1.2 }); vent(k, w * 0.3, 1.1, w * 0.24, h * 0.6, l / 2 + 0.1, { rx: Math.PI / 2 }); }, { ry: turn });
}
/** A tall lamp over a yard. */
function post(k: Kit, x: number, y: number, z: number, h: number, turn: number): void { k.at(x, y, z, () => { k.lathe([[0, 0], [0.4, 0], [0.22, 0.5], [0.14, h], [0, h]], 0, 0, 0, IRON, SP).pipe([[0, h - 0.1, 0], [0, h + 0.4, 0.4], [0, h + 0.3, 1.6]], 0.12, IRON).box(0.7, 0.22, 1, 0, h + 0.2, 1.8, DARK, SP).box(0.5, 0.1, 0.8, 0, h + 0.06, 1.8, LAMP, { ...SP, glow: 1.6 }); }, { ry: turn }); }

/** How far the upgrade of a land factory lifts its cranes, so that heavy units fit under them. */
const LIFT = 5;

export const buildings: Partial<Record<DefId, Plan>> = {
  mex: {
    body: (k) => {
      base(k, 30, 1.5);
      // the mouth of the shaft, and the drill that goes up and down in it
      k.lathe([[5.2, 1.4], [8.4, 1.4], [8.2, 2.6], [7.4, 3.4], [6.2, 3.7], [5.4, 3.1]], 0, 0, 0, DARK).lathe([[0, 1.5], [5.6, 1.5]], 0, 0.2, 0, "#0b0a09", { skin: PLAIN });
      const pump = { kind: PUMP, a: 2.4, b: 1.9 };
      k.lathe([[0, 1], [0.5, 1.2], [1.9, 4.2], [1.9, 5], [1.1, 5.4], [1.1, 13], [0, 13]], 0, 0, 0, STEEL, { skin: PLAIN, move: pump, lod: 0 }); for (let i = 0; i < 5; i++) k.ring(1.5, 0.3, 0, 6 + i * 1.2, 0, i % 2 ? BRASS : IRON, { move: pump, lod: 1 });
      k.lathe([[2.4, 9.4], [3.5, 9.4], [3.7, 10], [3.7, 11.6], [3.3, 12.2], [2.2, 12.2]], 0, 0, 0, HULL).lathe([[3.72, 10.4], [3.95, 10.5], [3.95, 11.1], [3.72, 11.2]], 0, 0, 0, WHITE, shine(1.1)).lathe([[0, 12], [2.4, 12], [2.1, 13], [1.4, 13.6], [0, 13.8]], 0, 0, 0, WHITE, { ...TEAM, lod: 0 });
      lattice(k, 5.6, 2.3, 3, 11, 2, 0.36, OCHRE);
      // plates in its colour around the foot
      k.around(4, () => { k.box(5, 2.5, 0.8, 0, 3, 8, WHITE, { ...TEAM, rx: -0.35 }).box(5.4, 0.4, 1, 0, 1.8, 8.6, DARK, M); bolts(k, [[-2, 3.7, 8.2], [2, 3.7, 8.2], [-2, 2.5, 8.7], [2, 2.5, 8.7]], 0.16, { rx: Math.PI / 2 - 0.35 }); }, Math.PI / 4);
      k.both((b, s) => {
        // what comes up is kept in tanks
        b.lathe([[0, -4.4], [1.3, -4.4], [2, -3.8], [2, 3.8], [1.3, 4.4], [0, 4.4]], 11.2, 4.4, 0, s > 0 ? RUST : BRASS, { rx: Math.PI / 2, skin: PLAIN }); for (const z of [-2.8, 0, 2.8]) b.ring(2.02, 0.15, 11.2, 4.4, z, IRON, { ...FORE, lod: 2 }).box(3.6, 2, 0.6, 11.2, 2.4, z, DARK, z ? {} : S);
        b.pipe([[9.6, 5.4, -1.6], [8, 7.6, -1.6], [5, 8.4, -1], [3.4, 10, -0.6]], 0.42, STEEL, { lod: 1 }).pipe([[9.8, 5, 1.8], [7.4, 6, 1.8], [5.4, 3.6, 1.6]], 0.32, IRON).cyl(0.5, 0.5, 0.3, 11.2, 6.6, 2.2, OCHRE, SP);
      });
      shed(k, 4.4, 3.4, 3.4, -8.6, 1.5, 9.2, 0.7853); crate(k, 1.8, 1.4, 1.8, 9.4, 1.5, 8.6, OLIVE, 0.4); drum(k, 11.6, 1.5, 7, 0.75, 1.9, OCHRE); drum(k, 7.2, 1.5, 11, 0.75, 1.9, OLIVE); post(k, 8.6, 1.5, -9.8, 6, -0.8); post(k, -9, 1.5, -9.4, 5, 0.8);
      k.box(4, 0.8, 5.4, 0, 2.7, -10.6, IRON, { ...M, skin: TREAD, rx: -0.3 }).box(4.6, 0.5, 5.8, 0, 2.3, -10.6, DARK, { ...S, rx: -0.3 });
    },
  },

  /** The old one with more on it, as with the land factory. The drill comes up to 15.4, so all of this stands clear of it. */
  mex_2: {
    body: (k) => { buildings.mex!.body(k); k.seed = 0; buildings.mex_2!.extra!(k); },
    extra: (k) => {
      // four legs over the old tower, and a house on top of them with the winch in it
      k.around(4, () => { k.box(2.3, 14.4, 2.1, 0, 10, 7.3, HULL, { rx: -0.27, bevel: 0.25 }).box(1.2, 9, 0.4, 0, 10.6, 8.3, WHITE, { ...TEAM, rx: -0.27, bevel: 0.1, lod: 1 }).box(3, 1.4, 2.8, 0, 4.9, 8.9, DARK, { ...M, bevel: 0.2 }).box(1.4, 1, 4.8, 0, 15.7, 4.2, OCHRE, { ...M, rx: 0.2 }); }, Math.PI / 4);
      k.plate(eight(8.4), 1.1, 0, 16.6, 0, DARK, { bevel: 0.2 }).box(12, 4.8, 11.4, 0, 20.1, 0, PALE, { taper: 0.88, bevel: 0.4 }).box(11.2, 0.7, 10.6, 0, 22.7, 0, DARK, M).box(9.8, 0.6, 9.2, 0, 23.2, 0, WHITE, { ...TEAM, bevel: 0.12 });
      // the two bars of level 2, in front and on the roof
      k.both((b) => { b.box(3.4, 1.5, 0.4, 2.4, 20.2, 5.5, WHITE, { ...shine(1.7), rx: -0.12 }).box(3, 0.4, 5.6, 2.2, 23.6, 0, WHITE, shine(1.5)).box(0.4, 1.7, 7, 5.8, 20.4, 0, "#9fd4e6", { skin: GLASS, lod: 1, glow: 0.8, rz: 0.14 }); });
      if (k.q === 3) railing(k, [...eight(8), eight(8)[0]!].map(([x, z]): V3 => [x, 17.7, z]), 1.3, OCHRE);
      aerial(k, 4.6, 23.4, -4, 6); k.lathe([[0, 0], [1.3, 0], [1.1, 1.6], [0.95, 6.6], [1.25, 6.8], [1.25, 7.6], [0.85, 7.6], [0.75, 6], [0, 6]], -6.4, 17.7, -5.2, RUST, { skin: PLAIN }).ring(1.08, 0.14, -6.4, 21.6, -5.2, STEEL, S);
      // a tank in front for all it brings up, and the pipes that fill it
      k.lathe([[0, -4.6], [1.6, -4.6], [2.5, -3.8], [2.5, 3.8], [1.6, 4.6], [0, 4.6]], 0, 4.5, 12, BRASS, { rz: Math.PI / 2, skin: PLAIN }); for (const x of [-2.9, 0, 2.9]) k.box(0.7, 2.6, 4.2, x, 2.6, 12, DARK, x ? M : S);
      k.both((b) => { b.pipe([[2.6, 6.6, 11.6], [2.6, 10, 11], [2.6, 15.6, 9.2], [2.6, 17.4, 5.6]], 0.55, STEEL, { lod: 1, bend: 1.4 }).ring(2.52, 0.17, 1.6, 4.5, 12, IRON, { rz: Math.PI / 2, lod: 2 }); });
    },
  },

  solar: {
    body: (k) => {
      base(k, 46, 1.4, 11.5);
      for (const x of [-1, 1]) for (const z of [-1, 1]) k.at(x * 11.2, 0, z * 11.2, () => {
        const r = 0.34;
        k.lathe([[0, 1.3], [1.9, 1.3], [1.7, 2.2], [0.75, 2.5], [0.75, 5.4], [0, 5.4]], 0, 0, 0, IRON, { skin: PLAIN }).axle(0.55, 13, 0, 5.7, 0, STEEL, MP); k.both((b) => piston(b, [2.4, 2, 2.4], [3, 5.6, 3.6], 0.26));
        k.at(0, 6.4, 0, () => {
          k.box(18.8, 0.34, 18.4, 0, 0, 0, DARK, { bevel: 0.08 }); for (const s of [-5, 0, 5]) k.box(0.5, 0.8, 17.4, s, -0.5, 0, DARK, M);
          for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) k.box(5.9, 0.16, 8.8, (i - 1) * 6.2, 0.25, (j - 0.5) * 9.1, "#16305a", { skin: CELLS, bevel: 0.05 });
          for (const s of [-1, 1]) k.box(18.9, 0.3, 0.3, 0, 0.3, s * 9.2, PALE, S).box(0.3, 0.3, 18.6, s * 9.4, 0.3, 0, PALE, S); k.box(18.9, 0.26, 1.1, 0, 0.32, 0, WHITE, { ...TEAM, bevel: 0.05 });
        }, { rx: r });
        k.box(2.6, 1.7, 1.7, x * 7.6, 2.2, z * 7.2, HULL, { ...M, bevel: 0.1 }).box(0.6, 0.3, 0.1, x * 7.6, 2.5, z * 7.2 + 0.9, WHITE, shine(1.4, 2)).cable([x * -1, 2, z * -1], [x * -7.4, 1.8, z * -7.4], 0.2, 0.26);
      });
      // in the middle: what turns it into something useful
      k.lathe([[0, 1.3], [4.4, 1.3], [4.1, 3.2], [3, 3.8], [2.6, 7.4], [3.1, 7.9], [3.1, 8.7], [2.3, 9.2], [0, 9.2]], 0, 0, 0, HULL).lathe([[2.8, 4.4], [3.3, 4.6], [3.2, 6.9], [2.8, 7]], 0, 0, 0, WHITE, TEAM).lathe([[0, 9], [1.7, 9], [1.7, 9.4], [1.2, 9.7], [0, 9.7]], 0, 0, 0, IRON, MP).ball(1.35, 0, 10.6, 0, WHITE, shine(1.2));
      k.around(6, () => k.box(0.5, 4.6, 0.7, 0, 5.4, 3.2, DARK, S)); k.around(4, () => k.box(1.6, 0.25, 9, 0, 1.55, 7.4, IRON, { ...M, skin: MESH }));
      k.around(3, () => k.pipe([[0, 9.4, 1.5], [0, 11.4, 1.9], [0, 12.2, 1]], 0.13, STEEL)); post(k, 0, 1.4, -19.5, 5, 0); post(k, 0, 1.4, 19.5, 5, Math.PI);
    },
  },

  fusion: {
    body: (k) => {
      base(k, 78, 2, 11);
      k.plate(eight(24, 0.44), 2.6, 0, 1.8, 0, DARK, { taper: 0.95 }).plate(eight(21, 0.44), 1.2, 0, 4.2, 0, HULL, { taper: 0.97 });
      // the vessel, open above, with the light standing in it
      k.lathe([[0, 5], [15, 5], [16.4, 6.6], [16.4, 10.4], [14.6, 12], [13, 15.4], [11.4, 16.2], [10.2, 15], [10, 9], [0, 8.4]], 0, 0, 0, HULL, { bevel: 0.45 });
      k.lathe([[16.42, 7.4], [16.9, 7.6], [16.9, 9.2], [16.42, 9.4]], 0, 0, 0, WHITE, TEAM).lathe([[14.9, 11.8], [15.5, 12.2], [13.9, 15.2], [13.2, 15.2]], 0, 0, 0, DARK, M);
      k.ball(7.2, 0, 17.6, 0, "#bfe9ff", { glow: 1.25 }); k.lathe([[2.4, 8.6], [3.4, 8.6], [1.6, 11], [0, 11]], 0, 0, 0, STEEL, MP);
      k.ring(9.6, 0.62, 0, 17.6, 0, BRASS, { rx: 0.5, move: { kind: SPIN, a: 0.8 }, lod: 0 }).ring(11.2, 0.5, 0, 17.6, 0, STEEL, { rx: -0.9, move: { kind: SPIN, a: -0.55 }, lod: 0 });
      k.around(6, () => {
        // a magnet on a buttress, six times
        k.prism([[14.6, 4], [21.6, 4], [20.8, 12], [17.6, 21], [14.4, 22.4], [14.4, 17]], 3.4, 0, 0, 0, DARK, { bevel: 0.35 }).prism([[18.6, 9], [21.9, 8.4], [21.2, 13], [18.7, 18.4]], 3.9, 0, 0, 0, WHITE, { ...TEAM, bevel: 0.2 });
        k.lathe([[0, 0], [1.9, 0], [1.9, 1.4], [1.3, 1.8], [1.3, 3.6], [0, 3.6]], 0, 20, 14, IRON, { ...MP, rx: -1.15 }).ball(0.85, 0, 21.6, 10.6, "#bfe9ff", { ...MP, glow: 1.6 }); for (let i = 0; i < 4; i++) k.box(4, 0.5, 1, 0, 7 + i * 3.2, 20.8 - i * 1.05, BRASS, { ...S, rx: 0.28 });
        k.pipe([[2.6, 3, 24], [2.6, 7.8, 22.4], [2.6, 8.6, 17], [2.2, 8.4, 15.6]], 0.55, RUST, { lod: 1 });
      });
      for (const x of [-1, 1]) for (const z of [-1, 1]) k.at(x * 29, 0, z * 29, () => {
        // cooling towers, pinched in the middle
        k.lathe([[0, 1.9], [6.4, 1.9], [6.5, 3], [5.6, 5], [4.6, 9.5], [4.3, 12.6], [4.7, 16.4], [5.2, 17.4], [4.7, 17.4], [4.2, 16], [3.9, 12.6], [0, 12]], 0, 0, 0, CONC, { skin: CONCRETE }).lathe([[4.34, 13], [4.62, 13.1], [4.9, 15.4], [4.6, 15.6]], 0, 0, 0, WHITE, TEAM).lathe([[5.2, 17.2], [5.5, 17.3], [5.5, 17.8], [5.1, 17.8]], 0, 0, 0, IRON, MP);
        fan(k, 3.6, 0, 12.4, 0, 5); ladder(k, x * 4.2, 2, 17.6, z * 4.2, Math.atan2(x, z), 1); k.pipe([[-x * 5, 4, -z * 3], [-x * 10, 4, -z * 5], [-x * 14, 5.6, -z * 12]], 1, STEEL, { lod: 0 }).pipe([[-x * 3, 7, -z * 5], [-x * 5, 7, -z * 10], [-x * 12, 9, -z * 14]], 0.6, RUST, { lod: 1 });
      });
      k.both((b, s) => {
        // transformers on both sides
        b.box(9, 4.4, 5, 31, 4, 0, HULL, { bevel: 0.25 }).box(9.4, 0.5, 5.4, 31, 6.4, 0, DARK, M); for (const z of [-1.4, 1.4]) for (const x of [28.6, 31, 33.4]) b.lathe([[0, 0], [0.62, 0], [0.4, 0.4], [0.62, 0.8], [0.4, 1.2], [0.62, 1.6], [0.35, 2], [0, 2.6]], x, 6.5, z, "#a8674a", SP); for (let i = 0; i < 7; i++) b.box(0.25, 3, 6.2, 27.8 + i * 1.06, 4, 0, DARK, SP);
        b.cable([28.6, 8.8, 0], [21, 12, 0], 1.6, 0.3).cable([31, 8.8, 1.4], [20.6, 13, 3], 1.8, 0.3); b.box(3, 0.24, 12, 26, 2.1, s * 12, IRON, { ...M, skin: MESH }); railing(b, [[27.6, 2.2, s * 6], [27.6, 2.2, s * 18], [24.4, 2.2, s * 18]], 1.5);
      });
      shed(k, 9, 5.4, 6, 0, 2, 33, 0); shed(k, 7, 4.4, 5, 0, 2, -33, Math.PI); pane(k, 3, 1.1, 2.6, 6, 36.1, {}, 0.8); for (const x of [-8, 8]) { post(k, x, 2, 35, 8, Math.PI); post(k, x, 2, -35, 8, 0); } crate(k, 2.6, 2, 2.6, 12, 2, 32, OLIVE, 0.3); crate(k, 2, 1.6, 2.4, 14.6, 2, 33.6, OCHRE, -0.2); for (let i = 0; i < 3; i++) drum(k, -12 - i * 1.9, 2, 33 + (i % 2), 0.85, 2.2, i ? OLIVE : OCHRE);
    },
  },

  fabricator: {
    body: (k) => {
      base(k, 30, 1.5);
      k.plate(eight(9.4, 0.5), 2, 0, 1.4, 0, DARK, { taper: 0.95 }).plate(eight(8, 0.5), 4.4, 0, 3.2, 0, HULL, { taper: 0.82, bevel: 0.35 });
      k.lathe([[0, 7.4], [5.6, 7.4], [5.2, 8.6], [4, 9], [3.6, 8.2], [0, 7.8]], 0, 0, 0, IRON, { skin: PLAIN }).ball(2.5, 0, 11.4, 0, "#ffe7a8", { glow: 1.5 });
      k.ring(4.2, 0.45, 0, 11.4, 0, BRASS, { rx: 0.35, move: { kind: SPIN, a: 1.7 }, lod: 0 }).ring(3.4, 0.28, 0, 11.4, 0, STEEL, { rx: 1.2, move: { kind: SPIN, a: -2.3 }, lod: 1 });
      k.around(4, () => {
        // claws that hold the light
        k.prism([[5.6, 5.6], [8.4, 5], [8, 9.6], [5.8, 9]], 1.5, 0, 0, 0, DARK, { bevel: 0.2 }).prism([[5.7, 8.9], [8, 9.5], [5.8, 13.4], [3.6, 14.2], [4.3, 12]], 1.5, 0, 0, 0, DARK, { bevel: 0.2 }).prism([[7.2, 6.4], [8.6, 6], [8.2, 9.4], [6.6, 12.2]], 1.9, 0, 0, 0, WHITE, { ...TEAM, bevel: 0.12 }).ball(0.55, 0, 14, 3.4, AMBER, { ...MP, glow: 1.5 });
        k.box(4.2, 2, 0.5, 0, 4.9, 7.7, IRON, { ...M, skin: GRILLE, rx: -0.3 }).box(2.6, 0.4, 0.3, 0, 6.5, 7.1, WHITE, shine(1.2, 1));
      });
      k.around(4, (_, i) => { k.lathe([[0, 1.4], [1.7, 1.4], [1.7, 5.4], [1.2, 6.2], [0, 6.4]], 0, 0, 14.2, i % 2 ? BRASS : STEEL, { skin: PLAIN }).lathe([[1.72, 2.6], [1.9, 2.7], [1.9, 3.2], [1.72, 3.3]], 0, 0, 14.2, IRON, SP).pipe([[0, 5.8, 13.6], [0, 7.4, 12], [0, 7, 9], [0, 6, 7.6]], 0.42, RUST, { lod: 1 }).cable([1, 5, 13], [2.6, 7.4, 6.6], 0.8, 0.2); }, Math.PI / 4);
      k.both((b) => { vent(b, 2.4, 2.2, 11.8, 1.7, 2.6); crate(b, 1.7, 1.5, 1.7, 11.6, 1.5, -2.8, OLIVE, 0.2); });
    },
  },

  silo: {
    body: (k) => {
      base(k, 46, 1.6, 11.5);
      for (const x of [-1, 1]) for (const z of [-1, 1]) k.at(x * 10.2, 1.5, z * 10.2, () => {
        k.lathe([[0, 0], [8.7, 0], [8.7, 0.9], [8.1, 1.1], [8.1, 14], [7.6, 15.2], [5.4, 17], [2.2, 18.2], [0, 18.4]], 0, 0, 0, HULL, { bevel: 0.25 }).lathe([[8.12, 9.6], [8.4, 9.7], [8.4, 12.6], [8.12, 12.7]], 0, 0, 0, WHITE, TEAM);
        for (const y of [3.4, 6.4, 13.6]) k.ring(8.12, 0.2, 0, y, 0, DARK, M); k.lathe([[0, 18], [1.8, 18], [1.8, 19.2], [1.2, 19.6], [0, 19.6]], 0, 0, 0, IRON, MP);
        const a = Math.atan2(x, z); ladder(k, Math.sin(a) * 8.5, 0.4, 15.6, Math.cos(a) * 8.5, a);
        k.at(0, 0, 0, () => { for (let i = 0; i < 6; i++) k.box(0.45, 12.6, 0.4, 0, 7.4, 0, DARK, S).at(0, 0, 0, () => k.box(0.4, 12.8, 0.35, 0, 7.4, 8.2, DARK, S), { ry: i * 1.047 + 0.4 }); });
        k.box(0.7, 3, 0.3, Math.sin(a - 0.9) * 8.3, 5, Math.cos(a - 0.9) * 8.3, WHITE, { ...shine(1, 1), ry: a - 0.9 });
        // rails on the roof
        if (k.q === 2) k.at(0, 14.9, 0, () => railing(k, Array.from({ length: 13 }, (_, i): V3 => [Math.sin(i * 0.5236) * 7.5, 0, Math.cos(i * 0.5236) * 7.5]), 1.4, OCHRE));
      });
      // pipes between the tanks, and the pump house under them
      for (const s of [-1, 1]) k.pipe([[s * 10.2, 20.4, -9], [s * 10.2, 21.6, -7.4], [s * 10.2, 21.6, 7.4], [s * 10.2, 20.4, 9]], 0.75, RUST, { lod: 0, bend: 1.6 }).pipe([[-9, 20.4, s * 10.2], [-7.4, 21.4, s * 10.2], [7.4, 21.4, s * 10.2], [9, 20.4, s * 10.2]], 0.6, STEEL, { lod: 1, bend: 1.4 }).box(2.4, 0.2, 13, s * 0.0 + s * 10.2, 18.9, 0, IRON, { ...S, skin: MESH });
      k.box(6, 5, 6, 0, 4, 0, DARK, { bevel: 0.25 }).box(6.6, 0.5, 6.6, 0, 6.7, 0, HULL, M); fan(k, 1.9, 0, 6.9, 0); k.around(4, () => { k.pipe([[0, 3, 3], [0, 3, 6], [0, 2.4, 9]], 0.6, BRASS, { lod: 1 }).ring(0.75, 0.13, 0, 4.2, 4.6, "#b8442e", SP).rod([0, 3.4, 4.6], [0, 4.2, 4.6], 0.1, IRON); }, Math.PI / 4);
      k.around(4, () => { crate(k, 2.2, 1.6, 2.2, 1.6, 1.6, 20, OLIVE, 0.2); drum(k, -1.6, 1.6, 20, 0.85, 2.2, OCHRE); });
    },
  },

  radar: {
    ty: 26,
    body: (k) => {
      base(k, 28, 1.5);
      k.plate(eight(5.6, 0.5), 1.6, 0, 1.4, 0, DARK, { taper: 0.9 }); lattice(k, 4, 1.7, 2.6, 23.4, 4, 0.34, HULL);
      k.lathe([[0, 3], [1.1, 3], [0.9, 22], [0, 22]], 0, 0, 0, IRON, { skin: PLAIN }).lathe([[0, 22.6], [3.1, 22.6], [3.4, 23.2], [3.4, 24.4], [2.6, 25.2], [2.2, 26], [0, 26]], 0, 0, 0, HULL).lathe([[3.42, 23.3], [3.7, 23.4], [3.7, 24.2], [3.42, 24.3]], 0, 0, 0, WHITE, TEAM);
      for (const y of [9, 16]) { k.plate(eight(4 - (y - 9) * 0.11, 0.5), 0.24, 0, y, 0, IRON, { ...M, skin: MESH }); if (k.q === 2) railing(k, Array.from({ length: 9 }, (_, i): V3 => { const r = 4.1 - (y - 9) * 0.11; return [Math.sin(i * 0.7854 + 0.39) * r, y + 0.24, Math.cos(i * 0.7854 + 0.39) * r]; }), 1.2, OCHRE); }
      ladder(k, 0, 2.6, 22.6, 2.4, 0, 0.9); for (const a of [0.785, 2.356, 3.927, 5.498]) k.cable([Math.sin(a) * 12, 1.6, Math.cos(a) * 12], [Math.sin(a) * 2, 21, Math.cos(a) * 2], 0.6, 0.1, STEEL, { lod: 1 }).box(1.4, 1, 1.4, Math.sin(a) * 12, 1.9, Math.cos(a) * 12, CONC, { ...S, skin: CONCRETE });
      shed(k, 6.4, 4, 5, 8, 1.5, 7, 0.35, PALE); k.box(5, 0.24, 3.4, 8, 5.9, 7, WHITE, { ...TEAM, ry: 0.35, bevel: 0.08 }); fan(k, 1, 9.2, 5.9, 6.2); crate(k, 2.4, 1.8, 2, -8.6, 1.5, 7.6, OLIVE, 0.5); drum(k, -6, 1.5, 9.6, 0.75, 1.9, OCHRE); k.box(4.4, 2.6, 3, -8.6, 2.8, -7.4, HULL, { bevel: 0.15 }).box(0.2, 1.4, 2, -10.85, 2.8, -7.4, IRON, { ...S, skin: GRILLE }).box(3, 0.5, 0.2, -8.6, 3, -5.86, WHITE, shine(1.2, 1)).cable([-6.6, 3.8, -6.4], [-1.4, 11, -1.4], 1.6, 0.2).cable([5.4, 5.2, 5], [1.4, 14, 1.4], 1.6, 0.2);
    },
    turret: (k) => {
      k.lathe([[0, -0.2], [2, -0.2], [2, 0.6], [1.3, 1], [1.2, 2.6], [0, 2.6]], 0, 0, 0, IRON, { skin: PLAIN }).box(3.2, 2.2, 2.6, 0, 3, -0.6, HULL, { bevel: 0.16 }).box(2, 1.2, 1.4, 0, 3, -2.4, DARK, M);
      // a bent plate made of ribs and mesh, with the horn in front of it
      const w = 9.4, n = 7;
      for (let i = 0; i < n; i++) { const a = ((i + 0.5) / n - 0.5) * 1.5, r = 9, x = Math.sin(a) * r, z = 1.4 + r - Math.cos(a) * r; k.at(x, 3.8, z, () => { k.box((w * 1.72) / n, 6.4 - Math.abs(i - 3) * 0.62, 0.28, 0, 0, 0, i % 2 ? PALE : HULL, { skin: MESH, bevel: 0.04 }).box(0.24, 6.7 - Math.abs(i - 3) * 0.62, 0.5, (w * 0.86) / n, 0, -0.2, DARK, M); }, { ry: -a, rx: -0.12 }); }
      k.pipe([[-6.2, 5.6, 4.2], [-3.4, 6.6, 1.4], [0, 7, 0.9], [3.4, 6.6, 1.4], [6.2, 5.6, 4.2]], 0.24, WHITE, { ...TEAM, lod: 0 }).pipe([[-6.2, 2, 4.2], [-3.4, 1, 1.6], [0, 0.7, 1.2], [3.4, 1, 1.6], [6.2, 2, 4.2]], 0.24, WHITE, { ...TEAM, lod: 0 });
      k.box(10.6, 0.5, 0.4, 0, 3.8, 1.9, WHITE, { ...shine(1.1), bevel: 0.1 }).lathe([[0, 0], [0.9, 0], [0.5, 1.4], [0, 1.4]], 0, 3.8, 8.8, BRASS, { ...MP, rx: -Math.PI / 2 }); for (const [x, y] of [[-4.4, 2], [4.4, 2], [0, 6.8]] as const) k.rod([x, y, 2], [0, 3.8, 8.6], 0.14, STEEL, { lod: 1 });
      k.lathe([[0, 0], [0.24, 0], [0.24, 0.5], [0, 0.6]], 0, 7.2, 1, "#ff5a3c", { ...SP, glow: 1.6 }).box(2.6, 1.3, 1, 0, 2.6, -3.6, IRON, S);
    },
  },

  land_factory: {
    body: (k, up = 0) => {
      base(k, 78, 2.6, 11);
      // the floor units are put together on, and the ramp they leave by
      k.box(37, 1.3, 50, 0, 3.1, 4, DARK, { bevel: 0.2 }).box(33, 0.24, 46, 0, 3.84, 3.6, IRON, { skin: MESH }).plate(eight(12, 0.5), 0.6, 0, 3.7, 6, HULL, {}).lathe([[8.6, 4.2], [9.2, 4.2], [9.2, 4.5], [8.6, 4.5]], 0, 0.02, 6, WHITE, shine(1));
      k.prism([[29, 4], [38.6, 1], [38.6, 0.4], [29, 0.4]], 31, 0, 0, 0, DARK, M); for (const s of [-1, 1]) danger(k, 1.3, 0.3, 24, s * 17.4, 3.86, 15.4, { bevel: 0.05 }), k.box(0.5, 0.5, 44, s * 16.2, 4, 3.6, LAMP, { ...MP, glow: 0.55 });
      k.both((b, s) => {
        // a hall on each side: a roof like a saw, with windows to the light
        b.box(14.4, 11, 62, 29.6, 8, -1, HULL, { bevel: 0.4 }).box(15.2, 0.9, 63, 29.6, 13.7, -1, DARK, M).box(0.6, 3, 50, 37.05, 9.6, -2, WHITE, { ...TEAM, bevel: 0.15 });
        for (let i = 0; i < 6; i++) { const z = -26.6 + i * 10; b.prism([[-4.6, 0], [4.6, 0], [4.4, 1.2], [-3.4, 6.2], [-4.6, 6.2]], 13.6, 29.6, 14, z, i % 2 ? HULL : PALE, { bevel: 0.2 }).at(29.6, 17.3, z - 4.72, (c) => c.box(11.6, 3.6, 0.2, 0, 0, 0, "#9fd4e6", { skin: GLASS, lod: 1, glow: 0.55 })); for (const x of [-3, 0, 3]) b.box(0.24, 3.8, 0.4, 29.6 + x, 17.2, z - 4.8, DARK, S); if (i % 2) b.box(9, 0.3, 4, 29.6, 17.45, z + 0.7, WHITE, { ...TEAM, rx: 0.565, bevel: 0.08 }); }
        for (let i = 0; i < 7; i++) b.box(1.5, 10.6, 1.8, 37.2, 7.6, -29 + i * 9.3, DARK, { ...M, rz: 0.09, bevel: 0.15 }).box(1, 9.4, 1.4, 22, 8.4, -26 + i * 9, DARK, S);
        // inside: a strip of light, and arms that work
        b.box(0.4, 0.7, 48, 22.1, 12, 2, WHITE, shine(1.1)).box(0.3, 4.4, 40, 22.2, 7.6, 2, IRON, { ...M, skin: GRILLE });
        for (const [z, p] of [[-6, 0], [14, 2.4]] as const) {
          const sway = { kind: SWAY, a: 0, b: 4.4, c: 0.7, d: p + s }, o: Opt = { move: sway };
          b.box(3, 1.3, 14, 19.8, 4.9, z, DARK, M).box(2.6, 1.6, 3, 19.8, 6.2, z, OCHRE, { ...o, bevel: 0.2 }).lathe([[0, 0], [1.3, 0], [1.1, 1.4], [0, 1.4]], 19.8, 7, z, IRON, { ...MP, move: sway }).box(1.1, 6.4, 1.3, 18.6, 10.4, z, OCHRE, { ...o, rz: 0.4 }).axle(0.95, 1.8, 17.3, 13.3, z, IRON, { ...MP, move: sway }).box(6.4, 1, 1.1, 14.4, 12.2, z, OCHRE, { ...o, rz: 0.36 }).box(1.2, 1.6, 1.2, 11.6, 10.4, z, DARK, { ...M, move: sway }).ball(0.42, 11.4, 9.5, z, "#7dffb0", { ...SP, glow: 1.6, move: sway });
        }
        b.pipe([[38, 3, -26], [38.4, 11, -26], [38.4, 11, 22], [38, 3, 24]], 0.6, RUST, { lod: 1, bend: 1.6 }).pipe([[38.6, 9, -24], [38.6, 9, 20], [36, 5, 23]], 0.36, STEEL, { bend: 1.2 });
        b.lathe([[0, 0], [2.2, 0], [1.9, 3], [1.6, 9], [1.95, 9.3], [1.95, 10.2], [1.5, 10.2], [1.3, 8], [0, 8]], 27, 19, -29, RUST, { skin: PLAIN }).lathe([[0, 0], [1.9, 0], [1.4, 7], [1.7, 7.3], [1.7, 8], [1.3, 8], [1.1, 6], [0, 6]], 32.4, 19, -29, RUST, { skin: PLAIN }).ring(1.85, 0.16, 27, 24, -29, STEEL, S);
        b.box(6, 4.4, 3, 34.6, 4.8, 33.4, HULL, { bevel: 0.2 }).box(4, 0.4, 0.2, 34.6, 6, 35, WHITE, shine(1.3, 1)); post(b, 20, 2.6, 34.6, 9, Math.PI * 0.8); if (s > 0) { crate(b, 3, 2.2, 3, 26, 2.6, 34.6, OLIVE, 0.1); crate(b, 2.2, 1.8, 2.6, 28.8, 2.6, 35, OCHRE, -0.3); crate(b, 2, 1.6, 2, 26.4, 4.8, 34.6, OLIVE, 0.6); } else for (let i = 0; i < 4; i++) drum(b, 25 + i * 1.8, 2.6, 34.4 + (i % 2) * 1.2, 0.85, 2.2, i % 2 ? OCHRE : OLIVE);
      });
      // the high hall behind, and its crane
      k.box(46, 18, 13, 0, 11.4, -31, HULL, { bevel: 0.45, taper: [0.96, 0.86] }).box(44, 0.8, 11.6, 0, 20.7, -31, DARK, M).box(30, 1.9, 0.5, 0, 17.6, -24.7, "#9fd4e6", { skin: GLASS, lod: 1, glow: 0.8, rx: -0.09 }).box(28, 9, 0.7, 0, 8.4, -24.1, IRON, { skin: GRILLE, rx: -0.05 }).box(32, 1, 1.4, 0, 13.6, -24.1, WHITE, TEAM).box(20, 0.36, 8, 0, 21.3, -31, WHITE, { ...TEAM, bevel: 0.1 });
      for (let i = 0; i < 7; i++) k.box(0.3, 2.1, 0.5, -13.2 + i * 4.4, 17.6, -24.5, DARK, S); k.both((b) => { fan(b, 2.6, 16, 21.1, -31, 6); b.box(1.6, 17, 1.6, 23.4, 11, -24.8, DARK, M); vent(b, 5, 3, 6, 21.6, -34.6); });
      for (const [z, p] of [[-4, 0], [18, 2.1]] as const) { const sway = { kind: CRANE, a: LIFT - up, b: 6, c: 0.33, d: p }; k.box(44, 1.5, 1.6, 0, 16.2 + up, z - 0.9, OCHRE, { move: sway, bevel: 0.15 }).box(44, 1.5, 0.5, 0, 16.2 + up, z + 1.5, OCHRE, { ...M, move: sway }).box(3.6, 1.5, 4, p ? 6 : -5, 17.4 + up, z, DARK, { ...M, move: sway }).rod([p ? 6 : -5, 16.6 + up, z], [p ? 6 : -5, 14 + up, z], 0.16, IRON, { move: sway }).box(1.4, 0.9, 1.4, p ? 6 : -5, 13.8 + up, z, STEEL, { ...S, move: sway }); }
      aerial(k, 12, 21, -33, 11); aerial(k, -14, 21, -34, 8);
    },
  },

  /** The old one with more on it, so that one sees it has been upgraded. What is new starts with the same paint as `extra` alone. */
  land_factory_2: {
    body: (k) => { buildings.land_factory!.body(k, LIFT); k.seed = 0; buildings.land_factory_2!.extra!(k); },
    extra: (k) => {
      // another floor on the high hall
      k.box(26, 11.6, 11, 0, 27, -31, PALE, { bevel: 0.45, taper: [0.94, 0.86] }).box(25.6, 0.9, 10.4, 0, 33, -31, DARK, M).box(20, 0.5, 6.4, 0, 33.6, -31, WHITE, { ...TEAM, bevel: 0.12 }).box(20, 2.4, 0.5, 0, 29.4, -25.7, "#9fd4e6", { skin: GLASS, lod: 1, glow: 0.9, rx: -0.13 }).box(23, 1.3, 1.2, 0, 26, -25.4, WHITE, TEAM);
      for (let i = 0; i < 6; i++) k.box(0.35, 2.7, 0.6, -10 + i * 4, 29.4, -25.5, DARK, { ...S, rx: -0.13 }); aerial(k, 8, 33.6, -33, 9); aerial(k, -9, 33.6, -33, 12);
      // a gate where the heavy units drive out, with the two bars of level 2 on it
      k.box(46, 4.4, 5, 0, 25.4, 29.6, HULL, { bevel: 0.4 }).box(47, 0.7, 5.8, 0, 27.8, 29.6, DARK, M).box(38, 0.4, 3.4, 0, 28.2, 29.6, WHITE, { ...TEAM, bevel: 0.1 }).box(44, 0.8, 0.8, 0, 22.9, 31.4, LAMP, { ...MP, glow: 0.8 });
      k.both((b) => {
        b.box(5.4, 2.6, 0.5, 4.2, 25.4, 32.2, WHITE, shine(1.7)).box(5.4, 0.4, 2.2, 4.2, 28.5, 29.6, WHITE, shine(1.5));
        b.box(8.6, 24, 8, 25, 14.4, 29.4, HULL, { taper: 0.86, bevel: 0.5 }).box(7, 10, 0.7, 25, 11.4, 33.6, WHITE, { ...TEAM, rx: -0.05, bevel: 0.2 }).box(8.4, 1.2, 8, 25, 27, 29.4, DARK, M).prism([[-4, 0], [4, 0], [2.6, 2.4], [-2.6, 2.4]], 7, 25, 27.6, 29.4, OCHRE, { bevel: 0.3 }).ball(0.9, 25, 31, 29.4, "#ff5a3c", { ...MP, glow: 1.8 });
        b.box(5, 1.6, 0.5, 25, 19.4, 33.2, IRON, { ...M, skin: GRILLE }); danger(b, 8.8, 1, 0.4, 25, 4.6, 33.9, { bevel: 0.05 }); ladder(b, 20.4, 3, 25, 29.4, -Math.PI / 2, 1.4); b.pipe([[21, 9, 27], [17.6, 9, 27], [17.6, 21, 28.4], [17.6, 23.6, 29]], 0.45, RUST, { lod: 1, bend: 1.4 });
        // the rail its cranes run on, now that they hang higher
        b.box(1.2, 0.9, 39.6, 22.5, 20, 5.6, DARK, M).box(0.4, 0.3, 39.6, 22.3, 20.5, 5.6, STEEL, S); for (let i = 0; i < 5; i++) b.box(0.8, 5.8, 1, 22.6, 16.8, -13.4 + i * 9.5, OCHRE, { bevel: 0.12 });
        // a power house on the roof of each hall, with a large fan, and what it feeds
        b.box(12.6, 7.4, 21, 30, 18.4, -3.6, DARK, { taper: [0.9, 0.95], bevel: 0.4 }).box(11, 0.8, 19.6, 30, 22.4, -3.6, HULL, { bevel: 0.2 }).box(0.6, 3.2, 16, 36.1, 18.4, -3.6, WHITE, { ...TEAM, rz: 0.09, bevel: 0.14 }).box(0.5, 1, 15, 23.7, 20, -3.6, WHITE, shine(1.3)); fan(b, 4, 30, 22.8, -8, 5); fan(b, 4, 30, 22.8, 1.4, -5);
        for (const z of [10, 15.2]) b.lathe([[0, -4.6], [1.6, -4.6], [2.3, -3.8], [2.3, 3.8], [1.6, 4.6], [0, 4.6]], 30, 20.4, z, BRASS, { rz: Math.PI / 2, skin: PLAIN }).box(1, 3.4, 3.8, 27.4, 18.4, z, DARK, M).box(1, 3.4, 3.8, 32.6, 18.4, z, DARK, M); b.pipe([[25.6, 20.4, 10], [23.6, 20.4, 10], [23.6, 20.4, 7.6]], 0.5, STEEL, { lod: 1 });
        b.lathe([[0, 0], [2.2, 0], [1.9, 4], [1.6, 14], [2, 14.4], [2, 15.8], [1.5, 15.8], [1.3, 12], [0, 12]], 20, 20, -34.4, RUST, { skin: PLAIN }).ring(1.85, 0.2, 20, 28.6, -34.4, STEEL, S).ring(1.8, 0.2, 20, 31.4, -34.4, STEEL, S).lathe([[0, 0], [1.25, 0], [0, 0.1]], 20, 34.6, -34.4, "#ff8a3c", { ...MP, glow: 1.1 });
      });
    },
  },

  air_factory: {
    body: (k) => {
      base(k, 78, 2.6, 11);
      // the deck
      k.plate(eight(27, 0.62), 1.6, 0, 2.4, 5, DARK, {}).box(44, 0.14, 44, 0, 4.05, 5, IRON, { skin: MESH, bevel: 0 }).lathe([[14.4, 4.1], [15.4, 4.1], [15.4, 4.28], [14.4, 4.28]], 0, 0.02, 5, WHITE, shine(0.8)).lathe([[7, 4.1], [7.5, 4.1], [7.5, 4.26], [7, 4.26]], 0, 0.02, 5, PALE, SP);
      for (let i = 0; i < 9; i++) if (i !== 4) k.box(0.7, 0.18, 2.8, 0, 4.2, -14 + i * 4.75, WHITE, { ...SP, bevel: 0 }); k.both((b) => { for (let i = 0; i < 8; i++) b.lathe([[0, 0], [0.42, 0], [0.3, 0.3], [0, 0.34]], 20.6, 4.1, -13 + i * 5.2, LAMP, { ...SP, glow: 1.7 }); danger(b, 1, 0.2, 38, 22.6, 4.14, 5, { bevel: 0 }); });
      // a vaulted hangar behind, its door half open
      k.at(0, 2.6, -30, () => {
        const arch = (r: number, l: number, z: number, c: string, o: Opt, wide = 1.3) => k.at(0, 0, z, () => k.lathe([[0, -l / 2], [r, -l / 2], [r, l / 2], [0, l / 2]], 0, 0, 0, c, { ...o, rx: Math.PI / 2 }), {}) && wide;
        k.loft([{ z: -7.6, at: Array.from({ length: 13 }, (_, i): [number, number] => { const a = -Math.PI / 2 + Math.max(0, (i / 12)) * Math.PI; return i === 0 ? [21, 0] : i === 12 ? [-21, 0] : [Math.sin(-a) * 21, 1 + Math.cos(a) * 14]; }).slice().reverse().reverse() }, { z: 7.4, at: Array.from({ length: 13 }, (_, i): [number, number] => { const a = -Math.PI / 2 + (i / 12) * Math.PI; return i === 0 ? [21, 0] : i === 12 ? [-21, 0] : [Math.sin(-a) * 21, 1 + Math.cos(a) * 14]; }) }], 0, 0, 0, HULL, { crease: 0.5 });
        void arch;
        for (const z of [-7, -2.4, 2.4, 7.6]) k.pipe(Array.from({ length: 13 }, (_, i): V3 => { const a = -Math.PI / 2 + (i / 12) * Math.PI; return [Math.sin(a) * 21.3, 1 + Math.cos(a) * 14.3, z]; }), 0.5, z === -2.4 || z === 2.4 ? WHITE : DARK, { lod: 0, bend: 2, team: z === -2.4 || z === 2.4, seg: 6 });
        k.box(26, 9, 0.5, 0, 4.6, 7.7, IRON, { skin: GRILLE }).box(28, 0.8, 0.9, 0, 9.4, 7.7, WHITE, shine(0.9)).box(9, 1.8, 0.4, 0, 11.6, 7.6, "#9fd4e6", { skin: GLASS, lod: 1, glow: 0.8 }); for (let i = -3; i <= 3; i++) k.box(0.4, 9, 0.8, i * 4, 4.6, 7.8, DARK, S);
        k.both((b) => { b.box(3, 11, 3, 14.6, 5, 7.6, DARK, { bevel: 0.2 }).box(3.4, 1.2, 3.4, 14.6, 11, 7.6, WHITE, TEAM); vent(b, 4, 4, 8, 12.9, -3, { rz: -0.48 }); }); fan(k, 2.4, 0, 14.9, -4.8);
      });
      // the tower that watches the sky
      k.at(29, 2.4, -22, () => {
        k.lathe([[0, 0], [5, 0], [4, 2.6], [3.2, 4], [2.9, 15], [4.6, 17.4], [0, 17.4]], 0, 0, 0, HULL, { seg: 10 }).lathe([[4.5, 17.2], [5.8, 17.2], [6.6, 20.6], [6.2, 20.8], [0, 20.8]], 0, 0, 0, "#9fd4e6", { skin: GLASS, seg: 10, glow: 0.7 }).lathe([[0, 20.6], [6.9, 20.6], [6.9, 21.4], [5.4, 22.2], [0, 22.4]], 0, 0, 0, WHITE, { ...TEAM, seg: 10 });
        k.around(10, () => k.box(0.24, 3.8, 0.3, 0, 19, 5.95, DARK, { ...S, rx: 0.23 })); ladder(k, 0, 1, 16.4, 3.5); k.lathe([[0, 22.2], [0.8, 22.2], [0.8, 23.4], [0, 23.4]], 0, 0, 0, IRON, SP).box(5, 0.9, 0.5, 0, 24, 0, PALE, { ...MP, move: { kind: SPIN, a: 1.4 } }); aerial(k, 2, 22, 2, 7); k.lathe([[2.95, 12.4], [3.3, 12.5], [3.4, 14], [3, 14.1]], 0, 0, 0, WHITE, TEAM);
      });
      k.both((b, s) => {
        // stores and tanks along the edges
        b.box(8.4, 5, 24, 33, 5, 9, DARK, { bevel: 0.35, taper: [0.8, 0.96] }).box(5.4, 0.4, 20, 33, 7.7, 9, WHITE, { ...TEAM, bevel: 0.1 }); for (let i = 0; i < 5; i++) b.box(0.9, 4.6, 1.6, 36.6, 5, 0 + i * 4.6, HULL, { ...M, rz: 0.17 });
        for (const z of [30, 34.6]) b.lathe([[0, -4], [1.2, -4], [1.9, -3.4], [1.9, 3.4], [1.2, 4], [0, 4]], 28, 5, z, s > 0 ? PALE : RUST, { rz: Math.PI / 2, skin: PLAIN }).box(1, 2.4, 3.4, 25.8, 3.6, z, DARK, M).box(1, 2.4, 3.4, 30.2, 3.6, z, DARK, M); b.pipe([[24.4, 5, 30], [23, 5, 30], [22.6, 4.6, 27]], 0.36, BRASS, { lod: 1 });
        post(b, 24, 2.6, 24, 9, -2.3); post(b, 24, 2.6, -13, 9, -0.9);
        // bombs on a trolley
        if (s < 0) { b.box(3.4, 0.4, 7, 30, 3.6, -14, DARK, M); for (const x of [-1, 0, 1]) b.lathe([[0, 0], [0.5, 0.3], [0.56, 2.6], [0.24, 3.8], [0, 3.9]], 30 + x * 1.15, 4.4, -16, x ? OLIVE : "#b8442e", { ...SP, ...FORE }); crate(b, 2.6, 2, 2.6, 33, 2.6, -20, OLIVE, 0.2); crate(b, 2.6, 2, 2.6, 30, 2.6, -21, OCHRE, -0.1); }
      });
    },
  },

  /** The old one with more on it. The deck stays as it was, and open to the sky. */
  air_factory_2: {
    body: (k) => { buildings.air_factory!.body(k); k.seed = 0; buildings.air_factory_2!.extra!(k); },
    extra: (k) => {
      // a taller hangar over the back of the old one, with the two bars of level 2 over the door
      k.at(0, 2.4, -34, () => {
        const vault = (w: number, h: number, l: number, z: number, color: string, o: Opt) => { const at = Array.from({ length: 13 }, (_, i): [number, number] => { const a = Math.PI / 2 - (i / 12) * Math.PI; return i === 0 ? [w, 0] : i === 12 ? [-w, 0] : [Math.sin(a) * w, 1 + Math.cos(a) * h]; }); k.loft([{ z: z - l / 2, at }, { z: z + l / 2, at }], 0, 0, 0, color, { ...o, crease: 0.5 }); };
        vault(23, 22, 9, 0, HULL, {});
        for (const z of [-4.2, 0, 4.7]) k.pipe(Array.from({ length: 13 }, (_, i): V3 => { const a = -Math.PI / 2 + (i / 12) * Math.PI; return [Math.sin(a) * 23.2, 1 + Math.cos(a) * 22.2, z]; }), 0.6, z ? DARK : WHITE, { lod: 0, bend: 2, team: !z, seg: 6 });
        k.box(20, 2.2, 0.5, 0, 17.1, 4.7, "#9fd4e6", { skin: GLASS, lod: 1, glow: 0.9 }).box(24, 0.7, 1.2, 0, 15.6, 4.9, DARK, M); for (let i = 0; i < 6; i++) k.box(0.35, 2.4, 0.6, -10 + i * 4, 17.1, 4.8, DARK, S);
        k.box(17, 1.3, 9.8, 0, 22.9, 0, DARK, { bevel: 0.2 }).box(14.6, 0.5, 6.6, 0, 23.7, 0, WHITE, { ...TEAM, bevel: 0.12 });
        k.both((b) => { b.box(5, 2.2, 0.5, 3.9, 20.1, 5, WHITE, shine(1.7)).box(5, 0.4, 2.2, 3.9, 24.1, 0, WHITE, shine(1.5)); vent(b, 4, 5, 13, 19.5, 0, { rz: -0.75 }); b.box(3.4, 14, 3.4, 22, 7, 4.2, DARK, { bevel: 0.25, taper: 0.85 }).box(3.6, 1.2, 3.6, 22, 14.4, 4.2, WHITE, TEAM); });
      });
      // a dish that looks for whatever it is to shoot at
      k.at(-29.6, 2.4, -26, () => {
        k.box(8, 5, 8, 0, 2.5, 0, HULL, { bevel: 0.3 }).box(8.6, 0.7, 8.6, 0, 5.2, 0, DARK, M).box(0.4, 2, 5, -4, 2.8, 0, WHITE, TEAM).lathe([[0, 5.4], [2.4, 5.4], [1.9, 7], [1.5, 15], [2.3, 16], [2.3, 17.2], [0, 17.2]], 0, 0, 0, HULL).lathe([[1.62, 12.4], [2, 12.5], [2, 13.8], [1.6, 13.9]], 0, 0, 0, WHITE, TEAM); ladder(k, 0, 5.6, 16, 2);
        k.at(0, 19.6, 0.6, () => { k.lathe([[0, 0], [2.4, 0.5], [4.6, 2], [5.4, 3.4], [5.1, 3.5], [4.3, 2.4], [2.2, 1], [0, 0.6]], 0, 0, 0, PALE, { lod: 0 }).rod([0, 0.4, 0], [0, 4.6, 0], 0.2, IRON, { lod: 1 }).ball(0.6, 0, 4.8, 0, AMBER, { ...SP, glow: 1.6 }); k.around(3, () => k.rod([0, 3, 4.6], [0, 4.6, 0.2], 0.1, STEEL, { lod: 1 })); }, { rx: 0.75 }); k.box(2.4, 3.4, 2.4, 0, 18.4, -0.4, DARK, M);
      });
      k.both((b, s) => {
        // a power house on the stores of each side, with fans, and the crane arm that lifts engines and wings over the deck
        b.box(9.4, 6, 17, 33.2, 10.6, 10.6, HULL, { taper: [0.88, 0.95], bevel: 0.35 }).box(8.6, 0.7, 16.2, 33.2, 13.8, 10.6, DARK, { bevel: 0.15 }).box(0.6, 2.6, 13, 37.5, 10.8, 10.6, WHITE, { ...TEAM, rz: 0.1, bevel: 0.12 }).box(0.4, 0.9, 13, 28.9, 11.6, 10.6, WHITE, { ...shine(1.3), rz: -0.1 }); fan(b, 2.9, 33.2, 14.1, 14.6, 5); fan(b, 2.9, 33.2, 14.1, 6.8, -5);
        b.box(5.6, 13, 5.6, 32.4, 8.8, -8, DARK, { bevel: 0.3, taper: 0.86 }).lathe([[0, 0], [2.6, 0], [2.6, 1.4], [2, 2], [0, 2]], 32.4, 15.2, -8, IRON, { skin: PLAIN }).box(3.4, 3, 4, 32.4, 18.4, -8, OCHRE, { bevel: 0.25 }).slab([[31, 19, -8], [24.6, 24, -8], [23.8, 22.8, -8], [30.6, 17.4, -8]], [0, 0, 1.8], OCHRE, { bevel: 0.1 }).box(2.2, 1.8, 2.4, 24, 23, -8, DARK, M).rod([23.6, 22.4, -8], [23.6, 18.4, -8], 0.16, IRON, { lod: 1 }).box(1.6, 1, 1.6, 23.6, 18, -8, STEEL, S).box(2.6, 2.6, 2.4, 35.2, 18.4, -8, CONC, { ...M, skin: CONCRETE });
        b.pipe([[33, 14, 1.4], [33, 15.6, -1], [33, 12, -4.6]], 0.55, RUST, { lod: 1, bend: 1.4 });
        // lamps that lead out over the ramp
        b.box(3.4, 7, 3.4, 17.6, 5.4, 34.6, HULL, { bevel: 0.25, taper: 0.8 }).box(3.4, 0.6, 3.4, 17.6, 9.2, 34.6, DARK, M).ball(0.8, 17.6, 10.2, 34.6, s > 0 ? "#7dffb0" : "#ff5a3c", { ...MP, glow: 1.8 }).box(0.4, 3.4, 2, 19.2, 5.6, 34.6, WHITE, TEAM);
      });
      // a ramp at the front, that a loaded bomber leaves by
      k.prism([[27.4, 2.4], [33, 2.4], [33, 5], [28, 4.2]], 30, 0, 0, 0, DARK, { bevel: 0.1 }).prism([[33, 2.4], [38.6, 2.4], [38.6, 7], [33, 5]], 30, 0, 0, 0, DARK, { bevel: 0.1 }).box(24, 0.2, 5.6, 0, 6.05, 35.8, IRON, { skin: MESH, bevel: 0, rx: -0.34 }).box(26, 1.6, 0.4, 0, 4.9, 38.75, WHITE, TEAM); danger(k, 27, 0.3, 0.9, 0, 7.05, 38, { rx: -0.34, bevel: 0 });
      k.both((b) => { for (let i = 0; i < 3; i++) b.box(0.8, 0.16, 1.7, 3 + i * 3.2, 6.25, 35.8, WHITE, { ...shine(1.4), rx: -0.34, bevel: 0 }); b.box(0.6, 0.5, 5.6, 13, 6.25, 35.8, LAMP, { ...MP, glow: 0.8, rx: -0.34 }); });
    },
  },

  forge: {
    body: (k) => {
      base(k, 110, 3, 13.75);
      // the pit, with metal glowing in it
      k.lathe([[20, 2.6], [30, 2.6], [29.4, 4.4], [27.4, 6.2], [25, 6.4], [23.6, 5.2]], 0, 0, 0, DARK, { bevel: 0.35 }).lathe([[0, 5.2], [24, 5.2]], 0, 0, 0, "#ff8a36", { glow: 1.25, skin: HOT }).lathe([[29.45, 4.2], [30.2, 4.2], [30.2, 5], [29.2, 5]], 0, 0, 0, WHITE, TEAM);
      k.around(16, (_, i) => { k.box(5, 1.2, 4.4, 0, 6.6, 26, i % 2 ? HULL : DARK, { ...M, rx: 0.12, bevel: 0.18 }); if (i % 4 === 0) danger(k, 5, 0.4, 1, 0, 3.3, 31.4); });
      k.around(4, (_, i) => k.at(0, 0, 57, () => {
        // a tower in each corner, leaning in over the pit
        k.prism([[-9, 2.6], [8, 2.6], [6.6, 16], [1.4, 38], [-5.4, 48], [-10.6, 47], [-10.4, 36], [-9.8, 18]], 11, 0, 0, 0, HULL, { bevel: 0.6, lean: [-0.045, 0] }).prism([[-2, 9], [8.2, 8], [6.8, 18], [3.6, 30], [-1, 30]], 11.6, 0, 0, 0, DARK, { bevel: 0.4, lean: [-0.045, 0] });
        k.box(8.6, 13, 0.9, 0, 17.6, 7.5, WHITE, { ...TEAM, rx: -0.16, bevel: 0.25 }).box(6, 6, 0.8, 0, 32, 3.4, WHITE, { ...TEAM, rx: -0.26, bevel: 0.2 }).box(3.4, 3.4, 0.7, 0, 25, 5.7, WHITE, { ...shine(1.3), rx: -0.2 });
        k.both((b) => { b.prism([[-5, 2.6], [5, 2.6], [3, 14], [-3, 16]], 3, 7.4, 0, 0, DARK, { bevel: 0.3 }).pipe([[6.4, 8, 5], [6, 24, 3], [4.6, 38, -2], [3, 45, -7]], 0.8, RUST, { lod: 1, bend: 3 }).box(0.5, 9, 5, 5.2, 24, -1.4, IRON, { ...M, skin: GRILLE, rx: -0.2 }); for (let j = 0; j < 5; j++) b.box(0.7, 0.8, 4, 5.0 - j * 0.22, 32 + j * 2.4, -4 - j * 0.6, BRASS, S); });
        // its head: a lamp, and a welder that hangs from it
        k.box(8, 5, 8, 0, 46, -9, DARK, { bevel: 0.4 }).box(5.4, 3, 0.6, 0, 46, -13.2, WHITE, shine(1.6)).box(3, 9, 3, 0, 40, -11, OCHRE, { bevel: 0.25, move: { kind: PUMP, a: 5, b: 0.5, c: i * 1.7 } }).lathe([[0, 0], [0.5, 0], [1.2, 1.2], [1.8, 4.6], [0, 4.6]], 0, 31, -11, IRON, { skin: PLAIN, move: { kind: PUMP, a: 5, b: 0.5, c: i * 1.7 } }).ball(0.8, 0, 31, -11, "#ffd08a", { ...MP, glow: 1.8, move: { kind: PUMP, a: 5, b: 0.5, c: i * 1.7 } });
        k.cyl(0.5, 0.7, 9, 2.4, 52, -6, IRON, MP).ball(0.6, 2.4, 56.8, -6, "#ff5a3c", { ...SP, glow: 1.8 }); ladder(k, 0, 3, 14, 8.9, 0); k.cable([3, 44, -10], [9, 8, -24], 7, 0.5, IRON, { lod: 1 }).cable([-3, 44, -10], [-9, 8, -24], 7, 0.5, IRON, { lod: 1 });
      }), Math.PI / 4);
      // the ring that joins them, with a crane on each side
      k.around(4, (_, i) => {
        const sway = { kind: SWAY, a: i % 2 ? 0 : 11, b: i % 2 ? 11 : 0, c: 0.28, d: i * 1.4 };
        k.box(66, 4, 4.4, 0, 41, 42, i % 2 ? HULL : PALE, { bevel: 0.4 }).box(66, 0.5, 5.4, 0, 43.3, 42, IRON, { ...M, skin: MESH }).box(50, 1.4, 0.5, 0, 41, 44.4, WHITE, { ...TEAM, bevel: 0.12 }); for (let j = 0; j < 9; j++) k.box(1.2, 4.6, 5, -28 + j * 7, 41, 42, DARK, S);
        if (k.q === 2) railing(k, [[-30, 43.5, 44.4], [30, 43.5, 44.4]], 1.8);
        k.box(8, 4, 7, 0, 38, 41, OCHRE, { move: sway, bevel: 0.3 }).rod([1.6, 36, 41], [1.6, 25, 38], 0.28, IRON, { move: sway, lod: 1 }).rod([-1.6, 36, 41], [-1.6, 25, 38], 0.28, IRON, { move: sway, lod: 1 }).box(5, 2.4, 3, 0, 24.4, 38, DARK, { ...M, move: sway }).ball(0.8, 0, 22.8, 38, "#ffd08a", { ...SP, glow: 1.6, move: sway });
        // halls between the towers
        k.box(30, 9, 11, 0, 7.4, 46, HULL, { bevel: 0.4 }).prism([[-6, 0], [6, 0], [4, 3.6], [-4, 3.6]], 28, 0, 11.8, 46, DARK, { bevel: 0.3 }).box(24, 1.6, 0.4, 0, 8.6, 51.6, "#9fd4e6", { skin: GLASS, lod: 1, glow: 0.8 }).box(26, 1.1, 0.5, 0, 6, 51.6, WHITE, { ...TEAM, bevel: 0.1 }).box(12, 5.6, 0.4, 0, 5.6, 40.4, IRON, { ...M, skin: GRILLE }); k.both((b) => { fan(b, 2.4, 8, 15.3, 46, 5); b.lathe([[0, 0], [1.6, 0], [1.2, 7], [1.5, 7.3], [1.5, 8], [1.1, 8], [0.9, 6], [0, 6]], 13, 11.6, 44, RUST, { skin: PLAIN, lod: 1 }); crate(b, 3, 2.4, 3, 21, 3, 49.6, OLIVE, 0.2); drum(b, 24.4, 3, 50, 1, 2.6, OCHRE); post(b, 18.6, 3, 37.4, 11, Math.PI * 0.9); });
        k.pipe([[10, 6, 40], [10, 4.4, 35], [8, 4.4, 30]], 1.2, RUST, { lod: 1 }).pipe([[-10, 6, 40], [-10, 4.4, 35], [-8, 4.4, 30]], 1.2, STEEL, { lod: 1 });
      });
    },
  },

  laser_tower: {
    ty: 17.6,
    body: (k) => {
      base(k, 26, 1.5, 8.7);
      k.plate(eight(9, 0.48), 2.6, 0, 1.4, 0, DARK, { taper: 0.86, bevel: 0.25 }).plate(eight(6.6, 0.48), 10.6, 0, 3.8, 0, HULL, { taper: 0.62, bevel: 0.35 }).lathe([[0, 14], [4.4, 14], [5.4, 15], [5.4, 16.6], [4.4, 17.3], [0, 17.4]], 0, 0, 0, HULL).lathe([[5.42, 15.2], [5.75, 15.3], [5.75, 16.3], [5.42, 16.4]], 0, 0, 0, WHITE, TEAM);
      k.around(4, (_, i) => {
        // ribs up the sides, and plates in its colour between them
        k.prism([[4.4, 3.6], [8.2, 3.6], [7.2, 10], [5.3, 15], [3.8, 15]], 1.5, 0, 0, 0, DARK, { bevel: 0.18 }).box(3.6, 4, 0.5, 0, 6.4, 7.1, WHITE, { ...TEAM, rx: -0.24, bevel: 0.12 }).box(1.6, 1, 0.3, 0, 10.4, 6.1, WHITE, { ...shine(1.2, 1), rx: -0.2 });
        k.box(3.2, 1.4, 2, 0, 2.2, 10.2, CONC, { ...M, skin: CONCRETE }); if (i % 2) k.pipe([[1.4, 2, 10], [1.6, 5, 7.6], [1.6, 12, 5]], 0.26, IRON);
      });
      ladder(k, 3.6, 2, 14, 5.2, 0.6, 0.9); crate(k, 2, 1.5, 2, -8.4, 1.5, 6.6, OLIVE, 0.4); k.box(3.2, 2.6, 3.2, 8.2, 2.8, -6.6, HULL, { bevel: 0.14 }).box(1.8, 0.4, 0.2, 8.2, 3.4, -4.95, WHITE, shine(1.3, 2)).cable([7.4, 4, -5.4], [2.6, 13.6, -2], 1.8, 0.26);
    },
    turret: (k) => {
      k.lathe([[0, -0.3], [3.8, -0.3], [3.8, 0.3], [3.3, 0.6], [0, 0.6]], 0, 0, 0, IRON, { skin: PLAIN });
      k.prism([[-5, 0.6], [2.6, 0.6], [4, 1.6], [3, 3.8], [-3, 4.6], [-5.4, 3.4]], 5.4, 0, 0, 0, HULL, { lean: [-0.12, 0], bevel: 0.25 }).box(2.6, 0.3, 4.6, 0, 4.36, -0.8, WHITE, { ...TEAM, rx: 0.13, bevel: 0.08 });
      k.both((b, s) => {
        b.prism([[-3.4, 1], [2.8, 0.9], [4.4, 1.9], [3, 3.5], [-3.2, 3.7]], 0.9, 3.1, 0, 0, DARK, { ry: -0.06, bevel: 0.14 }).box(0.24, 1.5, 3, 3.66, 2.3, -0.6, WHITE, { ...TEAM, bevel: 0.06 });
        b.lathe([[0, 0], [1.05, 0], [1.05, 1.6], [0.72, 1.9], [0.62, 5.6], [0.95, 5.8], [0.95, 7], [0.66, 7.1], [0.5, 6.6], [0, 6.6]], 1.75, 2.3, 3.2, IRON, { ...FORE, ...kick(1, s), skin: PLAIN }).tube(0.52, 0.3, 1.75, 2.3, 10, WHITE, { ...shine(2.2), ...kick(1, s) }); for (const z of [5.4, 6.4, 7.4, 8.4]) b.ring(0.98, 0.24, 1.75, 2.3, z, BRASS, { ...FORE, lod: z > 7 ? 2 : 1, ...kick(1, s) });
        b.pipe([[2.6, 3.7, -2.6], [2.5, 4, 1], [1.9, 3.2, 4]], 0.2, IRON).box(0.24, 1.6, 2.6, 2.72, 2.4, -4.2, IRON, { ...S, skin: GRILLE }).muzzle(1.75, 2.3, 10.25);
      });
      k.box(1.6, 1.1, 2, 0, 5, 1.2, DARK, M).box(1, 0.5, 0.14, 0, 5, 2.26, "#ff6a4a", { ...SP, glow: 1.5 }); vent(k, 2.6, 1.6, 0, 4.7, -3.7, { rx: 0.3 }); aerial(k, 1.8, 4.2, -3.6, 5);
    },
  },

  aa_tower: {
    ty: 10.6,
    body: (k) => {
      base(k, 26, 1.5, 8.7);
      k.plate(eight(9.2, 0.5), 2.2, 0, 1.4, 0, DARK, { taper: 0.9, bevel: 0.25 }).plate(eight(7.8, 0.5), 5.6, 0, 3.4, 0, HULL, { taper: 0.78, bevel: 0.35 }).lathe([[0, 8.8], [5.8, 8.8], [6.2, 9.4], [6.2, 10], [5.2, 10.4], [0, 10.4]], 0, 0, 0, DARK);
      k.around(4, () => { k.box(5.4, 3, 0.6, 0, 5.8, 7.4, WHITE, { ...TEAM, rx: -0.3, bevel: 0.14 }).box(1.6, 0.5, 0.3, 0, 8.2, 6.7, WHITE, { ...shine(1.2, 1), rx: -0.3 }); }); k.around(4, () => k.prism([[5, 3.2], [9, 3.2], [7.4, 8.4], [5, 9]], 1.3, 0, 0, 0, DARK, { bevel: 0.16 }), Math.PI / 4);
      k.both((b, s) => { b.box(3.4, 3, 4.6, 9.4, 3, 6.4 * s, HULL, { bevel: 0.16 }).box(2.8, 0.3, 4, 9.4, 4.6, 6.4 * s, DARK, S); for (let i = 0; i < 3; i++) b.lathe([[0, 0], [0.4, 0], [0.4, 3], [0.2, 3.6], [0, 3.7]], 8 + i, 1.6 + 0.4, -6 * s, PALE, { ...SP }); b.box(3.6, 0.5, 1.4, 9, 1.8, -6 * s, IRON, S); });
      ladder(k, -2.6, 1.6, 9.4, 7.4, -0.3, 0.9);
    },
    turret: (k) => {
      k.lathe([[0, -0.3], [4, -0.3], [4, 0.3], [3.4, 0.6], [0, 0.6]], 0, 0, 0, IRON, { skin: PLAIN }).box(4.2, 4.2, 4.6, 0, 2.6, -0.4, HULL, { taper: 0.85, bevel: 0.25 }).axle(1.1, 9.4, 0, 4.4, 0, IRON, { skin: PLAIN });
      k.both((b) => b.at(5, 4.4, 0, (c) => {
        c.box(4.6, 5, 8.6, 0, 0, 1, HULL, { bevel: 0.25 }).box(4.9, 5.3, 0.6, 0, 0, 5.1, DARK, { skin: PLAIN }).box(0.24, 3, 6, 2.36, 0, 0.8, WHITE, { ...TEAM, bevel: 0.08 }).box(3.4, 0.24, 5.6, 0, 2.56, 0.6, WHITE, { ...TEAM, bevel: 0.08 }).box(4.8, 0.4, 0.7, 0, 2.5, 4, DARK, S);
        for (const x of [-1.08, 1.08]) for (const y of [-1.2, 1.2]) c.lathe([[0.95, 0], [0.95, 0.3], [0.8, 0.3], [0.8, -0.7], [0, -0.7]], x, y, 5.4, IRON, { ...SP, ...FORE }).lathe([[0.66, -0.5], [0.55, 0.05], [0, 0.72]], x, y, 4.95, WHITE, { ...FORE, ...shine(0.5, 1), soft: true });
        c.box(3.4, 3.4, 0.4, 0, 0, -3.5, IRON, { ...M, skin: GRILLE }).cable([-2, -1.4, -2.6], [-3.4, -2.4, -1], 0.4, 0.24).cable([-2, 0.6, -2.8], [-3.4, -1.4, -1.6], 0.5, 0.2);
      }, { rx: -0.7 }));
      k.box(2.4, 1.2, 1.4, 0, 2.8, 2.6, DARK, M).box(1.6, 0.5, 0.16, 0, 2.9, 3.34, "#ff6a4a", { ...SP, glow: 1.4 }).lathe([[0, 4.4], [0.7, 4.4], [0.5, 6.6], [0, 6.6]], 0, 0, -1, DARK, MP).box(5, 1.9, 0.4, 0, 7.6, -1, PALE, { ...MP, move: { kind: SPIN, at: [0, 0, -1], a: 1.5 } }).box(4.4, 0.2, 0.5, 0, 7.6, -0.94, WHITE, { ...shine(1, 2), move: { kind: SPIN, at: [0, 0, -1], a: 1.5 } });
      const up = Math.sin(0.7), out = Math.cos(0.7); k.muzzle(5, 4.4 + up * 5.7, out * 5.7).muzzle(-5, 4.4 + up * 5.7, out * 5.7);
    },
  },

  bastion: {
    ty: 13.6,
    body: (k) => {
      base(k, 46, 2.4, 11.5);
      k.lathe([[0, 2.2], [19.4, 2.2], [18.6, 4.6], [14.6, 10.6], [13.4, 12.6], [0, 12.6]], 0, 0, 0, CONC, { skin: CONCRETE, seg: 24 }).lathe([[13.2, 11.6], [14.2, 11.4], [14.4, 13], [12.6, 13.4], [0, 13.4]], 0, 0, 0, HULL, { seg: 24 }).lathe([[14.42, 11.7], [14.85, 11.8], [14.85, 12.7], [14.42, 12.8]], 0, 0, 0, WHITE, { ...TEAM, seg: 24 });
      k.around(8, (_, i) => {
        // plates leaning against the mound, and four towers with stores in them
        k.box(9, 7.4, 1.2, 0, 7, 17.4, i % 2 ? HULL : DARK, { rx: -0.62, bevel: 0.3 }).box(5.4, 3.4, 0.4, 0, 7.4, 17.9, WHITE, { ...TEAM, rx: -0.62, bevel: 0.14, lod: i % 2 ? 0 : 2 }); bolts(k, [[-3.8, 9.6, 16.6], [3.8, 9.6, 16.6], [-3.8, 4.7, 20], [3.8, 4.7, 20]], 0.26, { rx: Math.PI / 2 - 0.62 });
        if (i % 2) k.box(7, 7, 6.4, 0, 5.8, 23.4, HULL, { taper: 0.8, bevel: 0.35 }).box(5.4, 0.6, 5, 0, 9.5, 23.4, DARK, M).lathe([[0, 9.6], [0.6, 9.6], [0.6, 10.2], [0.4, 10.8], [0, 10.9]], 0, 0, 23.4, AMBER, { ...SP, glow: 1.5 }).pipe([[1.6, 8, 20.8], [1.6, 9.4, 18.6], [1.6, 11.6, 15]], 0.5, STEEL, { lod: 1 }).box(3.4, 2.2, 0.3, 0, 5.8, 26.3, IRON, { ...M, skin: GRILLE, rx: -0.09 });
        else { k.box(3, 1.4, 1.6, 2.2, 3, 21.4, "#8a7b58", { ...S, bevel: 0.4, ry: 0.1 }).box(3, 1.4, 1.6, -1, 3, 21.6, "#80714f", { ...S, bevel: 0.4, ry: -0.08 }).box(3, 1.3, 1.6, 0.6, 4.2, 21.5, "#8a7b58", { ...S, bevel: 0.4 }); }
      });
      ladder(k, 0, 3, 12, -16.4, Math.PI, 1.4);
    },
    turret: (k) => {
      k.lathe([[0, -0.3], [9.4, -0.3], [9.4, 0.6], [8.4, 1.1], [0, 1.1]], 0, 0, -1, IRON, { skin: PLAIN });
      k.prism([[-11.4, 1], [6, 1], [9.4, 3], [7.4, 6.4], [2.6, 8.2], [-8.4, 8.6], [-12, 6]], 13, 0, 0, 0, HULL, { lean: [-0.3, 0], bevel: 0.5 }).box(6.4, 0.5, 8, 0, 8.6, -3.2, WHITE, { ...TEAM, bevel: 0.14, rx: -0.03 });
      k.both((b, s) => {
        b.prism([[-6.4, 1.2], [5.6, 1.2], [10, 2.8], [8.6, 4.6], [4.6, 6.8], [-6, 7]], 2.4, 6.9, 0, 0, HULL, { ry: -0.1, lean: [-0.24, 0], bevel: 0.3 }).box(0.36, 2.8, 5.4, 8.0, 4, -0.8, WHITE, { ...TEAM, ry: -0.1, rz: 0.24, bevel: 0.12 });
        b.lathe([[0, 0], [2.3, 0], [2.3, 2.4], [1.7, 2.8], [1.55, 9], [2, 9.3], [2, 11.6], [1.45, 11.9], [1.35, 15], [2.05, 15.2], [2.05, 16], [1.5, 16.1], [1.5, 16.7], [2.05, 16.8], [2.05, 18.4], [1.2, 18.5], [1.05, 17.6], [0, 17.6]], 3.5, 4, 7.4, IRON, { ...FORE, ...kick(3, s), skin: PLAIN }); for (const z of [11.6, 14, 15.4]) b.ring(1.72, 0.18, 3.5, 4, z, STEEL, { ...FORE, lod: 2, ...kick(3, s) });
        b.tube(0.42, 8, 3.5, 6.4, 10, STEEL, { ...SP, ...FORE, rx: 0 }).muzzle(3.5, 4, 25.85); crate(b, 2.6, 2, 5, 7.6, 1, -8.6, OLIVE, 0); hatch(b, 1.5, 3, 8.5, -7.4); b.pipe([[5, 7.4, -9], [6.6, 5, -11.4], [6.6, 2.4, -10.6]], 0.34, IRON);
        for (let i = 0; i < 4; i++) b.lathe([[0, 0], [0.42, 0], [0.42, 1.5], [0.3, 1.5], [0.3, 1], [0, 1]], 6.6, 7 - i * 0.05, 3.4 - i * 1.15, IRON, { ...SP, rx: 0.7, ry: 0.9 });
      });
      k.prism([[6, 1.6], [9.6, 2.4], [10, 4], [9.4, 5.8], [6, 6.6]], 10, 0, 0, 0, DARK, { bevel: 0.35 }).box(3, 1.4, 2.6, 0, 9.4, 2, DARK, M).box(2, 0.7, 0.2, 0, 9.4, 3.36, "#9fe0ff", { ...SP, glow: 1.2 }).box(10, 4, 1.2, 0, 4.4, -12.2, IRON, { ...M, skin: GRILLE }); vent(k, 5, 3, 0, 8.95, -9.4, { rx: 0.4 }); aerial(k, 5, 8, -8.6, 9); aerial(k, -5, 8, -9, 6);
    },
  },
};
void RUBBER;
