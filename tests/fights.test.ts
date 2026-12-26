import { describe, expect, spyOn, test } from "bun:test";
import { fight, read, uneven, verdict, sizesOf } from "../scripts/fights.ts";
import type { DefId } from "../src/sim/defs.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";

const SCRIPT = Bun.resolveSync("../scripts/fights.ts", import.meta.dir);
/** On the normal map, like the script itself: it looks for open land in the middle of that one. */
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

  test("aircraft fight until one side is gone", () => {
    for (const pair of [["fighter", "fighter"], ["heavy_fighter", "fighter"]]) for (const seed of [5, 9]) expect([pair, fight(stage(seed).sim, pair, 2800)!.filter((metal) => !metal).length]).toEqual([pair, 1]);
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
    expect(() => read(["heavy_tank:tank", "350"])).toThrow("heavy_tank costs 700 at 350 metal");
    expect(() => read(["tank:jotun"])).toThrow("jotun costs 5200 at 2800 metal");
    expect(() => read(["tank:jotun", "7000"])).toThrow("jotun costs 5200 at 7000 metal");
    expect(() => read(["tank:commander", "3500"])).toThrow("not a pair");
    expect(() => read(["tank:nobody"])).toThrow("not a pair");
    for (const parts of ["*0", "*", "*-1", "*1.5", "*2*2", "*x"]) expect(() => read([`tank${parts}:tank`])).toThrow("not a pair");
    expect(() => read(["tank*19+sniper*1:tank", "2800"])).toThrow("2800 metal buys no sniper in tank*19+sniper*1: its share is 140 and one costs 520");
  });

  test("and takes the rest", () => {
    expect(read(["--maps", "7-7", "tank:tank+sniper", "2800"])).toEqual({ names: ["tank:tank+sniper"], sizes: [2800], from: 7, to: 7, full: false });
    expect(read(["tank:heavy_tank+artillery"]).full).toBe(true); // at 3500 metal the second is 13% too dear
    const all = read([]);
    expect([all.names.length, all.sizes.length, all.from, all.to, all.full]).toEqual([13, 5, 1, 40, true]);
  });

  test("a size without a pair is fought by all the pairs it fits, so those with sizes of their own come along only at one of those", () => {
    const names = (...args: string[]) => read(args).names, all = names(), usual = all.filter((n) => !n.startsWith("fenrir"));
    expect(all.length - usual.length).toBe(2);
    for (const size of ["2800", "4200", "5600"]) expect(names(size)).toEqual(usual);
    for (const size of ["3500", "7000"]) expect(names(size)).toEqual(all);
    expect(names("3500", "4200")).toEqual(usual);
    expect(() => read(["fenrir:heavy_tank", "4200"])).toThrow("fenrir costs 3500 at 4200 metal"); // asked for by name
  });

  test("a pair with sizes of its own is fought at those, unless a size is named", () => {
    const all = read([]), own = read(["fenrir:heavy_tank"]), one = read(["fenrir:heavy_tank", "10500"]);
    expect([sizesOf("fenrir:heavy_tank", all), sizesOf("tank+sniper:tank", all), sizesOf("fenrir:heavy_tank", own), sizesOf("fenrir:heavy_tank", one)]).toEqual([[3500, 7000], [2800, 3500, 4200, 5600, 7000], [3500, 7000], [10500]]);
  });

  test("a kind has as many parts of the metal as it says, and one if it says nothing", () => {
    const army = (name: string, metal: number) => { const { sim } = stage(9); let n = ""; const step = sim.step.bind(sim); sim.step = () => { n ||= (["tank", "flak"] as const).map((id) => sim.units.filter((u) => u.owner === 0 && u.def.id === id).length).join(); step(); }; fight(sim, [name, "tank"], metal); return n; };
    // 220 metal for a Huskarl and 125 for a Skjold
    expect([army("tank*2+flak*1", 3000), army("tank*2+flak", 3000), army("tank+flak", 3000), army("tank*1+flak*1", 3000), army("tank*4+flak*4", 3000), army("tank*1+flak*3", 3000)]).toEqual(["9,8", "9,8", "7,12", "7,12", "7,12", "3,18"]);
  });

  test("a pair or a size that is named twice is fought once", () => {
    expect(read(["tank:raider", "3500", "tank:raider", "raider:tank", "3500", "2800"])).toMatchObject({ names: ["tank:raider", "raider:tank"], sizes: [3500, 2800] });
  });

  test("a refusal ends it with an error", () => {
    const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, SCRIPT, "tank:tank", "--maps", "9-8", "3500"]);
    expect([exitCode, stdout.toString()]).toEqual([1, ""]);
    expect(stderr.toString()).toContain("9-8");
  });
});

