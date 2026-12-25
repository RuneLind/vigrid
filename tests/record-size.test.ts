import { describe, expect, test } from "bun:test";
import { play } from "../scripts/check-recording.ts";
import { sectorOf } from "../src/llm/places.ts";
import { playAgain, stateOf } from "../src/record/again.ts";
import { readDrawing } from "../src/record/drawing.ts";
import { glance } from "../src/record/glance.ts";
import { mapCalled, mapTag, readLog, type Line } from "../src/record/log.ts";
import { Recorder } from "../src/record/recorder.ts";
import { tell } from "../src/record/story.ts";
import { SIZES } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";

const text = (r: Recorder) => new TextDecoder().decode(r.log.from());
/** The same log with another size in its first line, or none at all. */
const sized = (log: string, size?: unknown): string => { const at = log.indexOf("\n"), { size: _, ...head } = JSON.parse(log.slice(0, at)); return JSON.stringify(size === undefined ? head : { ...head, size }) + log.slice(at); };

describe("a recording of a large match", () => {
  const { sim, rec } = play(7, 3000, true, undefined, "large"), log = text(rec!), { lines, whole } = readLog(log), { world } = SIZES.large;

  test("has the size of the map that was played in its first line, whatever it is told", () => {
    const [head] = lines; if (head?.e !== "match") throw new Error("no head");
    expect([whole, head.size, glance(log)!.size]).toEqual([true, "large", "large"]);
    const told = new Recorder(new Sim(7, [{ name: "A" }, { name: "B" }], "large"), { version: "", seed: 7, wait: false, players: head.players, size: "normal" } as never);
    expect(glance(text(told))!.size).toBe("large");
    const land = readDrawing(rec!.drawing.from()).next().value;
    expect(land && land.k === "land" && [land.head.world, land.head.cols, land.head.grid, land.heights.length]).toEqual([3072, 192, 384, 385 * 385]);
  });

  test("gives the same match again", () => { const again = playAgain(lines); expect(again.map.size.name).toBe("large"); expect(stateOf(again) === stateOf(sim)).toBe(true); });

  test("is told with the sectors of the game", () => {
    const s = tell({ lines, whole }), at = ({ x, z }: { x: number; z: number }) => sectorOf(x, z, sim.map.size), beyond = new Set<string>();
    expect(s.size).toBe(SIZES.large);
    let orders = 0;
    for (const r of s.orders) {
      const c = r.cmd!, to = c.c === "rally" ? c : c.c === "order" && "x" in c.order ? c.order : null;
      expect([r.what, r.where]).toEqual([r.what, to ? at(to) : ""]);
      if (to) { orders++; if (to.x > 2048 || to.z > 2048) beyond.add(r.where); }
    }
    expect([orders > 50, beyond.size > 3]).toEqual([true, true]);
    // and by hand: 192 units to a sector
    const far = (x: number, z: number): Line => ({ tick: 3000, e: "command", side: 0, cmd: { c: "order", units: [1], order: { t: "move", x, z } } }), where = (size: "normal" | "large") => tell(readLog(sized(`${[lines[0]!, far(191, 193), far(2000, 100), far(world - 1, world - 1)].map((l) => JSON.stringify(l)).join("\n")}\n`.replaceAll('"tick":3000', '"tick":1'), size))).orders.map((o) => o.where);
    expect([where("large"), where("normal")]).toEqual([["A2", "K1", "P16"], ["B2", "P1", "P16"]]);
  });
});

describe("the size in a log", () => {
  const { sim, rec } = play(7, 300, true), log = text(rec!), end = stateOf(sim);

  test("may be missing, as in those from before there was a choice: then the map is a normal one", () => {
    const old = sized(log), { lines, whole } = readLog(old), s = tell({ lines, whole });
    expect([old.includes('"size":"'), whole, s.size, s.lines.length, glance(old)!.size]).toEqual([false, true, SIZES.normal, lines.length, undefined]);
    expect(stateOf(playAgain(lines)) === end).toBe(true);
    expect(s.orders).toEqual(tell(readLog(log)).orders);
  });

  test("is refused, and says so, when this game does not have it", () => {
    for (const size of ["no such size", "Normal", "", "constructor", "__proto__", "toString"]) {
      const read = readLog(sized(log, size)), why = `the map has the size “${size}”, which this version of the game does not have`;
      expect(() => tell(read)).toThrow(why); expect(() => playAgain(read.lines)).toThrow(why);
      expect([read.whole, glance(sized(log, size))!.size]).toEqual([true, size]); // the list can say it too
    }
    for (const size of [7, null, ["large"], {}]) { expect(() => tell(readLog(sized(log, size)))).toThrow("this is not the log of a match"); expect(glance(sized(log, size))).toBeNull(); }
  });
});

test("a normal map is called by its number only, and the others with their size", () => {
  expect([mapCalled(7), mapCalled(7, "normal"), mapCalled(7, "large"), mapCalled(null, "large"), mapCalled(7, "constructor")]).toEqual(["map 7", "map 7", "map 7 (large)", "map not known (large)", "map 7 (constructor)"]);
  expect([mapTag(7, "normal"), mapTag(7, "large")]).toEqual(["map7", "map7-large"]);
});
