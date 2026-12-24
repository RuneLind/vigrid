import { describe, expect, test } from "bun:test";
import { fight, read, verdict } from "../scripts/fights.ts";
import type { DefId } from "../src/sim/defs.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";

const SCRIPT = `${import.meta.dir}/../scripts/fights.ts`;
const stage = (seed: number) => { const sim = new Sim(seed, [{ name: "a" }, { name: "b" }]); return { sim, jarls: [0, 1].map((p) => sim.commander(p)!) }; };

describe("the test battles", () => {
  // on map 9 a commander stands where the armies meet
  for (const pair of ["heavy_tank:tank", "bastion+aa_tower:bomber", "fighter:bomber"]) test(`${pair}: the commanders are not in it`, () => {
    const { sim, jarls } = stage(9), step = sim.step.bind(sim), near = new Set<DefId>(), aimed = new Set<DefId>();
    sim.step = () => {
      step();
      for (const c of jarls) sim.near(c.x, c.z, 60, (u) => near.add(u.def.id));
      for (const u of sim.units) if (jarls.some((c) => c.id === u.target)) aimed.add(u.def.id);
    };
    const left = fight(sim, pair.split(":"), 2800)!;
    expect(jarls.map((c) => [c.hp, c.dead, c.lastHit])).toEqual(jarls.map((c) => [c.def.hp, false, -999]));
    expect([...aimed]).toEqual([]);
    expect(near.has("commander")).toBe(false); // nobody has to walk around one
    expect(left.some((metal) => metal > 0)).toBe(true);
  });

  test("a commander that is hurt all the same stops it", () => {
    const { sim, jarls } = stage(9), step = sim.step.bind(sim);
    sim.step = () => { step(); if (sim.tick === 5) (sim as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(jarls[1]!, 1, 0); };
    expect(() => fight(sim, ["tank", "tank"], 2800)).toThrow("commander");
  });
});

describe("what the script is asked for", () => {
  test("it refuses what makes no fight", () => {
    expect(() => read(["--maps", "80-41"])).toThrow("80-41");
    expect(() => read(["tank:tank", "0"])).toThrow("0 metal buys no tank");
    expect(() => read(["tank:tank", "3500", "100"])).toThrow("100 metal buys no tank");
    expect(() => read(["tank:tank+sniper", "500"])).toThrow("500 metal buys no sniper"); // half of it for each kind
    expect(() => read(["tank:commander", "3500"])).toThrow("not a pair");
    expect(() => read(["tank:nobody"])).toThrow("not a pair");
  });

  test("and takes the rest", () => {
    expect(read(["--maps", "7-7", "tank:tank+sniper", "600"])).toEqual({ names: ["tank:tank+sniper"], sizes: [600], from: 7, to: 7, full: false });
    const all = read([]);
    expect([all.names.length, all.sizes.length, all.from, all.to, all.full]).toEqual([4, 5, 1, 40, true]);
  });

  test("a refusal ends it with an error", () => {
    const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, SCRIPT, "tank:tank", "--maps", "9-8", "3500"]);
    expect([exitCode, stdout.toString()]).toEqual([1, ""]);
    expect(stderr.toString()).toContain("9-8");
  });
});

describe("the limits", () => {
  const say = (pair: string, won: number, lost: number, even: number, full = true) => verdict(pair, { won, lost, even, skipped: 0 }, full);

  test("a pair fails when it misses its limit, or when too few fights were decided", () => {
    expect(say("heavy_tank:tank", 60, 40, 100)).toMatchObject({ ok: true, text: expect.stringContaining("ok: at least 60%") });
    expect(say("heavy_tank:tank", 59, 41, 0)).toMatchObject({ ok: false, text: expect.stringContaining("MISSED: at least 60%") });
    expect(say("tank+sniper:tank", 46, 54, 0)).toMatchObject({ ok: false, text: expect.stringContaining("MISSED: at most 45%") });
    for (const [won, even] of [[1, 179], [99, 101], [0, 0]] as const) expect(say("heavy_tank:tank", won, 0, even)).toMatchObject({ ok: false, text: expect.stringContaining("FAILED: too few fights were decided") });
  });

  test("it says so when no limit is checked", () => {
    for (const { ok, text } of [say("tank:heavy_tank", 0, 9, 0), say("sniper+tank:heavy_tank", 0, 9, 0), say("heavy_tank:tank", 0, 9, 0, false)]) expect([ok, text.endsWith("No limit checked")]).toEqual([true, true]);
    expect(say("heavy_tank:tank", 9, 0, 0).text).not.toContain("No limit");
  });
});
