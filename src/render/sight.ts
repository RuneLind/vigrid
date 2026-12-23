import type { Sim } from "../sim/sim.ts";

/** May this player see or hear something that happens here? A spectator (-1) may. */
export const inSight = (sim: Sim, viewer: number, x: number, z: number, owner = -1): boolean => viewer < 0 || sim.sees(viewer, { owner, x, z });
