import type { Sim, Unit } from "../sim/sim.ts";

/** May this player see or hear something that happens here? A spectator (-1) may. */
export const inSight = (sim: Sim, viewer: number, x: number, z: number, owner = -1): boolean => viewer < 0 || sim.sees(viewer, { owner, x, z });

/** Is a factory seen and heard to be building? With next to nothing to pay with, it stands still. */
export const building = (sim: Sim, u: Unit): boolean => !!u.making && u.def.cls === "building" && sim.players[u.owner]!.eff > 0.02;
