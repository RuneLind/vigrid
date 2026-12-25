import { describe, expect, test } from "bun:test";
import { SkirmishAI } from "../src/ai/skirmish.ts";
import { buildBrief } from "../src/llm/brief.ts";
import { LlmCommander } from "../src/llm/commander.ts";
import { Marks } from "../src/render/marks.ts";
import { water } from "../src/render/water.ts";
import { Woods } from "../src/render/woods.ts";
import { CELL, DEFS, SIZES, isSize, type SizeName } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";
import { ends } from "./alone.ts";

const NAMES = Object.keys(SIZES) as SizeName[];
const duel = (size: SizeName, seed = 7) => new Sim(seed, [{ name: "A" }, { name: "B" }], size);

test("what follows from the size of a map", () => {
  const of = (n: SizeName) => { const { world, cols, grid, spots, tries, bushes, stones, farthest, overview, opening, turns, minutes, dot } = SIZES[n]; return [world, cols, grid, spots, tries, bushes, stones, farthest, overview, opening, turns, minutes, dot]; };
  expect(of("normal")).toEqual([2048, 128, 256, 28, 900, 7000, 15000, 2750, 1500, 2400, 1500, 12, 1]);
  expect(of("large")).toEqual([3072, 192, 384, 50, 2000, 15750, 33750, 4125, 2250, 3600, 2250, 25, 1]);
  for (const s of Object.values(SIZES)) expect([s.name, s.world % 256, s.name.includes("_")]).toEqual([s.name, 0, false]); // or a sector has no whole number of cells, and the name of a folder cannot be read
  expect(["normal", "large", "Large", "", "constructor", "__proto__", "toString", undefined, null, ["large"]].map(isSize)).toEqual([true, true, ...Array(8).fill(false)]);
});

test("a match without a size is on the normal map", () => expect(new Sim(7, [{ name: "A" }, { name: "B" }]).map.size).toBe(SIZES.normal));

test("matches of different sizes that are played in turns end as each does alone", async () => {
  const TICKS = 2500, both: [SizeName, number][] = [["normal", 7], ["large", 7]];
  const alone = await Promise.all(both.map(async ([size, seed]) => { const p = Bun.spawn([process.execPath, `${import.meta.dir}/alone.ts`, size, String(seed), String(TICKS)], { stdout: "pipe" }); return (await new Response(p.stdout).text()).trim(); }));
  expect(alone.map((a) => a.split(" ")[0])).toEqual(["normal", "large"]);
  expect(alone[0]!.split(" ").slice(1)).not.toEqual(alone[1]!.split(" ").slice(1));
  expect(ends(both, TICKS)).toEqual(alone);
  expect(ends([both[1]!, both[0]!], TICKS)).toEqual([alone[1]!, alone[0]!]);
}, 60_000);

test("each metal spot of a large map can be built on", () => {
  for (let seed = 1; seed <= 6; seed++) {
    const s = duel("large", seed), { map } = s;
    expect([seed, map.spots.length > SIZES.normal.spots, map.spots.length <= map.size.spots]).toEqual([seed, true, true]);
    for (const p of map.spots) expect([seed, p.id, s.canPlace("mex", p.x, p.z), s.spotAt(p.x, p.z, 1)]).toEqual([seed, p.id, true, p]);
  }
});

