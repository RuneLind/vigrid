import { BELT, GLASS, GRILLE, HAZARD, LINK, PLAIN, ROLL, SHIFT, TREAD, type Kit, type Opt, type V3 } from "./kit.ts";

/** Paints. */
export const HULL = "#8f989e", PALE = "#b3babd", DARK = "#454c52", IRON = "#24292d", STEEL = "#a7aeb2", BRASS = "#a3803f", RUST = "#5c4334", RUBBER = "#1b1d1f", WHITE = "#ffffff", OCHRE = "#b98c34", GLOWING = "#7dffb0", CONC = "#7c7b76", OLIVE = "#5d6150", LAMP = "#ffe2ae", AMBER = "#ffa63c";
export const TEAM: Opt = { team: true };
/** Shines in the colour of its side. */
export const shine = (glow: number, lod: 0 | 1 | 2 = 0): Opt => ({ team: true, glow, skin: PLAIN, lod });
/** A small part, and a plain one. */
export const S: Opt = { lod: 2 }, SP: Opt = { lod: 2, skin: PLAIN }, M: Opt = { lod: 1 }, MP: Opt = { lod: 1, skin: PLAIN };

type Circle = [z: number, y: number, r: number];
/** The way of a belt around wheels, which come clockwise as seen with the front to the right: back top, front top, front bottom, back bottom. */
function course(round: Circle[]): { long: number; at: (s: number) => { z: number; y: number; nz: number; ny: number; hub?: Circle } } {
  const n = round.length, touch = round.map((a, i): [number, number] => {
    const b = round[(i + 1) % n]!, dz = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dz, dy), k = (a[2] - b[2]) / l, q = Math.sqrt(1 - k * k);
    return [(dz / l) * k - (dy / l) * q, (dy / l) * k + (dz / l) * q];
  });
  const runs: { l: number; at: (s: number) => { z: number; y: number; nz: number; ny: number; hub?: Circle } }[] = [];
  round.forEach((a, i) => {
    const b = round[(i + 1) % n]!, [nz, ny] = touch[i]!, z0 = a[0] + nz * a[2], y0 = a[1] + ny * a[2], z1 = b[0] + nz * b[2], y1 = b[1] + ny * b[2], l = Math.hypot(z1 - z0, y1 - y0);
    runs.push({ l, at: (s) => ({ z: z0 + ((z1 - z0) * s) / l, y: y0 + ((y1 - y0) * s) / l, nz, ny }) });
    const from = Math.atan2(nz, ny), [mz, my] = touch[(i + 1) % n]!; let turn = Math.atan2(mz, my) - from; if (turn < 0) turn += Math.PI * 2;
    runs.push({ l: turn * b[2], at: (s) => { const t = from + s / b[2]; return { z: b[0] + Math.sin(t) * b[2], y: b[1] + Math.cos(t) * b[2], nz: Math.sin(t), ny: Math.cos(t), hub: b }; } });
  });
  const long = runs.reduce((s, r) => s + r.l, 0);
  return { long, at: (s) => { for (const r of runs) { if (s < r.l) return r.at(s); s -= r.l; } return runs[0]!.at(0); } };
}
/** A belt of links, `w` wide. It rolls as the unit drives. */
export function belt(k: Kit, x: number, w: number, round: Circle[], thick = 0.34): void {
  const c = course(round.map(([z, y, r]) => [z, y, r + thick / 2]));
  if (k.q < 3) {
    const n = [10, 22, 34][k.q]!, side = Array.from({ length: n }, (_, i): [number, number] => { const p = c.at((i / n) * c.long); return [p.z + (p.nz * thick) / 2, p.y + (p.ny * thick) / 2]; });
    k.prism(side, w, x, 0, 0, RUBBER, { skin: BELT });
    return;
  }
  const n = Math.round(c.long / LINK), step = c.long / n;
  for (let i = 0; i < n; i++) {
    const p = c.at(((i + 0.5) / n) * c.long), move = p.hub ? { kind: ROLL, at: [0, -p.hub[2], 0] as V3, a: step / p.hub[2] } : { kind: SHIFT, a: p.ny * step, b: -p.nz * step }, o: Opt = { skin: TREAD, move };
    k.at(x, p.y, p.z, () => {
      k.box(w, thick * 0.62, step * 0.8, 0, 0, 0, "#2b2e30", { ...o, bevel: 0 });
      k.box(w * 0.96, thick * 0.5, step * 0.24, 0, thick * 0.45, 0, "#45494b", { ...o, bevel: 0 });
      k.box(w * 0.28, thick * 0.4, step * 0.34, w * 0.31, -thick * 0.1, step * 0.45, "#5a5f61", { ...o, bevel: 0 }).box(w * 0.28, thick * 0.4, step * 0.34, -w * 0.31, -thick * 0.1, step * 0.45, "#5a5f61", { ...o, bevel: 0 });
      k.box(w * 0.14, thick * 1.1, step * 0.3, 0, -thick * 0.7, 0, "#33373a", { ...o, bevel: 0 });
    }, { rx: Math.atan2(p.nz, p.ny) });
  }
}
/** How far a wheel turns while a belt moves on by one link. It has as many bolts as that takes, so nobody sees it start over. */
const turnOf = (r: number) => { const n = Math.max(3, Math.round((2 * Math.PI * r) / LINK)); return { n, a: (2 * Math.PI) / n }; };
/** A road wheel with a rubber rim, seen from its outer side (+x). */
export function wheel(k: Kit, x: number, y: number, z: number, r: number, w: number, color = DARK): void {
  const { n, a } = turnOf(r), move = { kind: ROLL, at: [x, y, z] as V3, a }, o: Opt = { skin: PLAIN, move, rz: -Math.PI / 2 };
  if (k.q < 2) { k.cyl(r, r, w, x, y, z, color, { ...o, move: undefined }); return; }
  if (k.q < 3) { k.lathe([[0, -w / 2], [r, -w / 2], [r, w / 2], [r * 0.82, w / 2], [r * 0.45, w * 0.3], [r * 0.34, w * 0.62], [0, w * 0.62]], x, y, z, color, { ...o, move: undefined, seg: 12, bevel: 0 }); return; }
  k.lathe([[r * 0.7, -w / 2], [r, -w / 2], [r, w / 2], [r * 0.82, w / 2]], x, y, z, RUBBER, { ...o, skin: TREAD });
  k.lathe([[r * 0.82, w / 2], [r * 0.76, w * 0.24], [r * 0.45, w * 0.3], [r * 0.34, w * 0.62], [0, w * 0.62]], x, y, z, color, o);
  for (let i = 0; i < n; i++) { const t = i * a; k.axle(r * 0.085, w * 0.16, x + w * 0.33, y + Math.cos(t) * r * 0.6, z + Math.sin(t) * r * 0.6, STEEL, { skin: PLAIN, move, seg: 6, bevel: 0 }); }
}
/** A toothed wheel that drives a belt. */
export function sprocket(k: Kit, x: number, y: number, z: number, r: number, w: number): void {
  if (k.q < 3) { k.lathe([[0, -w / 2], [r * 0.9, -w / 2], [r * 0.9, w / 2], [r * 0.3, w * 0.4], [0, w * 0.7]], x, y, z, DARK, { skin: PLAIN, rz: -Math.PI / 2, lod: 2, seg: 12, bevel: 0 }); return; }
  const { n, a } = turnOf(r), move = { kind: ROLL, at: [x, y, z] as V3, a };
  k.lathe([[r * 0.5, -w / 2], [r * 0.9, -w / 2], [r * 0.9, w / 2], [r * 0.6, w / 2], [r * 0.5, w * 0.3], [r * 0.3, w * 0.3], [r * 0.3, w * 0.7], [0, w * 0.7]], x, y, z, DARK, { skin: PLAIN, move, rz: -Math.PI / 2 });
  for (let i = 0; i < n; i++) k.at(x, y, z, () => k.box(w * 0.8, r * 0.26, r * 0.22, 0, r * 0.95, 0, STEEL, { skin: PLAIN, move: { kind: ROLL, a }, bevel: 0 }), { rx: i * a });
}
/** A wheel with a tyre. */
export function tyre(k: Kit, x: number, y: number, z: number, r: number, w: number): void {
  const { n, a } = turnOf(r), move = { kind: ROLL, at: [x, y, z] as V3, a }, o: Opt = { skin: TREAD, move, rz: -Math.PI / 2 };
  if (k.q < 2) { k.cyl(r, r, w, x, y, z, RUBBER, { rz: Math.PI / 2, skin: TREAD }); return; }
  if (k.q < 3) { k.lathe([[0, -w / 2], [r * 0.86, -w / 2], [r, -w * 0.3], [r, w * 0.3], [r * 0.86, w / 2], [r * 0.55, w / 2]], x, y, z, RUBBER, { ...o, move: undefined, seg: 16, bevel: 0 }).lathe([[r * 0.56, w * 0.46], [r * 0.4, w * 0.22], [r * 0.2, w * 0.52], [0, w * 0.52]], x, y, z, STEEL, { ...o, move: undefined, skin: PLAIN, seg: 10, bevel: 0 }); return; }
  k.lathe([[r * 0.55, -w / 2], [r * 0.86, -w / 2], [r * 0.95, -w * 0.36], [r * 0.95, w * 0.36], [r * 0.86, w / 2], [r * 0.55, w / 2]], x, y, z, RUBBER, o);
  k.lathe([[r * 0.56, w * 0.46], [r * 0.48, w * 0.2], [r * 0.24, w * 0.24], [r * 0.2, w * 0.52], [0, w * 0.52]], x, y, z, STEEL, { ...o, skin: PLAIN });
  for (let i = 0; i < n; i++) k.at(x, y, z, () => k.both((b) => b.box(w * 0.44, r * 0.09, LINK * 0.52, w * 0.24, r * 0.97, 0, "#2a2d2f", { skin: TREAD, move: { kind: ROLL, a }, ry: 0.35, bevel: 0 })), { rx: i * a });
  for (let i = 0; i < n; i++) { const t = i * a; k.axle(r * 0.05, w * 0.1, x + w * 0.24, y + Math.cos(t) * r * 0.36, z + Math.sin(t) * r * 0.36, IRON, { skin: PLAIN, move, seg: 6, bevel: 0 }); }
}

