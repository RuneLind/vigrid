import type * as THREE from "three";
import { DEFS, type DefId } from "../sim/defs.ts";
import type { Unit } from "../sim/sim.ts";
import { buildings } from "./buildings.ts";
import { Kit, assemble, single, type Kits, type V3 } from "./kit.ts";
import { units, type Legs, type Plan } from "./units.ts";

export interface Model {
  body: THREE.BufferGeometry;
  turret?: THREE.BufferGeometry;
  /** height of the turret above the ground */
  ty?: number;
  /** how far in front of the middle it turns */
  tz?: number;
  /** what an upgrade puts on the building it comes from */
  extra?: THREE.BufferGeometry;
  legs?: Legs & { parts: Record<"thigh" | "shin" | "foot", THREE.BufferGeometry> };
}

const plans = { ...units, ...buildings } as Record<DefId, Plan>;

/** The same part once for each `Level`. */
export const levels = (f: (k: Kit) => void, grid = 3): Kits => ([0, 1, 2, 3] as const).map((q) => { const k = new Kit(q, grid); f(k); return k; }) as Kits;

const cache = new Map<DefId, Model>();
export function model(id: DefId): Model {
  let m = cache.get(id);
  if (m) return m;
  const p = plans[id], grid = Math.max(2.4, DEFS[id].radius / 7);
  m = { ...assemble(levels(p.body, grid), p.turret && levels(p.turret, grid), p.ty ?? 0, p.tz ?? 0, DEFS[id].cls !== "air"), ty: p.ty, tz: p.tz };
  if (p.legs) { const { parts, ...rest } = p.legs; m.legs = { ...rest, parts: { thigh: single(levels(parts.thigh, grid)), shin: single(levels(parts.shin, grid)), foot: single(levels(parts.foot, grid)) } }; }
  if (p.extra) m.extra = single(levels(p.extra, grid));
  cache.set(id, m);
  return m;
}

/** Where the turret of a unit is on its body when it has turned this far. */
export const seat = (out: THREE.Matrix4, { ty = 0, tz = 0 }: Pick<Model, "ty" | "tz">, turn = 0): THREE.Matrix4 => out.makeRotationY(turn).setPosition(0, ty, tz);

/** The middle and the radius of each part of a unit that sticks far out, such as a head. */
export function ends({ def, x, y, z, heading, turret }: Pick<Unit, "def" | "x" | "y" | "z" | "heading" | "turret">): [x: number, y: number, z: number, r: number][] {
  const { ty = 0, tz = 0, ends = [] } = plans[def.id];
  return ends.map((e) => {
    const on = e.on === "turret", turn = on ? turret : heading, up = on ? ty : 0, fore = on ? tz : 0;
    return [x + Math.sin(heading) * fore + Math.sin(turn) * e.z, y + up + e.y, z + Math.cos(heading) * fore + Math.cos(turn) * e.z, e.r];
  });
}

export type PartName = "body" | "turret" | "extra" | "thigh" | "shin" | "foot";
/** In what order the parts are built: from when to when. */
const STAGES: Record<"plain" | "armed" | "legs", Partial<Record<PartName, [number, number]>>> = { plain: { body: [0, 1] }, armed: { body: [0, 0.5], turret: [0.5, 1] }, legs: { foot: [0, 0.06], shin: [0.06, 0.16], thigh: [0.16, 0.26], body: [0.26, 0.6], turret: [0.6, 1] } };
/** How much of a part is solid, from the bottom up, when a unit is this far along. */
export function solid(id: DefId, part: PartName, progress: number): number {
  const m = model(id), [a, b] = STAGES[m.legs ? "legs" : m.turret ? "armed" : "plain"][part] ?? [0, 1];
  return Math.max(0, Math.min(1, (progress - a) / (b - a)));
}
/** How high the middle of a unit is while its factory makes it. An aircraft stands on the deck with whatever hangs lowest under it. */
export function berth(id: DefId): number {
  if (DEFS[id].cls !== "air") return 5;
  const g = model(id).body;
  if (!g.boundingBox) g.computeBoundingBox();
  return 4.35 - g.boundingBox!.min.y; // just over the paint on the deck
}
/** Of the places on an upgrade that are being built when it is this far along, the one nearest to x, z. */
export function seam(id: DefId, progress: number, x: number, z: number): V3 {
  const g = model(id).extra!, p = g.getAttribute("position").array, i = g.index!.array, { start, count } = (g.userData.lod as { start: number; count: number }[])[3]!;
  if (!g.boundingBox) g.computeBoundingBox();
  const { min, max } = g.boundingBox!, y = min.y + (max.y - min.y) * Math.max(0.002, Math.min(0.998, solid(id, "extra", progress))), out: V3 = [x, y, z];
  let best = Infinity;
  for (let t = start; t < start + count; t += 3) {
    // where this triangle goes through that height: from a to b
    let a: [number, number] | undefined, b: typeof a;
    for (let e = 0; e < 3; e++) {
      const u = i[t + e]! * 3, v = i[t + ((e + 1) % 3)]! * 3, k = (y - p[u + 1]!) / (p[v + 1]! - p[u + 1]!);
      if (p[u + 1]! < y !== p[v + 1]! < y) { a = b; b = [p[u]! + (p[v]! - p[u]!) * k, p[u + 2]! + (p[v + 2]! - p[u + 2]!) * k]; }
    }
    if (!a || !b) continue;
    const w = b[0] - a[0], l = b[1] - a[1], k = Math.max(0, Math.min(1, ((x - a[0]) * w + (z - a[1]) * l) / (w * w + l * l || 1))), qx = a[0] + w * k, qz = a[1] + l * k, d = (qx - x) ** 2 + (qz - z) ** 2;
    if (d < best) { best = d; out[0] = qx; out[2] = qz; }
  }
  return out;
}
export const shape = (id: DefId, part: PartName): THREE.BufferGeometry | undefined => { const m = model(id); return part === "body" || part === "turret" || part === "extra" ? m[part] : m.legs?.parts[part]; };