/** What a sector is made of, found from places on the map and not from its cells in a row. */
function landOf(s: Sim, c: number, r: number): string {
  const { size, water, blocked } = s.map, side = size.world / 16;
  let all = 0, wet = 0, shut = 0;
  for (let z = r * side + CELL / 2; z < (r + 1) * side; z += CELL) for (let x = c * side + CELL / 2; x < (c + 1) * side; x += CELL) { const i = s.nav.cell(x, z); all++; if (water[i]) wet++; else if (blocked[i]) shut++; }
  const share = (n: number) => n / all > 26 / 64;
  return share(wet) ? "~" : share(shut) ? "^" : share(wet + shut) ? "x" : ".";
}
test("a model is told what each sector is made of, and how large it is", () => {
  const seen = new Set<string>();
  for (const [size, maps] of [["normal", 5], ["large", 20]] as const) for (let seed = 1; seed <= maps; seed++) {
    const s = duel(size, seed), brief = buildBrief(s, seed % 2, ""), rows = brief.slice(brief.indexOf("\n   ABCDEFGHIJKLMNOP\n") + 21).split("\n").slice(0, 16), wrong: string[] = [];
    expect([size, seed, rows.map((r) => r.slice(0, 3))]).toEqual([size, seed, Array.from({ length: 16 }, (_, r) => `${String(r + 1).padStart(2)} `)]);
    rows.forEach((row, r) => { for (let c = 0; c < 16; c++) { const got = row[3 + c]!, must = landOf(s, c, r); seen.add(got); if (got !== must) wrong.push(`${"ABCDEFGHIJKLMNOP"[c]}${r + 1} is ${must}, not ${got}`); } });
    expect([size, seed, wrong]).toEqual([size, seed, []]);
    expect([size, Number(/MAP 16x16 sectors, (\d+) units each/.exec(brief)![1]) * 16]).toEqual([size, s.map.size.world]);
  }
  expect([...seen].sort()).toEqual([".", "^", "x", "~"]);
});

describe.each(NAMES)("an order of a model on a %s map", (size) => {
  test("finds the wreck beside its base, on both sides", () => {
    for (const seed of [7, 8]) for (const me of [0, 1]) {
      const s = duel(size, seed), c = new LlmCommander(s, me), b = s.commander(me)!;
      s.wrecks.set(9999, { id: 9999, def: DEFS.tank, x: b.x + 30, z: b.z, heading: 0, metal: 50, full: 50 } as never);
      for (let i = 0; i < 8; i++) s.step();
      c.report(); c.execute({ plan: "", orders: [{ do: "reclaim", who: "commander", where: "home" }] });
      expect([seed, me, c.failed, b.orders.map((o) => [o.t, "target" in o && o.target])]).toEqual([seed, me, [], [["reclaim", 9999]]]);
    }
  });
  test("to a sector in a corner goes to the middle of it", () => {
    const s = duel(size), c = new LlmCommander(s, 0), b = s.commander(0)!, { world } = s.map.size, near = world / 32, far = world - near;
    for (const [where, x, z] of [["A1", near, near], ["P1", far, near], ["A16", near, far], ["P16", far, far]] as const) {
      c.report(); c.execute({ plan: "", orders: [{ do: "move", who: `#${b.id}`, where }] });
      expect([where, c.failed, b.orders]).toMatchObject([where, [], [{ t: "move", x, z }]]);
    }
  });
});

describe("the picture of what the fight leaves on the ground", () => {
  const picture = (m: Marks) => (m as unknown as { rt: { width: number; height: number } }).rt;
  test("has two dots to a unit, or as many as the graphics card can do", () => {
    const wide = (size: SizeName, most?: number) => { const { width, height } = picture(new Marks(SIZES[size], most)); expect(height).toBe(width); return width; };
    expect([wide("normal"), wide("large"), wide("normal", 4096), wide("large", 16384), wide("large", 4096), wide("normal", 2048)]).toEqual([4096, 6144, 4096, 6144, 4096, 2048]);
  });
  test("has belts that are drawn whole, also with coarser dots", () => {
    const belt = (size: SizeName, most?: number) => {
      const m = new Marks(SIZES[size], most), code = ((m as unknown as { scene: { children: { material: { fragmentShader: string } }[] } }).scene.children[1]!).material.fragmentShader;
      m.track({ x: 100, z: 100 }, { x: 100, z: 104 }, 2.55, 1.1); // the narrowest there is
      const a = (m as unknown as { a: { array: Float32Array } }).a.array, wide = Number(/const float wide = ([\d.]+);/.exec(code)![1]);
      expect(a[2]! + 1e-6).toBeGreaterThanOrEqual(2.55 + 0.55 + 0.35 * wide); // out to where its edge ends
      return [wide, a[2]!, a[3]!].map((v) => Math.round(v * 100) / 100);
    };
    expect([belt("normal"), belt("large"), belt("large", 4096), belt("large", 2048)]).toEqual([[1, 3.65, 2.6], [1, 3.65, 2.6], [1.5, 3.65, 2.9], [3, 4.15, 3.8]]);
  });
});

