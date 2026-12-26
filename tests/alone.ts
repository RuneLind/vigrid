/** Matches between scripts, step by step in turns. Gives how each of them ends. `bun tests/alone.ts large 7 3000` plays one in a process where there has been no other. */
import { SkirmishAI } from "../src/ai/skirmish.ts";
import { stateOf } from "../src/record/again.ts";
import type { SizeName } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";

export function ends(matches: [SizeName, number][], ticks: number): string[] {
  const all = matches.map(([size, seed]) => { const sim = new Sim(seed, [{ name: "a" }, { name: "b" }], size); return { sim, ai: [0, 1].map((i) => new SkirmishAI(sim, i, "normal")) }; });
  for (let i = 0; i < ticks; i++) for (const { sim, ai } of all) { for (const a of ai) a.tick(); sim.step(); sim.fx.length = 0; }
  return all.map(({ sim }) => `${sim.map.size.name} ${sim.units.length} ${Bun.hash(stateOf(sim))}`);
}
if (import.meta.main) console.log(ends([[process.argv[2] as SizeName, Number(process.argv[3])]], Number(process.argv[4]))[0]);
