import type * as THREE from "three";
import { DEFS, type DefId } from "../sim/defs.ts";
import { buildings } from "./buildings.ts";
import { Kit, assemble, single, type Kits } from "./kit.ts";
import { units, type Legs, type Plan } from "./units.ts";

export interface Model {
  body: THREE.BufferGeometry;
  turret?: THREE.BufferGeometry;
  /** height of the turret above the ground */
  ty?: number;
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
  m = { ...assemble(levels(p.body, grid), p.turret && levels(p.turret, grid), p.ty ?? 0, DEFS[id].cls !== "air"), ty: p.ty };
  if (p.legs) { const { parts, ...rest } = p.legs; m.legs = { ...rest, parts: { thigh: single(levels(parts.thigh, grid)), shin: single(levels(parts.shin, grid)), foot: single(levels(parts.foot, grid)) } }; }
  if (p.extra) m.extra = single(levels(p.extra, grid));
  cache.set(id, m);
  return m;
}

export type PartName = "body" | "turret" | "extra" | "thigh" | "shin" | "foot";
/** In what order the parts are built: from when to when. */
const STAGES: Record<"plain" | "armed" | "legs", Partial<Record<PartName, [number, number]>>> = { plain: { body: [0, 1] }, armed: { body: [0, 0.5], turret: [0.5, 1] }, legs: { foot: [0, 0.06], shin: [0.06, 0.16], thigh: [0.16, 0.26], body: [0.26, 0.6], turret: [0.6, 1] } };
/** How much of a part is solid, from the bottom up, when a unit is this far along. */
export function solid(id: DefId, part: PartName, progress: number): number {
  const m = model(id), [a, b] = STAGES[m.legs ? "legs" : m.turret ? "armed" : "plain"][part] ?? [0, 1];
  return Math.max(0, Math.min(1, (progress - a) / (b - a)));
}
export const shape = (id: DefId, part: PartName): THREE.BufferGeometry | undefined => { const m = model(id); return part === "body" || part === "turret" || part === "extra" ? m[part] : m.legs?.parts[part]; };
