import { Nav } from "../sim/nav.ts";
import type { Player, Sim, Unit } from "../sim/sim.ts";

type Point = readonly [number, number, number];

/** Whose eyes one looks through: a side by its number, or one of these. With `ALL` there is no fog. With `BOTH` the fog lies where neither side sees. */
export const ALL = -1, BOTH = -2;
/** The sides whose sight counts. None: there is no fog. */
export const lookers = (sim: Sim, viewer: number): Player[] => (viewer === BOTH ? sim.players : viewer < 0 ? [] : [sim.players[viewer]!]);

/** May one see or hear something that happens here? */
export const inSight = (sim: Sim, viewer: number, x: number, z: number, owner = -1): boolean => viewer === ALL || (viewer === BOTH ? sim.players.some((p) => sim.sees(p.id, { owner, x, z })) : sim.sees(viewer, { owner, x, z }));

/** Has this place ever been in sight? */
export const explored = (sim: Sim, viewer: number, x: number, z: number): boolean => viewer === ALL || lookers(sim, viewer).some((p) => p.explored[Nav.cell(x, z)]);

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
