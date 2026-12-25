import type { Size } from "../sim/defs.ts";
import type { MetalSpot } from "../sim/map.ts";
import type { Sim } from "../sim/sim.ts";

/** Map sectors: columns A-P west to east, rows 1-16 north to south. Shown on the strategic map too. */
export const sectorSide = (size: Size): number => size.world / 16;
export const LETTERS = "ABCDEFGHIJKLMNOP";
const clamp = (v: number) => Math.min(15, Math.max(0, v));

export function sectorOf(x: number, z: number, size: Size): string {
  const side = sectorSide(size);
  return LETTERS[clamp(Math.floor(x / side))]! + (clamp(Math.floor(z / side)) + 1);
}
export function sectorCenter(s: string, size: Size): { x: number; z: number } | null {
  const side = sectorSide(size), m = /^([A-P])\s*-?\s*(1[0-6]|[1-9])$/i.exec(s.trim());
  return m ? { x: (LETTERS.indexOf(m[1]!.toUpperCase()) + 0.5) * side, z: (Number(m[2]) - 0.5) * side } : null;
}

/** "m12". "M7" is a sector and "m7" a metal spot, as in the report. */
export const spotCalled = (sim: Sim, s: string): MetalSpot | undefined => sim.map.spots.find((p) => p.id === s) ?? (sectorCenter(s, sim.map.size) ? undefined : sim.map.spots.find((p) => p.id === s.toLowerCase()));

/** "F7", "m12", "#31", "840,1200" or "home". Enemy ids resolve only while that player can see or remembers them. */
export function parsePlace(sim: Sim, me: number, text: string): { x: number; z: number } | null {
  const s = text.trim(), { size } = sim.map;
  if (/^home$/i.test(s)) return sim.map.starts[me]!;
  if (/^enemy_?(start|base|home)$/i.test(s)) return sim.map.starts[1 - me]!;
  const spot = spotCalled(sim, s);
  if (spot) return { x: spot.x, z: spot.z };
  const id = /^#?(\d+)$/.exec(s);
  if (id) {
    const u = sim.get(Number(id[1]));
    if (u && sim.detects(me, u)) return { x: u.x, z: u.z };
    const g = sim.players[me]!.ghosts.get(Number(id[1])) ?? sim.wrecks.get(Number(id[1]));
    return g ? { x: g.x, z: g.z } : null;
  }
  const xy = /^\(?\s*(\d+(?:\.\d+)?)\s*[, ]\s*(\d+(?:\.\d+)?)\s*\)?$/.exec(s);
  if (xy) return { x: Math.min(size.world, Number(xy[1])), z: Math.min(size.world, Number(xy[2])) };
  return sectorCenter(s, size);
}
