import type { Sim, Unit } from "../sim/sim.ts";

type Point = readonly [number, number, number];

/** May this player see or hear something that happens here? A spectator (-1) may. */
export const inSight = (sim: Sim, viewer: number, x: number, z: number, owner = -1): boolean => viewer < 0 || sim.sees(viewer, { owner, x, z });

/** Is a factory seen and heard to be building? With next to nothing to pay with, it stands still. */
export const building = (sim: Sim, u: Unit): boolean => !!u.making && u.def.cls === "building" && sim.players[u.owner]!.eff > 0.02;

/**
 * The part of a line that the viewer may see, or null. What your own side draws you see whole. Otherwise a
 * line ends where sight ends: a laser out of the fog must not show where the gun stands.
 */
export function partInSight(sim: Sim, viewer: number, a: Point, b: Point, owner: number): [Point, Point] | null {
  if (viewer < 0 || owner === viewer) return [a, b];
  const near = inSight(sim, viewer, a[0], a[2]), far = inSight(sim, viewer, b[0], b[2]);
  if (near === far) return near ? [a, b] : null;
  const [from, to] = near ? [a, b] : [b, a], n = Math.ceil(Math.hypot(to[0] - from[0], to[2] - from[2]) / 4);
  const at = (k: number): Point => [from[0] + ((to[0] - from[0]) * k) / n, from[1] + ((to[1] - from[1]) * k) / n, from[2] + ((to[2] - from[2]) * k) / n];
  let k = 1;
  while (k < n && inSight(sim, viewer, at(k)[0], at(k)[2])) k++;
  return near ? [a, at(k - 1)] : [at(k - 1), b];
}