describe.each(NAMES)("in the far corner of a %s map", (size) => {
  const { world } = SIZES[size], far = world - 100;
  test("a new unit goes to its rally point there", () => {
    const s = duel(size), b = s.commander(0)!, at = s.findPlacement("land_factory", b.x - 90, b.z)!, f = s.spawn("land_factory", 0, at.x, at.z, 1);
    s.issue(0, { c: "rally", factory: f.id, x: far, z: far }); s.issue(0, { c: "produce", factory: f.id, def: "tank", count: 1 });
    let u; for (let i = 0; i < 400 && !u; i++) { Object.assign(s.players[0]!, { metal: 900, energy: 900 }); s.step(); u = s.units.find((v) => v.def.id === "tank"); }
    const o = u!.orders[0] as { x: number; z: number }; expect([Math.abs(o.x - far) <= 26, Math.abs(o.z - far) <= 26]).toEqual([true, true]);
  });
  test("an aircraft waits there, and turns to the middle of the map only at its edge", () => {
    const s = duel(size), u = s.spawn("fighter", 0, far - 100, far - 100, 1), edge = s.spawn("fighter", 0, world / 2, world - 18, 1);
    edge.heading = Math.PI; s.step(); expect(Math.abs(Math.cos(edge.heading) + 1)).toBeLessThan(1e-9);
    let away = 0; for (let i = 0; i < 300; i++) { s.step(); away = Math.max(away, Math.hypot(u.x - far + 100, u.z - far + 100)); }
    expect(away).toBeLessThan(200);
  });
  test("a tree that is hit falls, and the water is as wide as the land", () => {
    const { map, nav } = duel(size), w = new Woods(map), trees = w["stands"].filter((d) => ["spruce", "tall", "young", "pine", "birch"].includes(d.kind)).flatMap((d) => d.all), at = (t: (typeof trees)[0]) => ({ x: t.m.elements[12]!, z: t.m.elements[14]! });
    const t = trees.reduce((a, b) => (at(b).x + at(b).z > at(a).x + at(a).z ? b : a)), p = at(t); expect([p.x + p.z > world * 1.6, t.cell]).toEqual([true, nav.cell(p.x, p.z)]); // by its cell it makes way for a building
    w.fell(p.x, p.z, 1); expect(!!t.fall).toBe(true);
    const g = water(SIZES[size]).geometry; g.computeBoundingBox(); const { min, max } = g.boundingBox!; expect([min.x, min.z, max.x, max.z]).toEqual([0, 0, world, world]);
  });
  test("there are as many places for bushes and stones as the size says", () => {
    const { map } = duel(size), kinds = (more: object) => new Set<string>(new Woods({ ...map, size: { ...map.size, ...more } })["stands"].map((d) => d.kind));
    expect([kinds({}).has("bush"), kinds({}).has("crag"), kinds({ bushes: 0 }).has("bush"), kinds({ stones: 0 }).has("crag")]).toEqual([true, true, false, false]);
  });
  test("the script sends what it makes towards the middle", () => {
    for (const p of [0, 1]) {
      const s = duel(size), b = s.commander(p)!, at = s.findPlacement("land_factory", b.x + 90, b.z)!, f = s.spawn("land_factory", p, at.x, at.z, 1), ai = new SkirmishAI(s, p, "normal"), { x, z } = s.map.starts[p]!;
      for (let i = 0; i < 40 && !f.rally; i++) { ai.tick(); s.step(); }
      expect([f.rally!.x - x, f.rally!.z - z].map((v) => Math.round(v))).toEqual([(world / 2 - x) * 0.3, (world / 2 - z) * 0.3].map((v) => Math.round(v)));
    }
  });
});
