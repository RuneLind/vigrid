import type { Unit } from "../sim/sim.ts";
import { model } from "./models.ts";

const shots = new WeakMap<Unit, number>();

/** Where the next shot leaves a unit: at the end of its gun, from one barrel after the other. Without a turret it is `from`, where the match has it. */
export function nextMuzzle(u: Unit, from: { x: number; y: number; z: number }): [number, number, number] {
  const m = model(u.def.id), tips = m.turret?.userData.tips as { x: number; y: number; z: number }[] | undefined;
  if (!tips) return [from.x, from.y, from.z];
  const n = shots.get(u) ?? 0, t = tips[n % tips.length]!, sin = Math.sin(u.turret), cos = Math.cos(u.turret);
  shots.set(u, n + 1);
  return [u.x + cos * t.x + sin * t.z, u.y + (m.ty ?? 0) + t.y, u.z - sin * t.x + cos * t.z];
}