describe("the whole script", () => {
  let runs = 0;
  /** Runs it here, as if it had been started with these words. `child`: what its processes answer, and how they end. */
  const start = async (args: string[], child = { says: "", ends: 0 }) => {
    const { main } = Bun, { argv, exitCode } = process, said: string[] = [], log = spyOn(console, "log").mockImplementation((s) => { said.push(s); }), jobs: string[][] = [];
    const spawn = spyOn(Bun, "spawn").mockImplementation(((cmd: string[]) => { jobs.push(cmd.slice(2)); return { stdout: new Blob([child.says]).stream(), exited: Promise.resolve(child.ends) }; }) as never);
    try {
      Object.assign(Bun, { main: SCRIPT }); process.argv = [...argv.slice(0, 2), ...args]; process.exitCode = 0;
      const error = await import(`${SCRIPT}?${++runs}`).then(() => "", (e: Error) => e.message);
      return { said, jobs, error, code: process.exitCode };
    } finally { Object.assign(Bun, { main }); process.argv = argv; process.exitCode = exitCode ?? 0; log.mockRestore(); spawn.mockRestore(); }
  };

  test("a pair that misses its limit makes it fail, and one that meets it does not", async () => {
    for (const [won, lost, code] of [[2, 0, 0], [0, 2, 1]] as const) {
      const { said, jobs, ...end } = await start(["heavy_tank:tank", "--maps", "7-7"], { says: JSON.stringify({ won, lost, even: 0, skipped: 0 }), ends: 0 });
      expect([end, jobs.length, jobs[0], said.length, said[0]]).toEqual([{ error: "", code }, 5, ["--one", "heavy_tank:tank", "2800", "7", "7"], 1, expect.stringContaining(`${won * 5}-${lost * 5}, `)]);
    }
  });

  test("it says so when one army is clearly dearer", async () => {
    // 2860 against 2800, 3520 against 3500, 7040 against 7000
    expect(uneven("tank:heavy_tank", [2800, 3500, 7000])).toBe("");
    expect(uneven("raider:heavy_tank+artillery", [2800, 3500, 7000])).toBe(". Not of equal price: 3500 against 3940 at 3500");
    expect(uneven("heavy_tank+artillery:raider", [2800, 3500, 7000])).toBe(". Not of equal price: 3940 against 3500 at 3500");
    // 5% is not yet shown, and it is counted from the cheaper one: 5620 is 5.05% more than 5350, but 5350 only 4.8% less than 5620
    expect(uneven("heavy_tank:artillery+sniper", [2800])).toBe("");
    expect(uneven("artillery+tank:flak+sniper", [5600])).toBe(". Not of equal price: 5620 against 5350 at 5600");
    expect(uneven("flak+sniper:artillery+tank", [5600])).toBe(". Not of equal price: 5350 against 5620 at 5600");
    expect(uneven("tank+sniper:tank+artillery", [2800, 3500, 4200])).toBe(". Not of equal price: 2880 against 2700 at 2800, 3320 against 3600 at 3500");
    const says = JSON.stringify({ won: 2, lost: 0, even: 0, skipped: 0 });
    expect((await start(["raider:heavy_tank+artillery", "3500"], { says, ends: 0 })).said[0]).toEndWith("Not of equal price: 3500 against 3940 at 3500");
    expect((await start(["heavy_tank:tank", "3500"], { says, ends: 0 })).said[0]).toEndWith("No room on 0 of 40 maps");
  });

  test("so does a process that stops, whatever it has said", async () => {
    const { said, error } = await start(["heavy_tank:tank"], { says: '{"won":2,"lost":0,"even":0,"skipped":0}', ends: 1 });
    expect([said, error]).toEqual([[], "heavy_tank:tank at 2800 metal stopped"]);
  });

  test("on each map each army has both sides once, and what it wins there counts for it", async () => {
    const tally = async (pair: string) => JSON.parse((await start(["--one", pair, "2800", "9", "9"])).said[0]!);
    expect(await tally("tank:tank")).toEqual({ won: 1, lost: 1, even: 0, skipped: 0 }); // the same side wins twice, with either army
    expect(await tally("heavy_tank:tank")).toEqual({ won: 2, lost: 0, even: 0, skipped: 0 });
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
