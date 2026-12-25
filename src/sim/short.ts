import type { Player } from "./sim.ts";

/** What a side is out of, when that slows down its building so much that it should know: of the two, what lasts the shortest. */
export function shortOf({ metal, energy, useM, useE, eff }: Pick<Player, "metal" | "energy" | "useM" | "useE" | "eff">): "metal" | "energy" | undefined {
  return eff > 0.92 ? undefined : energy / Math.max(1, useE) < metal / Math.max(1, useM) ? "energy" : "metal";
}