/** Slats in a frame, lying flat or, with a turn, on a wall. The slats run along x. */
export function vent(k: Kit, w: number, l: number, x: number, y: number, z: number, turn: { rx?: number; ry?: number; rz?: number } = {}, color = DARK): void {
  k.at(x, y, z, () => {
    if (k.q < 3) { k.box(w, 0.3, l, 0, 0, 0, IRON, { skin: GRILLE, lod: 1, bevel: 0 }); return; }
    const b = Math.min(0.28, Math.min(w, l) * 0.14), n = Math.max(3, Math.min(9, Math.round(l / 0.42)));
    k.box(w, 0.12, l, 0, -0.08, 0, "#08090a", { ...SP, bevel: 0 });
    k.box(b, 0.36, l, w / 2 - b / 2, 0.06, 0, color, S).box(b, 0.36, l, -w / 2 + b / 2, 0.06, 0, color, S).box(w - b * 2, 0.36, b, 0, 0.06, l / 2 - b / 2, color, S).box(w - b * 2, 0.36, b, 0, 0.06, -l / 2 + b / 2, color, S);
    for (let i = 0; i < n; i++) k.box(w - b * 2, 0.07, ((l - b * 2) / n) * 0.85, 0, 0.09, ((i + 0.5) / n - 0.5) * (l - b * 2), color, { ...SP, rx: 0.6, bevel: 0 });
  }, turn);
}
/** A round hatch with a hinge, a handle and bolts. */
export function hatch(k: Kit, r: number, x: number, y: number, z: number, color = HULL): void {
  k.at(x, y, z, () => {
    k.lathe([[0, 0], [r * 1.12, 0], [r * 1.12, 0.12], [r * 0.98, 0.14], [r * 0.94, 0.34], [0, 0.42]], 0, 0, 0, color, { ...S, bevel: 0.05 });
    k.box(r * 0.9, 0.24, 0.34, 0, 0.16, -r * 1.02, DARK, SP).pipe([[-r * 0.3, 0.38, r * 0.2], [-r * 0.3, 0.62, r * 0.2], [r * 0.3, 0.62, r * 0.2], [r * 0.3, 0.38, r * 0.2]], 0.055, IRON, { bend: 0.1 });
  });
}
export function aerial(k: Kit, x: number, y: number, z: number, h: number): void {
  k.lathe([[0, 0], [0.24, 0], [0.24, 0.3], [0.13, 0.42], [0.1, 0.9], [0, 0.9]], x, y, z, IRON, SP).pipe([[x, y + 0.8, z], [x - h * 0.02, y + h * 0.6, z - h * 0.06], [x - h * 0.05, y + h, z - h * 0.16]], 0.06, "#0e1011", { bend: h * 0.2 });
}
/** A lamp that looks along +z, or to where it is turned. */
export function lamp(k: Kit, x: number, y: number, z: number, r = 0.4, turn: { rx?: number; ry?: number } = {}): void {
  k.at(x, y, z, () => k.lathe([[0, -0.5], [r * 0.7, -0.45], [r * 1.15, -0.1], [r * 1.15, 0.12], [r * 0.95, 0.12]], 0, 0, 0, DARK, { ...SP, rx: Math.PI / 2 }).lathe([[0, 0], [r * 0.95, 0], [r * 0.7, 0.1], [0, 0.16]], 0, 0, 0.02, LAMP, { ...SP, rx: Math.PI / 2, glow: 1.5 }), turn);
}
/** A press: a fat cylinder with a bright rod that slides in it. */
export function piston(k: Kit, a: V3, b: V3, r: number, o: Opt = {}): void {
  const m = [0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * 0.56) as V3, e = [0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * 0.6) as V3;
  k.pipe([a, m], r, DARK, { lod: 1, ...o, seg: 9 }).pipe([m, e], r * 1.2, IRON, { ...o, lod: 2, seg: 9 }).pipe([m, b], r * 0.55, STEEL, { lod: 1, ...o, seg: 8 });
}
/** Bolt heads. */
export function bolts(k: Kit, at: V3[], r = 0.13, turn: { rx?: number; rz?: number } = {}): void { for (const p of at) k.cyl(r * 0.85, r, r * 0.9, ...p, STEEL, { ...SP, ...turn, seg: 6, bevel: 0 }); }
/** Rails around a deck. */
export function railing(k: Kit, way: V3[], h = 1.6, color = OCHRE): void {
  if (k.q < 2) return;
  const up = (p: V3, y: number): V3 => [p[0], p[1] + y, p[2]];
  k.pipe(way.map((p) => up(p, h)), 0.11, color, { bend: 0.4 }).pipe(way.map((p) => up(p, h * 0.55)), 0.07, color, { bend: 0.4 });
  for (let i = 0; i < way.length - 1; i++) { const a = way[i]!, b = way[i + 1]!, n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 3)); for (let j = i ? 1 : 0; j <= n; j++) { const p = [0, 1, 2].map((q) => a[q]! + ((b[q]! - a[q]!) * j) / n) as V3; k.rod(p, up(p, h), 0.09, color); } }
}
export function ladder(k: Kit, x: number, y0: number, y1: number, z: number, turn = 0, w = 1.2): void {
  if (k.q < 3) return;
  k.at(x, 0, z, () => { for (const s of [-1, 1]) k.rod([(s * w) / 2, y0, 0], [(s * w) / 2, y1, 0], 0.1, STEEL); for (let y = y0 + 0.6; y < y1; y += 0.75) k.rod([-w / 2, y, 0], [w / 2, y, 0], 0.06, STEEL); }, { ry: turn });
}
/** A barrel with hoops, standing. */
export const drum = (k: Kit, x: number, y: number, z: number, r: number, h: number, color = OLIVE, o: Opt = {}): Kit => k.lathe([[0, 0], [r, 0], [r, h * 0.31], [r * 1.05, h * 0.34], [r, h * 0.37], [r, h * 0.63], [r * 1.05, h * 0.66], [r, h * 0.69], [r, h], [r * 0.86, h], [r * 0.86, h * 0.95], [0, h * 0.95]], x, y, z, color, { ...SP, bevel: 0.05, ...o });
export function crate(k: Kit, w: number, h: number, l: number, x: number, y: number, z: number, color = OLIVE, turn = 0): void {
  k.at(x, y, z, () => { k.box(w, h, l, 0, h / 2, 0, color, S); for (const s of [-0.28, 0.28]) k.box(w * 1.04, h * 1.04, l * 0.07, 0, h / 2, s * l, DARK, { ...SP, bevel: 0.02 }); }, { ry: turn });
}
/** A window with a frame, on a wall that faces +z. */
export function pane(k: Kit, w: number, h: number, x: number, y: number, z: number, turn: { rx?: number; ry?: number } = {}, glow = 0): void {
  k.at(x, y, z, () => k.box(w, h, 0.14, 0, 0, 0, glow ? "#9fd4e6" : "#16242b", { skin: GLASS, lod: 1, bevel: 0.03, glow }).box(w + 0.24, 0.16, 0.24, 0, h / 2 + 0.04, 0, IRON, { ...SP, bevel: 0.03 }).box(w + 0.24, 0.16, 0.24, 0, -h / 2 - 0.04, 0, IRON, { ...SP, bevel: 0.03 }).box(0.16, h, 0.24, w / 2 + 0.04, 0, 0, IRON, { ...SP, bevel: 0.03 }).box(0.16, h, 0.24, -w / 2 - 0.04, 0, 0, IRON, { ...SP, bevel: 0.03 }), turn);
}
/** Yellow and black, for what one should keep away from. */
export const danger = (k: Kit, w: number, h: number, l: number, x: number, y: number, z: number, o: Opt = {}): Kit => k.box(w, h, l, x, y, z, "#d6a427", { skin: HAZARD, lod: 1, ...o });
