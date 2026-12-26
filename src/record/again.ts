import { Sim, type Happening, type Unit } from "../sim/sim.ts";
import type { UnitDef } from "../sim/defs.ts";
import { outsetOf, sizeOf, type Line } from "./log.ts";

/**
 * Plays a recorded match again from its orders. In the version it was played in, it goes the same way.
 * @param seen is called after every step
 * @param watch is told what happens, as the recorder was
 */
export function playAgain(lines: Line[], seen: (sim: Sim) => void = () => {}, watch: (h: Happening, sim: Sim) => void = () => {}): Sim {
  const [head] = lines, last = lines.findLast((l) => l.e === "end") ?? lines[lines.length - 1];
  if (head?.e !== "match") throw new Error("this is not the log of a match");
  const sim = new Sim(head.seed, head.players, sizeOf(head).name, outsetOf(head)), orders = lines.flatMap((l) => (l.e === "command" ? [l] : []));
  sim.watch = (h) => watch(h, sim);
  for (let i = 0; ; ) {
    while (orders[i]?.tick === sim.tick) { const { side, cmd } = orders[i++]!; sim.issue(side, cmd); }
    if (sim.tick >= last!.tick) return sim;
    sim.step();
    seen(sim);
    sim.fx.length = 0;
  }
}

/** All that decides how a match goes on, as a text: two matches with the same one are the same. Only the grids are summed up. */
export function stateOf(sim: Sim): string {
  const sum = (a: ArrayLike<number>) => { let h = 2166136261; for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i]!, 16777619) >>> 0; return h; };
  const { tick, over, units, wrecks, projectiles, players, nav, rng } = sim;
  return JSON.stringify({ tick, over, units, wrecks, projectiles, players, occupied: nav.occupied, nav: nav.version, rng, nextId: sim["nextId"], taken: sim["spotTaken"] }, (k, v) =>
    k === "def" && typeof v === "object" ? (v as UnitDef).id : k === "by" ? (v as Unit).id : v instanceof Map ? [...v] : ArrayBuffer.isView(v) ? sum(v as Uint8Array) : v);
}
