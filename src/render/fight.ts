import * as THREE from "three";
import { DEFS } from "../sim/defs.ts";
import type { Sim } from "../sim/sim.ts";
import type { Beams, Particles } from "./fx.ts";
import type { Guns } from "./guns.ts";
import { inSight, partInSight } from "./sight.ts";
import type { Traces } from "./traces.ts";

const teamBeam = [new THREE.Color("#57c4ff"), new THREE.Color("#ff7a3d")];

/**
 * Shows what has happened in the match since the last frame, as far as the viewer sees it, and empties
 * the list. Call after the units are drawn: shots start at their guns.
 * @returns how much the camera shakes from it
 */
export function showFight(sim: Sim, viewer: number, time: number, cam: { x: number; z: number; dist: number }, { guns, beams, fx, traces }: { guns: Guns; beams: Beams; fx: Particles; traces: Traces }): number {
  const vis = (x: number, z: number, owner = -1) => inSight(sim, viewer, x, z, owner);
  let shake = 0;
  for (const f of sim.fx) {
    if (f.k === "beam") {
      const line = partInSight(sim, viewer, guns.beam(f), [f.x1, f.y1, f.z1], f.owner);
      if (line) beams.flash([...line[0], ...line[1]], 0.5 + f.big * 0.8, teamBeam[f.owner]!, time, 0.1 + f.big * 0.05);
      if (vis(f.x1, f.z1)) fx.add(f.x1, f.y1, f.z1, 0, 6, 0, 0.2, 2 + f.big * 2.4, 0.5, 0, 1.4, 1, 0.6, 1);
    } else if (f.k === "muzzle") {
      const from = guns.shot(f); // also when it is out of sight: what it fired may come into view
      if (vis(f.x, f.z)) fx.muzzle(...from, f.big, sim.height(from[0], from[2]), f.kind === "bomb" ? undefined : guns.way, f.kind === "laser");
    } else if (f.k === "boom") {
      if (!vis(f.x, f.z, f.owner)) continue;
      fx.boom(f.x, f.y, f.z, f.big, sim.height(f.x, f.z));
      traces.scorch(f.x, f.y, f.z, f.big);
      if (f.big > 1.8) shake += (f.big * 900) / (300 + cam.dist + Math.hypot(f.x - cam.x, f.z - cam.z) * 2);
    } else if (vis(f.x, f.z, f.owner)) fx.add(f.x, sim.height(f.x, f.z) + 2, f.z, 0, 0, 0, 0.7, 4, DEFS[f.def].radius * 2, 0, 0.08, 0.26, 0.16, 1, 1);
  }
  sim.fx.length = 0;
  return shake;
}
