import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { buildBrief } from "../src/llm/brief.ts";
import { LlmCommander } from "../src/llm/commander.ts";
import { parsePlace, sectorCenter, sectorOf } from "../src/llm/places.ts";
import { type LlmReply, parseReply } from "../src/llm/schema.ts";
import { CELL, DEFS, DEF_IDS, SIZES, type DefId } from "../src/sim/defs.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";
import { apiProvider, cliProvider } from "../server/providers.ts";

/** Where a metal spot lies in the middle of a sector. */
const IN_THE_MIDDLE = [["normal", 2, "F7"], ["large", 5, "F7"]] as const;
/** The places and numbers in the tests are those of normal map 7. */
const duel = () => new Sim(7, [{ name: "A" }, { name: "B" }]);

describe("places", () => {
  test.each(["normal", "large"] as const)("sectors, spots, ids and coordinates on a %s map", (name) => {
    const s = new Sim(7, [{ name: "A" }, { name: "B" }], name), { size } = s.map, edge = size.world - 1;
    expect(sectorOf(0, 0, size)).toBe("A1"); expect(sectorOf(edge, edge, size)).toBe("P16");
    for (const n of ["A1", "f7", "P16"]) { const c = sectorCenter(n, size)!; expect(sectorOf(c.x, c.z, size)).toBe(n.toUpperCase()); }
    expect(sectorCenter("Q3", size)).toBeNull(); expect(sectorCenter("A17", size)).toBeNull();
    expect(parsePlace(s, 0, "m3")).toEqual({ x: s.map.spots[2]!.x, z: s.map.spots[2]!.z });
    expect(parsePlace(s, 0, "840, 1200")).toEqual({ x: 840, z: 1200 });
    expect(parsePlace(s, 0, "nowhere")).toBeNull();
    expect(parsePlace(s, 0, `#${s.commander(0)!.id}`)).not.toBeNull();
    expect(parsePlace(s, 0, `#${s.commander(1)!.id}`)).toBeNull(); // hidden in the fog
  });

  test("a capital M is a sector, a small m a metal spot, as in the report", () => {
    const s = duel(), spots = s.map.spots.length;
    expect(spots).toBeGreaterThan(16);
    for (let n = 1; n <= 16; n++) {
      expect(parsePlace(s, 0, `M${n}`)).toEqual(sectorCenter(`M${n}`, SIZES.normal));
      expect(parsePlace(s, 0, `m${n}`)).toEqual({ x: s.map.spots[n - 1]!.x, z: s.map.spots[n - 1]!.z });
    }
    // no row 17, so this can only be the spot
    expect(parsePlace(s, 0, "M17")).toEqual({ x: s.map.spots[16]!.x, z: s.map.spots[16]!.z });
    expect(parsePlace(s, 0, `m${spots + 1}`)).toBeNull();
    const c = new LlmCommander(s, 0), b = s.commander(0)!, m7 = sectorCenter("M7", SIZES.normal)!;
    c.execute({ plan: "", orders: [{ do: "move", who: `#${b.id}`, where: "M7" }] });
    expect(b.orders).toMatchObject([{ t: "move", ...m7 }]);
    expect(buildBrief(s, 0, "")).toContain("M7 is a sector, m7 a metal spot");
  });
});

describe("report", () => {
  test("never mentions an enemy the side cannot see", () => {
    const s = duel(), c = new LlmCommander(s, 0), foe = s.commander(1)!;
    s.spawn("jotun", 1, foe.x + 40, foe.z, 1);
    for (let i = 0; i < 8; i++) s.step();
    const r = c.report();
    expect(r).toContain("ENEMY UNITS IN SIGHT none");
    expect(r).toContain("KNOWN ENEMY STRUCTURES none");
    expect(r).not.toContain("jotun"); expect(r).not.toContain(`#${foe.id}`);
    // an enemy extractor out of sight must not show through the list of free spots either
    const spot = s.map.spots.find((p) => Math.hypot(p.x - foe.x, p.z - foe.z) < 200)!;
    s.issue(1, { c: "order", units: [foe.id], order: { t: "build", def: "mex", x: spot.x, z: spot.z } });
    for (let i = 0; i < 300; i++) s.step();
    expect(s.spotOwner(spot.id)).toBe(1);
    expect(s.map.spots.filter((p) => s.spotOwner(p.id) === undefined).length).toBeLessThan(s.map.spots.length);
    expect(c.report()).toContain("ENEMY UNITS IN SIGHT none");
  });

  test("names the giants it sees and the enemy commander one by one, and of the rest only how many there are", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, foe = s.commander(1)!, side = b.x < 1000 ? 1 : -1;
    foe.x = b.x + side * 60; foe.z = b.z;
    const [jotun, fenrir] = (["jotun", "fenrir", "tank", "heavy_tank", "forge"] as const).map((id, i) => s.spawn(id, 1, b.x + side * 80, b.z + 20 * i, 1)) as [Unit, Unit];
    s["updateFog"]();
    const line = c.report().split("\n").find((l) => l.startsWith("ENEMY UNITS IN SIGHT"))!;
    expect(line.match(/\[[^\]]+\]/g)!.sort()).toEqual([`[commander #${foe.id} hp 100%]`, `[fenrir #${fenrir.id} hp 100%]`, `[jotun #${jotun.id} hp 100%]`]);
  });

  test("lists its own extractors by spot, with their level and how far an upgrade has come", () => {
    const s = duel(), c = new LlmCommander(s, 0), line = () => c.report().split("\n").find((l) => l.startsWith("EXTRACTORS")), put = (i: number, def: "mex" | "mex_2", owner = 0, done = 1) => { const p = s.map.spots[i]!, u = s.spawn(def, owner, p.x, p.z, done); s["spotTaken"].set(p.id, u.id); return u; };
    expect(line()).toBeUndefined();
    const all = [put(4, "mex"), put(1, "mex_2"), put(7, "mex"), put(2, "mex"), put(3, "mex", 0, 0.3)] as [Unit, Unit, Unit, Unit, Unit]; put(9, "mex_2", 1);
    all[0].making = { def: "mex_2", progress: 0.5 }; all[3].queue = [{ def: "mex_2", n: 1 }];
    const id = (i: number) => `#${all[i]!.id}`;
    expect(line()).toBe(`EXTRACTORS m5 ${id(0)} mex becoming mex_2 50%, m2 ${id(1)} mex_2, m8 ${id(2)} mex, m3 ${id(3)} mex with mex_2 on order, m4 ${id(4)} mex under construction 30%`);
    // they are no factories, and their spots are not free
    const r = c.report().split("\n"), free = r.find((l) => l.startsWith("METAL SPOTS NOT TAKEN"))!;
    expect(r).toContain("FACTORIES none"); expect(r.find((l) => l.startsWith("STRUCTURES"))).toBe("STRUCTURES 3 mex, 1 mex_2");
    for (const m of ["m2", "m3", "m4", "m5", "m8"]) expect(`${free},`).not.toMatch(new RegExp(`[ ]${m} `));
  });

  test("lists every builder but the commander, and says which is a Sindre", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, line = () => c.report().split("\n").find((l) => l.startsWith("ENGINEERS")), put = (id: DefId, dx: number, done = 1) => s.spawn(id, 0, b.x + dx, b.z, done);
    const e = put("engineer", 30), at = sectorOf(e.x, e.z, SIZES.normal);
    expect(line()).toBe(`ENGINEERS #${e.id} ${at} IDLE`);
    const two = put("engineer_2", 30); put("tank", 30); s.spawn("engineer_2", 1, e.x, e.z, 1);
    expect(line()).toBe(`ENGINEERS #${e.id} ${at} IDLE; #${two.id} engineer_2 ${at} IDLE`);
    s.issue(0, { c: "order", units: [two.id], order: { t: "build", def: "fusion", ...s.findPlacement("fusion", b.x, b.z + 60)! } }); e.dead = true;
    expect(line()).toMatch(new RegExp(`^ENGINEERS #${two.id} engineer_2 ${at} building fusion at `));
  });

  test("tells when a Sindre is attacked, or lost with an unfinished Forge behind it", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, two = s.spawn("engineer_2", 0, b.x + 40, b.z, 1);
    const at = s.findPlacement("forge", b.x + 80, b.z + 80)!; s.issue(0, { c: "order", units: [two.id], order: { t: "build", def: "forge", ...at } });
    s.issue(0, { c: "order", units: [b.id], order: { t: "move", x: b.x - 300 * Math.sign(b.x - SIZES.normal.world / 2), z: b.z } }); // or he would go on with it
    for (let i = 0; i < 100; i++) s.step();
    s["hurt"](two, 10, 1); expect(c.report()).toContain("engineer_2 under attack in ");
    s.step(); s["hurt"](two, 1e6, 1); for (let i = 0; i < 80; i++) s.step();
    const r = c.report(), site = s.units.find((u) => u.def.id === "forge")!;
    expect(r).toContain("lost engineer_2 in "); expect(r).toContain(`ABANDONED SITES #${site.id} forge `);
  });

  test("the brief stays the same through a match, so it can be cached", () => {
    const s = duel(), a = buildBrief(s, 0, "rush");
    for (let i = 0; i < 100; i++) s.step();
    expect(buildBrief(s, 0, "rush")).toBe(a);
    expect(a).toContain("rush");
  });

  test("the brief says what each factory makes, and how one is upgraded", () => {
    const a = buildBrief(duel(), 0, "");
    expect(a).toContain("land_factory_2 makes: engineer, scout, raider, tank, artillery, flak, heavy_tank, sniper, engineer_2, heavy_flak.");
    expect(a).toContain("land_factory makes: engineer, scout, raider, tank, artillery, flak.");
    expect(a).toContain("one for every 3 or 4 of their aircraft, and at least one. flak for the same metal does much worse. If they have ground units too, make the rest of the army heavy_tank"); expect(a).toContain("Only a land_factory_2 makes it: until you have one, make flak.");
    expect(a).toContain("forge makes: jotun, fenrir."); expect(a).toContain("4 aa_tower beside a bastion stop them. Against tanks, bomber does more for the same metal. For the same metal, one or two fenrir beat heavy_tank, but lose to laser_tower, and to sniper behind tanks or heavy_tank. One or two jotun beat all of those. bomber beats both giants. Units fire");
    expect(a).toContain("Builders (commander, engineer, engineer_2) can build: mex, solar, land_factory, air_factory, laser_tower, aa_tower, radar, silo, fabricator. Only an engineer_2 can start: bastion, fusion, forge. Any builder can assist one that has begun. An engineer_2 builds 3 times as fast as an engineer.\n");
    expect(a).toContain("One engineer_2 is enough for bastions, a fusion and a forge. Unless you want bastions sooner, it is of little use before about 40 M/s. A fusion costs 2200 M and 9000 E, and gives as much as 22 solars.");
    expect(a).toContain("air_factory makes: fighter, bomber."); expect(a).toContain("air_factory_2 makes: fighter, bomber, heavy_fighter, heavy_bomber.");
    expect(a).toContain('A finished air_factory becomes an air_factory_2 with {"do":"produce","who":"#31","what":"air_factory_2"}.');
    expect(a.split("\n").find((l) => l.startsWith("- heavy_bomber: "))).toEndWith("dps 229 vs ground, but only 38 vs units and commanders");
    expect(a.match(/but only \d+ vs units/g)!.length).toBe(1);
    expect(a).toContain('A finished land_factory becomes a land_factory_2 with {"do":"produce","who":"#31","what":"land_factory_2"}.');
    for (const id of ["land_factory_2", "heavy_tank", "sniper"]) expect(a).toContain(`- ${id}: `);
    expect(a).toContain("only as much as your storage has room for: usually most of the energy of an extractor's upgrade, and less than half of a factory's."); // what a cancelled upgrade gives back
    expect(a).toContain('who="#5,m17"'); expect(a).toContain("Without who, count is how many buildings");
    expect(a).toContain('A finished mex becomes a mex_2 with {"do":"produce","who":"#31","what":"mex_2"}.');
    expect(a).toContain("The line EXTRACTORS in the report has both."); expect(a).toContain("It costs 700 M and 6000 E and stops that factory for 45 seconds, less if assisted."); expect(a).toContain("Upgrading extractors paid from an income of about 25 M/s,"); expect(a).toContain("an extractor goes on mining"); expect(a).toContain("An extractor upgrade costs 260 M and earns it back in about 87 seconds."); expect(a).not.toContain("mex makes:"); expect(a).not.toContain("mex_2 makes:");
  });
});

/** What was measured: a plant and then a Forge begun by this rule cost no matches. That an early plant alone costs any was not. */
test("the brief says when a fusion plant and a Forge cost no matches, with the numbers the script plays by, and no more than that", () => {
  const a = buildBrief(duel(), 0, "");
  expect(a).toContain("A fusion and then a forge cost no matches when each was begun above 45 M/s with 700 M in store, or above 90 M/s whatever was in store. Begun with little in store, or with the forge first, they did. One jotun takes 52000 E, one fenrir 35000 E.");
  expect(a).not.toContain("begun earlier");
});

test("a Sindre's line says how much faster it builds than a Brokk, as the table has it", () => {
  const { role, build } = DEFS.engineer_2, said = /\bbuilds (two|three|four) times as fast as the small builder\b/.exec(role)?.[1] ?? role;
  expect(said).toBe(["two", "three", "four"][build!.power / DEFS.engineer.build!.power - 2]!);
});

describe("the brief against the game", () => {
  const brief = buildBrief(duel(), 0, "");

  test("focus: it takes a building the side only remembers, not one that is gone, and the brief says both", () => {
    const line = brief.split("\n").find((l) => l.startsWith("- focus: "))!.split(" overcharge: ")[0]!;
    /** A bastion far from everybody that was seen once, and two Fafnirs told to focus it. */
    const send = (gone: boolean) => {
      const s = duel(), c = new LlmCommander(s, 0), at = { x: 1024, z: 1024 }, v = s.spawn("bastion", 1, at.x, at.z, 1), scout = s.spawn("scout", 0, at.x + 60, at.z, 1), team = [0, 40].map((d) => s.spawn("heavy_bomber", 0, at.x + 600, at.z + d, 1));
      for (let i = 0; i < 10; i++) s.step();
      scout.dead = true;
      for (let i = 0; i < 10; i++) s.step();
      if (gone) v.dead = true;
      expect(s.detects(0, v)).toBe(false);
      expect(c.report().split("\n").find((l) => l.startsWith("KNOWN ENEMY STRUCTURES "))).toContain(`bastion #${v.id} `); // also when it is gone: nobody has looked
      c.execute(parseReply(JSON.stringify({ plan: "", orders: [{ do: "focus", who: "reserve", what: `#${v.id}` }] })));
      const failed = [...c.failed];
      for (let i = 0; i < 300 && !v.dead; i++) s.step();
      return { failed, broke: v.dead && team.every((u) => !u.dead) };
    };
    expect(send(false)).toEqual({ failed: [], broke: true });
    expect(line).toMatch(/KNOWN ENEMY STRUCTURES.*(not|out of|without).*(see|sight)/);
    expect(send(true).failed).toEqual([expect.stringContaining("no such enemy in sight")]);
    expect(line).toMatch(/(fails|refused).*gone/);
  });

  test("the energy it says a spent metal needs is what a factory at work takes, for ground units and for aircraft", () => {
    const rule = /each 1 M\/s you spend[^.]*\./.exec(brief)![0], ground = Number(/(\d+) E\/s/.exec(rule)![1]), air = Number(/aircraft[^\d]*(\d+) E\/s/.exec(rule)?.[1] ?? ground);
    /** Metal and energy per second that a factory asks for while it makes one of these. */
    const takes = (factory: DefId, id: DefId) => {
      const s = duel(), p = s.players[0]!, f = s.spawn(factory, 0, 1024, 1024, 1), sum = { m: 0, e: 0 };
      s.issue(0, { c: "produce", factory: f.id, def: id, count: 1 });
      s.step(); s.step();
      for (let i = 0; i < 20; i++) { p.metal = p.capM; p.energy = p.capE; s.step(); sum.m += p.useM / 20; sum.e += p.useE / 20; }
      return sum;
    };
    for (const factory of ["land_factory_2", "air_factory_2"] as const) for (const id of DEFS[factory].build!.options) {
      const { m, e } = takes(factory, id), said = DEFS[id].cls === "air" ? air : ground;
      expect(m).toBeGreaterThan(0);
      expect([id, Math.abs((said * m) / e - 1) < 0.15 ? "right" : `${Math.round(said * m)} E/s said, ${Math.round(e)} taken`]).toEqual([id, "right"]);
    }
    const all = DEFS.air_factory_2.build!.options.map((id) => takes("air_factory_2", id)), at = /air_factory_2 at work takes about (\d+) M\/s and (\d+) E\/s/.exec(brief);
    for (const { m, e } of all) { expect(Math.abs(Number(at?.[1]) / m - 1)).toBeLessThan(0.1); expect(Math.abs(Number(at?.[2]) / e - 1)).toBeLessThan(0.1); }
  });

  test.each(["land_factory", "air_factory"] as const)("an upgraded %s is done sooner with a builder helping, and the brief says so", (id) => {
    const up = `${id}_2` as const, takes = (help: boolean) => {
      const s = duel(), c = new LlmCommander(s, 0), p = s.players[0]!, b = s.commander(0)!, at = s.findPlacement(id, b.x + 90, b.z)!, f = s.spawn(id, 0, at.x, at.z, 1), e = s.spawn("engineer", 0, at.x, at.z + 50, 1);
      c.execute(parseReply(JSON.stringify({ plan: "", orders: [{ do: "produce", who: `#${f.id}`, what: up }, ...(help ? [{ do: "assist", who: `#${e.id}`, what: `#${f.id}` }] : [])] })));
      expect(c.failed).toEqual([]);
      while (f.def.id !== up && s.time < 60) { p.metal = p.capM; p.energy = p.capE; s.step(); }
      return s.time;
    };
    const alone = takes(false), said = new RegExp(`[Uu]pgrading an? ${id}\\b.*?stops that factory for (\\d+) seconds([^.;]*)`).exec(brief)!;
    expect(Math.abs(alone - Number(said[1]))).toBeLessThan(1); expect(takes(true)).toBeLessThan(alone * 0.9);
    expect(said[2]).toMatch(/less .*(assist|help)/);
  });

  test("a heavy_bomber on its way with attack chooses its target as the brief says", () => {
    const s = duel(), c = new LlmCommander(s, 0), at = sectorCenter("H8", SIZES.normal)!, v = s.spawn("land_factory", 1, at.x, at.z, 1), tank = s.spawn("tank", 1, at.x + 70, at.z, 1);
    for (const d of [0, 40]) s.spawn("heavy_bomber", 0, at.x + 500, at.z + d, 1);
    c.execute(parseReply(JSON.stringify({ plan: "", orders: [{ do: "attack", who: "reserve", where: "H8" }] })));
    for (let i = 0; i < 300 && !v.dead; i++) s.step();
    expect({ factory: v.dead, tank: tank.hp }).toEqual({ factory: true, tank: tank.def.hp });
    expect(brief.split("\n").find((l) => l.startsWith("Raiders are"))).toMatch(/Unless told to focus, heavy_bomber chooses buildings before units\./);
  });
});

describe("orders", () => {
  test("a full turn: build, produce, squads, attack, and complaints about bad orders", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, near = (x: number, z: number) => s.findPlacement("solar", x, z)!;
    const f = s.spawn("land_factory", 0, ...(Object.values(s.findPlacement("land_factory", b.x + 90, b.z)!) as [number, number]), 1);
    const tanks = Array.from({ length: 4 }, (_, i) => s.spawn("tank", 0, near(b.x, b.z).x + i * 18, near(b.x, b.z).z, 1));
    s.step();
    const ok = c.execute({
      plan: "test", orders: [
        { do: "build", who: "idle", what: "Solar", where: "home", count: 2 },
        { do: "build", who: `#${b.id}`, what: "mex", where: "m1" },
        { do: "produce", who: `#${f.id}`, what: "engineers", count: 2 },
        { do: "repeat", who: `#${f.id}`, what: "on" },
        { do: "squad", who: "reserve", what: "Alpha", count: 3 },
        { do: "attack", who: "alpha", where: "H8" },
        { do: "attack", who: "ghosts", where: "H8" },
        { do: "build", who: `#${b.id}`, what: "death_star", where: "home" },
        { do: "focus", who: "alpha", what: `#${s.commander(1)!.id}` },
      ],
    });
    expect(ok.length).toBe(6);
    expect(b.orders.map((o) => (o.t === "build" ? o.def : o.t))).toEqual(["solar", "solar", "mex"]);
    expect(f.queue).toEqual([{ def: "engineer", n: 2 }]); expect(f.repeat).toBe(true);
    expect(tanks.filter((t) => t.orders[0]?.t === "attackMove").length).toBe(3);
    const r = c.report();
    expect(r).toContain("- alpha: 3 tank"); expect(r).toContain("- reserve: 1 tank");
    const failed = r.split("\n").find((l) => l.startsWith("ORDERS THAT FAILED"))!;
    expect(failed).toContain("ghosts"); expect(failed).toContain("death_star"); expect(failed).toContain("no such enemy in sight");
    expect(c.report()).not.toContain("ORDERS THAT FAILED"); // told once
  });

  test("a model can upgrade a factory, once each, and call it off", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, [f, g] = [90, -90].map((dx) => { const at = s.findPlacement("land_factory", b.x + dx, b.z)!; return s.spawn("land_factory", 0, at.x, at.z, 1); }) as [Unit, Unit];
    const say = (o: Omit<LlmReply["orders"][number], "do"> & { do: string }) => c.execute({ plan: "", orders: [o] } as LlmReply).length, failed = () => c.report().split("\n").find((l) => l.startsWith("ORDERS THAT FAILED")) ?? "";
    expect(say({ do: "produce", what: "land_factory_2", who: `#${f.id}` })).toBe(1);
    expect(f.queue).toEqual([{ def: "land_factory_2", n: 1 }]);
    expect(say({ do: "produce", what: "land_factory_2", who: `#${f.id}` })).toBe(0); expect(failed()).toContain("already on order");
    expect(say({ do: "produce", what: "Land factory 2" })).toBe(1); // no factory named: one that does not have it on order
    expect(g.queue).toEqual([{ def: "land_factory_2", n: 1 }]);
    expect(say({ do: "cancel", what: "land_factory_2", who: `#${f.id}` })).toBe(1); expect(f.queue).toEqual([]);
    expect(say({ do: "cancel", what: "land_factory_2" })).toBe(1); expect(g.queue).toEqual([]);
    expect(say({ do: "build", who: `#${b.id}`, what: "land_factory_2", where: "home" })).toBe(0); expect(failed()).toContain("produce");
  });

  test("a model can upgrade extractors: one by its id, several at once, and without an id one that has it not on order", () => {
    const s = duel(), c = new LlmCommander(s, 0), all = [2, 4, 0, 16].map((i) => { const p = s.map.spots[i]!, u = s.spawn("mex", 0, p.x, p.z, 1); s["spotTaken"].set(p.id, u.id); return u; }) as [Unit, Unit, Unit, Unit]; // nearest home first
    const say = (o: "produce" | "cancel", who?: string) => { c.report(); const n = c.execute(parseReply(JSON.stringify({ plan: "", orders: [{ do: o, what: "mex_2", who }] }))).length; return [n, all.map((u) => u.queue.length + +!!u.making).join(""), ...c.failed.map((m) => m.slice(m.indexOf(": ") + 2))]; }, id = (i: number) => `#${all[i]!.id}`;
    expect(say("produce", id(1))).toEqual([1, "0100"]);
    expect(say("produce", id(1))).toEqual([0, "0100", `refused by ${id(1)}: mex_2 is already on order there`]);
    expect(say("produce", `${id(1)},${id(3)}`)).toEqual([1, "0101", `taken by ${id(3)}, refused by ${id(1)}: mex_2 is already on order there`]);
    expect(say("produce")).toEqual([1, "1101"]); expect(say("produce")).toEqual([1, "1111"]);
    expect(say("cancel", `${id(0)} ${id(2)}`)).toEqual([1, "0101"]); expect(say("cancel")).toEqual([1, "0001"]);
    s.step(); expect(all[3].making?.def).toBe("mex_2");
    all[0].def = DEFS.mex_2; all[2].progress = 0.5;
    expect(say("produce", `${id(0)},${id(2)}`)).toEqual([0, "0001", `refused by ${id(0)}: already a mex_2, refused by ${id(2)}: still being built`]);
    for (const u of all) u.def = DEFS.mex_2;
    expect(say("produce")).toEqual([0, "0001", "no finished mex to upgrade to mex_2"]);
    const b = s.commander(0)!;
    c.report(); c.execute({ plan: "", orders: [{ do: "build", who: `#${b.id}`, what: "mex", where: "m1" }, { do: "build", who: `#${b.id}`, what: "mex_2", where: "m9" }] });
    expect(c.failed.map((m) => m.slice(m.indexOf(": ") + 2))).toEqual(["m1 already has your extractor", "mex_2 is an upgrade: tell a mex to produce it"]);
  });

  describe("upgrades of extractors", () => {
    /** Extractors of side 0 on m1, m2, m3 and m5, one of the enemy on m9, and none on m4. */
    const field = () => {
      const s = duel(), c = new LlmCommander(s, 0), put = (n: number, owner = 0) => { const p = s.map.spots[n - 1]!, u = s.spawn("mex", owner, p.x, p.z, 1); s["spotTaken"].set(p.id, u.id); return u; };
      const all = [1, 2, 3, 5].map((n) => put(n)), theirs = put(9, 1), id = (i: number) => `#${all[i]!.id}`;
      const say = (o: "produce" | "cancel", more: Partial<Record<"who" | "where" | "count" | "what", unknown>>) => { c.report(); const n = c.execute(parseReply(JSON.stringify({ plan: "", orders: [{ do: o, what: "mex_2", ...more }] }))).length; return [n, all.map((u) => u.queue.length + +!!u.making).join(""), ...c.failed.map((m) => m.slice(m.indexOf(": ") + 2))]; };
      const set = (has: string) => all.forEach((u, i) => { u.queue = has[i] === "1" ? [{ def: "mex_2", n: 1 }] : []; });
      const home = s.map.starts[0]!, near = all.map((u, i) => ({ i, d: Math.hypot(u.x - home.x, u.z - home.z) })).sort((a, b) => a.d - b.d).map((x) => x.i);
      const has = (...is: number[]) => all.map((_, i) => +is.includes(i)).join("");
      return { s, c, all, theirs, id, say, set, near, has };
    };

    test("a metal spot names the extractor on it, also several, and mixed with ids", () => {
      const { say, set, id, all } = field();
      for (const [more, has] of [
        [{ who: "m5" }, "0001"], [{ who: "m5,m2" }, "0101"], [{ who: ["m5", "m2"] }, "0101"], [{ who: `${id(2)}, m5` }, "0011"], [{ who: `m3 ${id(2)} mex` }, "0010"], [{ who: "extractors m2 and m5" }, "0101"],
        [{ who: String(all[1]!.id) }, "0100"], [{ who: `mex${id(1)}` }, "0100"], [{ where: "m5" }, "0001"], [{ who: " ", where: "m3, m5" }, "0011"], [{ where: id(2) }, "0010"], [{ who: "m5", where: id(3) }, "0001"],
      ] as const) {
        set("0000"); expect([more, ...say("produce", more)]).toEqual([more, 1, has]);
        set("1111"); expect([more, ...say("cancel", more)]).toEqual([more, 1, [...has].map((x) => 1 - +x).join("")]);
      }
    });

    test("a spot without your extractor is refused by its name, and an enemy there is not given away", () => {
      const { s, say, set, id, theirs, all } = field(), none = "you have no extractor there";
      expect(s.sees(0, theirs)).toBe(false);
      for (const o of ["produce", "cancel"] as const) {
        const has = o === "cancel" ? "1111" : "0000", but = (i: number) => [...has].map((x, k) => (k === i ? 1 - +x : x)).join("");
        set(has); expect(say(o, { who: "m4" })).toEqual([0, has, `refused by m4: ${none}`]);
        expect(say(o, { who: "m9" })).toEqual([0, has, `refused by m9: ${none}`]);
        expect(say(o, { where: "m9" })).toEqual([0, has, `refused by m9: ${none}`]);
        expect(say(o, { who: "m4,m5,m9" })).toEqual([1, but(3), `taken by m5, refused by m4, m9: ${none}`]);
      }
      set("0100"); expect(say("produce", { who: `m2, ${id(2)}` })).toEqual([1, "0110", `taken by ${id(2)}, refused by m2: mex_2 is already on order there`]);
      all[0]!.progress = 0.5; expect(say("produce", { who: "m1" })).toEqual([0, "0110", "refused by m1: still being built"]);
    });

    test("all of them, or none when the name is not understood", () => {
      const { say, set, all } = field();
      for (const who of ["all", "extractors", "All extractors", "all mex"]) {
        set("0100"); expect([who, ...say("produce", { who })]).toEqual([who, 1, "1111"]);
        set("0110"); expect([who, ...say("cancel", { who })]).toEqual([who, 1, "0000"]);
      }
      const no = "no extractor of yours has that name", sector = "that is a sector, metal spots are m1 to m20";
      for (const o of ["produce", "cancel"] as const) for (const [more, why] of [
        [{ who: "m99" }, `refused by m99: ${no}`], [{ who: "M5" }, `refused by M5: ${sector}`], [{ where: "F7" }, `refused by F7: ${sector}`],
      ] as const) { const has = o === "cancel" ? "1111" : "0000"; set(has); expect([more, ...say(o, more)]).toEqual([more, 0, has, why]); }
      set("0000"); expect(say("cancel", { who: "all" })).toEqual([0, "0000", "no finished mex has mex_2 on order"]);
      all[0]!.progress = 0.5; expect(say("produce", { who: "all" })).toEqual([1, "0111"]);
    });

    test("an upgrade that a named extractor does not have on order is not called off there", () => {
      const { say, set, id, all } = field(), no = "mex_2 is not on order there";
      expect(say("cancel", { who: "m5" })).toEqual([0, "0000", `refused by m5: ${no}`]);
      set("0010"); expect(say("cancel", { who: `m3, ${id(3)}, m1` })).toEqual([1, "0000", `taken by m3, refused by ${id(3)}, m1: ${no}`]);
      all[1]!.making = { def: "mex_2", progress: 0.5 }; expect(say("cancel", { where: "m2" })).toEqual([1, "0000"]); expect(say("cancel", { where: "m2" })).toEqual([0, "0000", `refused by m2: ${no}`]);
      all[1]!.def = DEFS.mex_2; expect(say("cancel", { who: "m2" })).toEqual([0, "0000", "refused by m2: already a mex_2"]);
    });

    const unread = (text: string) => `cannot read "${text}": write ids and metal spots, like "#5, m17", or "all"`, apart = '"who" and "where" do not agree: name the spots in "who" instead, like "#5, m17"';

    test("all of them with a place beside it upgrades nothing", () => {
      const { say, set } = field();
      for (const o of ["produce", "cancel"] as const) for (const who of ["extractors", "all"]) { const has = o === "cancel" ? "1111" : "0000"; set(has); expect([who, ...say(o, { who, where: "m5" })]).toEqual([who, 0, has, apart]); }
    });

    test("an exception upgrades nothing", () => {
      const { say, set } = field();
      for (const o of ["produce", "cancel"] as const) for (const who of ["extractors except m3", "extractors but not m3", "mex except m3"]) { const has = o === "cancel" ? "1111" : "0000"; set(has); expect([who, ...say(o, { who })]).toEqual([who, 0, has, unread(who)]); }
    });

    test("a number of extractors is no id", () => {
      const { say, set, all } = field(), n = all[1]!.id;
      for (const o of ["produce", "cancel"] as const) for (const who of [`${n} extractors`, `${n} mex`, `extractor ${n}`, `m3 mex, ${n}`]) { const has = o === "cancel" ? "1111" : "0000"; set(has); expect([who, ...say(o, { who })]).toEqual([who, 0, has, unread(who)]); }
    });

    test("every kind of name, in pairs, with every separator and with a type word before or after", () => {
      const { c, all, theirs, set, id } = field(); all[0]!.progress = 0.5;
      const kinds: [text: string, is: number | string][] = [
        ["m5", 3], [id(3), 3], [String(all[3]!.id), 3], ["m2", 1], [id(2), 2], [String(all[2]!.id), 2], ["m1", "still being built"], ["m4", "you have no extractor there"], ["M17", "you have no extractor there"], ["m9", "you have no extractor there"],
        ["m99", "no extractor of yours has that name"], ["#999", "not your factory"], [`#${theirs.id}`, "not your factory"], ["F7", "that is a sector, metal spots are m1 to m20"], ["M5", "that is a sector, metal spots are m1 to m20"],
      ];
      const words: ((a: string, b: string, sep: string) => string)[] = [(a, b, x) => a + x + b, ...["mex", "Extractors"].flatMap((w) => [(a: string, b: string, x: string) => `${w} ${a}${x}${b}`, (a: string, b: string, x: string) => `${a}${x}${b} ${w}`, (a: string, b: string, x: string) => `${a} ${w}${x}${b}`, (a: string, b: string, x: string) => `${a}${x}${w} ${b}`]), (a, b, x) => `mex_2 ${a}${x}extractor ${b}`, (a, b, x) => `${a} mex_2${x}${b} extractor`];
      const bare = (t: string) => +/^\d/.test(t); let taken = 0, whole = 0;
      for (const field of ["who", "where"] as const) for (const [a, isA] of kinds) for (const [b, isB] of kinds) for (const sep of [",", ", ", " ", " and ", ", and ", " AND ", "&", " + ", ";", "/"]) for (const [i, put] of words.entries()) {
        const text = put(a, b, sep), o = (a.length + i) % 2 ? "produce" : "cancel", off = +(o === "cancel"), numbers = bare(a) + bare(b);
        const read = i ? !numbers : field === "who" || numbers < 2, takes = (k: number) => read && (isA === k || isB === k);
        set(off ? "1111" : "0000"); c.report(); c.execute({ plan: "", orders: [{ do: o, what: "mex_2", [field]: text }] });
        const failed = c.report().split("\n").find((l) => l.startsWith("ORDERS THAT FAILED")) ?? "", has = all.map((u) => u.queue.length).join(""), want = all.map((_, k) => +takes(k) ^ off).join("");
        const says = !read ? failed.includes(unread(text)) : ([[a, isA], [b, isB]] as const).every(([t, is]) => typeof is === "number" || (failed.includes(t) && failed.includes(is))) && !!failed === (typeof isA === "string" || typeof isB === "string");
        if (has !== want || !says) expect([field, o, text, has, failed]).toEqual([field, o, text, want, ""]);
        if (read) taken++; else whole++;
      }
      expect([taken, whole]).toEqual([2 * 10 * 15 * 15 + 10 * 2 * 10 * 13 * 13 - 10 * 4, 2 * 10 * 10 * (15 * 15 - 13 * 13) + 10 * 4]);
    });

    test("who beside where, each empty, home, all, a list or neither", () => {
      const { say, set, id, near, has } = field(), one = has(near[0]!), all = "1111", no = "0000", xy = "840,1200";
      const wheres = [undefined, " ", "home", "all", "m5", id(3), `${id(3)} and m2`, "m3", "m4", "F7", xy, "foo"];
      for (const [who, ...row] of [
        [undefined, one, one, one, all, "0001", "0001", "0101", "0010", no, no, no, no],
        ["", one, one, one, all, "0001", "0001", "0101", "0010", no, no, no, no],
        ["home", ...wheres.map(() => no)],
        ["all", all, all, all, ...Array(9).fill(no)], ["Extractors", all, all, all, ...Array(9).fill(no)],
        ["m5", "0001", "0001", "0001", no, "0001", "0001", no, no, no, no, no, no],
        [`m2, ${id(3)}`, "0101", "0101", "0101", no, "0101", "0101", "0101", no, no, no, no, no],
        ["m4", ...wheres.map(() => no)], ["foo", ...wheres.map(() => no)],
      ] as (string | undefined)[][]) wheres.forEach((where, i) => {
        set(no); const [n, got, ...failed] = say("produce", { who, where });
        expect([who, where, got, n, failed.length]).toEqual([who, where, row[i], +(row[i] !== no), +(row[i] === no)]);
      });
      expect(say("produce", { who: "m2", where: "m5" })).toEqual([0, no, apart]); expect(say("produce", { who: "m2", where: "all" })).toEqual([0, no, apart]); expect(say("produce", { who: "m4", where: "m4" })).toEqual([0, no, "refused by m4: you have no extractor there"]);
    });

    test("anything else upgrades nothing, and the next report says so", () => {
      const { c, all, say, set, id } = field(), [x, y] = [all[0]!.id, all[1]!.id];
      for (const text of [
        "all but m3", "all except m3", "all, not m3", "not m3", "every mex but m3", "m1-m5", "m1-5", "m1 to m5", "m1..m3", `${id(0)}-${id(2)}`, "two extractors", "both", "m3 or m5", "the nearest", "army", "idle", "none", "none m3", "*", "?", "mex", "mex_2", "extractor", "all m3", "all all", "all mex m3",
        "m3 m99 foo", "m3 foo", "foo m3", "m3,", ",m3", "m3 and", "m3m5", "m3 mex mex", "mex, m3", "m 3", "m3.", `# ${x}`, `${id(0)}${id(1)}`, `-${x}`, "-1", `${x}.5`, `(${x}, ${y})`, "840.5, 1200", "[m3]", '["m3"]', "m3 first", "m3 at F7", "F-7", "home m3", "enemy base", "m3 mex with land_factory_2 on order", "m3 45%", `mexm3 ${id(1)}`, "F17", "m3:m5", "m3|m5",
      ]) for (const o of ["produce", "cancel"] as const) for (const field of ["who", "where"] as const) {
        const has = o === "cancel" ? "1111" : "0000"; set(has); expect([text, ...say(o, { [field]: text, count: 2 })]).toEqual([text, 0, has, unread(text)]);
        expect(c.report()).toContain(unread(text));
      }
    });

    test("a long text is read at once", () => {
      const { say } = field();
      for (const one of ["m3 ", "m3 mex ", "mex m3 and ", "m3 mex, ", "m3 mex becoming mex_2 45%, "]) {
        const list = one.repeat(300), t = performance.now(), bad = say("produce", { who: `${list}!` })[1]; expect([one, bad, performance.now() - t < 500]).toEqual([one, "0000", true]);
        expect([one, say("produce", { who: `${list} m3` })[1], say("cancel", { who: "m3" })[1]]).toEqual([one, "0010", "0000"]);
      }
    });

    test("the line in the report is itself such a list", () => {
      const { c, all, say, set } = field(), line = () => c.report().split("\n").find((l) => l.startsWith("EXTRACTORS"))!;
      expect(say("produce", { who: line() })).toEqual([1, "1111"]);
      set("0110"); all[0]!.progress = 0.3; all[1]!.queue = []; all[1]!.making = { def: "mex_2", progress: 0.45 };
      const who = line(); expect(who).toMatch(/under construction 30%.*becoming mex_2 45%.*with mex_2 on order/);
      expect(say("cancel", { who })).toEqual([1, "0000", expect.stringContaining("still being built")]);
      set("0010"); all[0]!.progress = 1; expect(say("cancel", { who: `m3 ${"#" + all[2]!.id} mex with mex_2 on order` })).toEqual([1, "0000"]);
    });

    test("without a name the count is how many take it, nearest home first", () => {
      const { say, set, near, has, id } = field(), [a, b, c, d] = near as [number, number, number, number];
      expect(near).not.toEqual([0, 1, 2, 3]);
      expect(say("produce", { count: 3 })).toEqual([1, has(a, b, c)]);
      set("0000"); expect(say("produce", {})).toEqual([1, has(a)]); expect(say("produce", { where: "home" })).toEqual([1, has(a, b)]);
      expect(say("produce", { count: 3 })).toEqual([1, "1111", `taken by only 2 of 3: ${id(c)}, ${id(d)}`]);
      expect(say("cancel", { count: 2 })).toEqual([1, has(c, d)]); expect(say("cancel", {})).toEqual([1, has(d)]);
      expect(say("cancel", { count: 3 })).toEqual([1, "0000", `taken by only 1 of 3: ${id(d)}`]);
      expect(say("cancel", { count: 3 })).toEqual([0, "0000", "no finished mex has mex_2 on order"]);
    });
  });

  test("without a name the count is how many land factories take the upgrade, nearest home first", () => {
    const s = duel(), c = new LlmCommander(s, 0), h = s.map.starts[0]!, [far, near, mid] = [400, 90, 200].map((x) => s.spawn("land_factory", 0, h.x + x, h.z, 1)) as [Unit, Unit, Unit], up = "land_factory_2";
    const say = (o: "produce" | "cancel", count?: number, who?: string) => { c.report(); const n = c.execute({ plan: "", orders: [{ do: o, what: up, count, who }] }).length; return [n, [near, mid, far].map((f) => f.queue.length).join(""), ...c.failed.map((m) => m.slice(m.indexOf(": ") + 2))]; };
    expect(say("produce", 2)).toEqual([1, "110"]);
    expect(say("produce", 2)).toEqual([1, "111", `taken by only 1 of 2: #${far.id}`]);
    expect(say("cancel", 2)).toEqual([1, "001"]); expect(say("cancel")).toEqual([1, "000"]);
    expect(say("cancel")).toEqual([0, "000", `no finished land_factory has ${up} on order`]);
    expect(say("produce", 2, "land_factory")).toEqual([1, "110"]); // for a factory such a name is as good as none
  });

  test("calling off at a named land factory what it does not have on order is refused for an upgrade, and nothing for a unit", () => {
    const s = duel(), c = new LlmCommander(s, 0), h = s.map.starts[0]!, [f, g] = [90, 200].map((x) => s.spawn("land_factory", 0, h.x + x, h.z, 1)) as [Unit, Unit], both = `#${f.id}, #${g.id}`;
    const cancel = (what: string, who: string) => { c.report(); const n = c.execute({ plan: "", orders: [{ do: "cancel", what, who }] }).length; return [n, ...c.failed.map((m) => m.slice(m.indexOf(": ") + 2))]; };
    expect(cancel("land_factory_2", both)).toEqual([0, `refused by #${f.id}, #${g.id}: land_factory_2 is not on order there`]);
    f.queue = [{ def: "land_factory_2", n: 1 }]; expect(cancel("land_factory_2", both)).toEqual([1, `taken by #${f.id}, refused by #${g.id}: land_factory_2 is not on order there`]); expect(f.queue).toEqual([]);
    expect(cancel("tank", both)).toEqual([1]);
  });

  test("a unit for which no factory is named goes to the first factory that can make it", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, all = (["air_factory", "land_factory", "land_factory", "land_factory_2", "land_factory_2"] as const).map((d, i) => s.spawn(d, 0, b.x + 90 * i, b.z + 90, 1));
    const say = (what: string, o: "produce" | "cancel" = "produce") => [c.execute({ plan: "", orders: [{ do: o, what, count: 2 }] }).length, ...all.map((f) => f.queue.map((q) => `${q.n} ${q.def}`).join())];
    expect(say("tank")).toEqual([1, "", "2 tank", "", "", ""]);
    expect(say("tank")).toEqual([1, "", "4 tank", "", "", ""]); // also when it has some on order
    expect(say("heavy_tank")).toEqual([1, "", "4 tank", "", "2 heavy_tank", ""]);
    expect(say("tank", "cancel")).toEqual([1, "", "2 tank", "", "2 heavy_tank", ""]);
    all[1]!.progress = 0.5; expect(say("raider")).toEqual([1, "", "2 tank", "2 raider", "2 heavy_tank", ""]);
  });

  test("an order to several factories goes to every one that can take it, and the model hears who refused", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, put = (def: "land_factory" | "land_factory_2", dx: number) => { const at = s.findPlacement("land_factory", b.x + dx, b.z)!; return s.spawn(def, 0, at.x, at.z, 1); };
    const [f, g, two] = [put("land_factory", 90), put("land_factory", -90), put("land_factory_2", 180)], up = "land_factory_2";
    const say = (o: "produce" | "cancel", what: string, us: Unit[], count?: number) => { c.report(); const done = c.execute({ plan: "", orders: [{ do: o, what, who: us.map((u) => `#${u.id}`).join(), count }] }).length; return [done, ...c.failed.map((m) => m.slice(m.indexOf(": ") + 2))]; };
    const queues = () => [f, g, two].map((u) => u.queue.map((q) => `${q.n} ${q.def}`).join()), cannot = (u: Unit, what: string) => `${u.def.id} cannot build ${what}`;
    expect([say("produce", up, [f]), queues()]).toEqual([[1], [`1 ${up}`, "", ""]]);
    expect([say("produce", up, [f, g]), queues()]).toEqual([[1, `taken by #${g.id}, refused by #${f.id}: ${up} is already on order there`], [`1 ${up}`, `1 ${up}`, ""]]);
    // nobody can: one reason for those who share it
    expect([say("produce", up, [f, g, two]), queues()]).toEqual([[0, `refused by #${f.id}, #${g.id}: ${up} is already on order there, refused by #${two.id}: already a ${up}`], [`1 ${up}`, `1 ${up}`, ""]]);
    expect([say("cancel", up, [two, f, g]), queues()]).toEqual([[1, `taken by #${f.id}, #${g.id}, refused by #${two.id}: already a ${up}`], ["", "", ""]]);
    expect([say("produce", "heavy_tank", [f, two], 3), queues()]).toEqual([[1, `taken by #${two.id}, refused by #${f.id}: ${cannot(f, "heavy_tank")}`], ["", "", "3 heavy_tank"]]);
    expect([say("produce", "tank", [f, g, two], 2), queues()]).toEqual([[1], ["2 tank", "2 tank", "3 heavy_tank,2 tank"]]);
  });

  describe("ids in an order to factories", () => {
    const up = "land_factory_2", no = "not your factory";
    const field = () => {
      const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, foe = s.commander(1)!;
      const put = (def: "land_factory" | "air_factory", u: Unit, dx: number, done = 1) => { const at = s.findPlacement(def, u.x + dx, u.z)!; return s.spawn(def, u.owner, at.x, at.z, done); };
      const f = put("land_factory", b, 90), half = put("land_factory", b, -90, 0.4), air = put("air_factory", b, 200, 0.4), gone = put("land_factory", b, -200), theirs = put("land_factory", foe, 90), site = put("land_factory", foe, -90, 0.4), tank = s.spawn("tank", 0, b.x, b.z + 40, 1);
      gone.dead = true;
      // as a reply comes in, and as the next report puts it
      const say = (o: "produce" | "cancel", what: string, who: unknown) => { const done = c.execute(parseReply(JSON.stringify({ plan: "", orders: [{ do: o, what, who }] }))).length; return [done, /^ORDERS THAT FAILED .*?: (.*)$/m.exec(c.report())?.[1] ?? "", f.queue.map((q) => `${q.n} ${q.def}`).join()]; };
      return { say, f, half, air, gone, theirs, site, tank, b, soon: `refused by #${half.id}: still being built` };
    };

    test("one that cannot be used is among the refusals, beside those that take the order", () => {
      const { say, f, half, gone, theirs, soon } = field();
      for (const what of [up, "tank"]) {
        const has = `1 ${what}`;
        expect(say("produce", what, `#${f.id},#${half.id}`)).toEqual([1, `taken by #${f.id}, ${soon}`, has]);
        expect(say("cancel", what, `#${half.id},#${f.id}`)).toEqual([1, `taken by #${f.id}, ${soon}`, ""]);
        expect(say("produce", what, `#999,#${f.id},#${gone.id},#${theirs.id}`)).toEqual([1, `taken by #${f.id}, refused by #999, #${gone.id}, #${theirs.id}: ${no}`, has]);
        say("cancel", what, `#${f.id}`);
      }
    });

    test("when none can be used the order fails, and no other factory gets it", () => {
      const { say, f, half, air, gone, theirs, site, tank, b, soon } = field();
      for (const what of [up, "tank"]) for (const o of ["produce", "cancel"] as const) {
        if (o === "cancel") say("produce", what, `#${f.id}`);
        const has = o === "cancel" ? `1 ${what}` : "";
        expect(say(o, what, `#${half.id}`)).toEqual([0, soon, has]);
        for (const id of [999, gone.id, theirs.id, site.id, tank.id, b.id]) expect(say(o, what, `#${id}`)).toEqual([0, `refused by #${id}: ${no}`, has]); // the same words for all, so an id gives nothing away
        expect(say(o, what, `#${air.id}`)).toEqual([0, `refused by #${air.id}: air_factory cannot build ${what}`, has]); // nor when it is finished
        if (o === "cancel") say(o, what, `#${f.id}`);
      }
      for (const u of [half, air, gone, theirs, site]) expect(u.queue).toEqual([]);
    });

    test("are read however they are written, and without one any factory will do", () => {
      const { say, f, half, soon } = field(), a = f.id, h = half.id;
      const gives = (who: unknown, why: string) => { expect([who, ...say("produce", "tank", who)]).toEqual([who, 1, why, "1 tank"]); say("cancel", "tank", `#${a}`); };
      for (const who of [`#${h}`, `${h}`, h, [h], `army,#${h}`, `land_factory#${h}`, `factory #${h}.`, `#${h}_land`]) expect([who, ...say("produce", "tank", who)]).toEqual([who, 0, soon, ""]); // missed, it would go to the other one
      for (const who of [`#${a},#${a}`, `#${a} ${a}`, [a, `#${a}`]]) gives(who, ""); // once
      for (const who of [`#${a},#${h}`, `${a} ${h}`, [a, h], `reserve, #${a} and #${h}`, `#${a}/#${h}`]) gives(who, `taken by #${a}, ${soon}`);
      for (const who of [undefined, null, "", "all", "idle", "reserve", "land_factory_2", "alpha2"]) gives(who, ""); // a digit in a name is no id
    });
  });

  test("orders to one squad in the same reply run in sequence, the next reply replaces them", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, t = s.spawn("tank", 0, b.x + 40, b.z + 40, 1);
    const go = (...where: string[]) => c.execute({ plan: "", orders: where.map((w) => ({ do: "attack" as const, who: "army", where: w })) });
    go("H8", "C14");
    expect(t.orders.length).toBe(2);
    go("F7");
    expect(t.orders.length).toBe(1);
  });

  test("every building gets a place of its own", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, put = (dx: number) => { const p = s.findPlacement("radar", b.x + dx, b.z + 90)!; return s.spawn("engineer", 0, p.x, p.z, 1); }, [e, f] = [put(0), put(40)];
    const build = (who: string, what: string, count?: number, queue?: boolean, where = "home") => ({ do: "build" as const, who, what, where, count, queue }), id = (u: { id: number }) => `#${u.id}`;
    const places = () => [...new Set([b, e, f].flatMap((u) => u.orders.flatMap((o) => (o.t === "build" ? [`${o.def} ${o.x},${o.z}`] : []))))];
    s.players[0]!.metal = s.players[0]!.energy = 1000;
    // three from one order, one from another builder in the same reply, and one in the next reply
    c.execute({ plan: "", orders: [build(id(b), "solar", 3), build(id(e), "solar")] });
    c.execute({ plan: "", orders: [build(id(f), "land_factory")] });
    expect([places().length, c.failed]).toEqual([5, []]);
    // with room to walk between them
    const solar = places().filter((p) => p.startsWith("solar")).map((p) => p.slice(6).split(",").map(Number) as [number, number]);
    for (const p of solar) for (const q of solar) if (p !== q) expect(Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]))).toBeGreaterThanOrEqual((DEFS.solar.size + 1) * CELL);
    // a new order for the same builder replaces the old one, so its place is free again
    const was = places().at(-1);
    c.execute({ plan: "", orders: [build(id(f), "land_factory")] });
    expect(places().at(-1)).toBe(was!);
    c.execute({ plan: "", orders: [build(id(f), "land_factory", 1, true)] });
    expect(places().length).toBe(6);
    // builders named in one order share the work
    c.execute({ plan: "", orders: [build(`${id(e)},${id(f)}`, "silo")] });
    expect([e.orders.length, f.orders.length, places().filter((p) => p.startsWith("silo")).length]).toEqual([1, 1, 1]);
    // and they all get built
    c.execute({ plan: "", orders: [build(id(e), "solar"), build(id(f), "radar")] });
    expect(places().length).toBe(5);
    for (let i = 0; i < 1500 && places().length; i++) { s.players[0]!.metal = s.players[0]!.energy = 1000; s.step(); }
    expect(["solar", "radar", "silo"].map((d) => s.units.filter((u) => u.owner === 0 && u.def.id === d && u.progress >= 1).length)).toEqual([4, 1, 0]);
  });

  test("two extractors near one place go to two metal spots", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, e = s.spawn("engineer", 0, b.x + 40, b.z + 40, 1), at = (u: { orders: object[] }) => u.orders.map((o) => (o as { x: number }).x);
    c.execute({ plan: "", orders: [b, e].map((u) => ({ do: "build" as const, who: `#${u.id}`, what: "mex", where: "home" })) });
    expect([at(b).length, at(e).length, at(b)[0] !== at(e)[0]]).toEqual([1, 1, true]);
    // a spot asked for by name is that spot, also for two
    c.execute({ plan: "", orders: [b, e].map((u) => ({ do: "build" as const, who: `#${u.id}`, what: "mex", where: "m2" })) });
    expect([at(b), at(e)]).toEqual([[s.map.spots[1]!.x], [s.map.spots[1]!.x]]);
  });

  /** The commander has the three metal spots near home on order, and two engineers have nothing to do. */
  const handOver = () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, [e, g] = [40, 70].map((d) => s.spawn("engineer", 0, b.x + d, b.z + d, 1)) as [Unit, Unit];
    const by = (u: Unit | string, what: string, more: object = {}) => ({ do: "build" as const, who: typeof u === "string" ? u : `#${u.id}`, what, where: "home", ...more });
    const say = (...orders: LlmReply["orders"]) => { c.report(); c.execute({ plan: "", orders }); return [...c.failed]; };
    const work = (u: Unit) => u.orders.map((o) => (o.t === "build" ? o.def : o.t));
    expect(say(by(b, "mex"), by(b, "mex"), by(b, "mex"))).toEqual([]);
    const spots = b.orders.map((o) => (o as { x: number }).x);
    return { s, c, b, e, g, by, say, work, spots };
  };

  test("places on order go to another builder once theirs has something else to do", () => {
    const { b, e, by, say, work, spots } = handOver(), extractors = [1, 2, 3].map(() => by(e, "mex"));
    // the engineer first: the commander still has them, and the model hears why
    expect(say(...extractors, by(b, "radar"))).toEqual(Array(3).fill(`build mex by #${e.id} at home: no room for mex near home beside what is on order`));
    expect([work(e), work(b)]).toEqual([[], ["radar"]]);
    // they are free now
    expect(say(...extractors)).toEqual([]);
    expect(e.orders.map((o) => (o as { x: number }).x).sort()).toEqual(spots.sort());
    // the right way round it takes one reply
    expect(say(by(e, "solar"), ...[1, 2, 3].map(() => by(b, "mex")))).toEqual([]);
    expect([work(e), work(b)]).toEqual([["solar"], ["mex", "mex", "mex"]]);
    // more work for the same builder does not free them
    expect(say(by(b, "land_factory", { queue: true }), by(e, "mex")).length).toBe(1);
  });

  test("a metal spot is not ordered twice by mistake, and the model hears why", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, e = s.spawn("engineer", 0, b.x + 40, b.z + 40, 1), mex = (u: { id: number }, where: string, queue = false) => ({ do: "build" as const, who: `#${u.id}`, what: "mex", where, queue });
    // the nearest spot, and then the same one by name
    c.execute({ plan: "", orders: [mex(b, "home")] });
    const at = b.orders[0] as { x: number; z: number }, id = s.spotAt(at.x, at.z, 1)!.id;
    c.execute({ plan: "", orders: [mex(b, "home"), mex(b, id)] });
    expect([b.orders.length, c.failed]).toEqual([1, [`build mex by #${b.id} at ${id}: ${id} is already on order`]]);
    // but it may be told the same again
    c.report();
    c.execute({ plan: "", orders: [mex(b, id)] });
    expect([b.orders.length, c.failed]).toEqual([1, []]);
    // all spots near home are on order: that is not the same as no spots
    c.report();
    c.execute({ plan: "", orders: Array.from({ length: 12 }, () => mex(b, "home")) });
    expect(b.orders.length).toBeGreaterThan(1);
    c.report();
    c.execute({ plan: "", orders: [mex(e, "home")] });
    expect(c.failed).toEqual([`build mex by #${e.id} at home: no room for mex near home beside what is on order`]);
    c.report();
    const bare = [..."ABCDEFGHIJKLMNOP"].flatMap((l) => Array.from({ length: 16 }, (_, i) => `${l}${i + 1}`)).find((q) => { const m = sectorCenter(q, SIZES.normal)!; return !s.findPlacement("mex", m.x, m.z, 260); })!;
    c.execute({ plan: "", orders: [mex(e, bare)] });
    expect(c.failed).toEqual([`build mex by #${e.id} at ${bare}: no room for mex near ${bare}`]);
  });

  describe("a fusion plant or a Forge, which takes a Sindre", () => {
    /** The commander, a Brokk and, if asked for, a Sindre, all with an old order to walk away. */
    const crew = (sindre = true) => {
      const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, e = s.spawn("engineer", 0, b.x + 40, b.z + 40, 1), two = sindre ? s.spawn("engineer_2", 0, b.x + 70, b.z + 70, 1) : null, all = [b, e, two].filter((u) => !!u);
      for (const u of all) s.issue(0, { c: "order", units: [u.id], order: { t: "move", x: 1024, z: 1024 } });
      const say = (...orders: LlmReply["orders"]) => { c.report(); c.execute({ plan: "", orders }); return [...c.failed]; }, work = (u: Unit | null) => u?.orders.map((o) => (o.t === "build" ? o.def : o.t)), id = (...us: (Unit | null)[]) => us.map((u) => `#${u!.id}`).join();
      return { s, c, b, e, two, all, say, work, id, by: (who: string, what: string, more: object = {}) => ({ do: "build" as const, who, what, where: "home", ...more }) };
    };

    test("goes to the Sindre among those named, and the others are as if nobody had told them anything", () => {
      for (const what of ["fusion", "forge"] as const) for (const who of ["ids", "ids, Sindre first", "builders", "idle"]) {
        const t = crew(), { b, e, two } = t;
        if (who === "idle") t.s.issue(0, { c: "stop", units: t.all.map((u) => u!.id) });
        const said = who === "ids" ? t.id(b, e, two) : who === "builders" || who === "idle" ? who : t.id(two, b, e), old = who === "idle" ? [] : ["move"];
        expect([what, who, t.say(t.by(said, what)), t.work(two), t.work(e), t.work(b)]).toEqual([what, who, [], [what], old, old]);
        // their next line in the same reply replaces the old order. The Sindre's comes after
        const u = crew(), all = u.id(u.b, u.e, u.two);
        expect([u.say(u.by(all, what), u.by(all, "solar")), u.work(u.two), u.work(u.e), u.work(u.b)]).toEqual([[], [what, "solar"], ["solar"], ["solar"]]);
      }
    });

    test("keeps clear of what the others have on order, because they go on with it", () => {
      const t = crew(), { s, e, two } = t;
      s.players[0]!.metal = 1000;
      expect(t.say(t.by(t.id(e), "land_factory"))).toEqual([]);
      expect(t.say(t.by(t.id(e, two), "fusion"))).toEqual([]);
      const [f, p] = [e, two!].map((u) => u.orders[0] as { x: number; z: number }) as [{ x: number; z: number }, { x: number; z: number }];
      expect([t.work(e), t.work(two), Math.max(Math.abs(f.x - p.x), Math.abs(f.z - p.z)) >= 5 * CELL]).toEqual([["land_factory"], ["fusion"], true]);
    });

    test("is refused to the others, and the model hears what it takes", () => {
      const why = (what: string, have: string) => `only an engineer_2 can start a ${what}: ${have}. Any builder can assist one that has begun`;
      for (const what of ["fusion", "forge"] as const) {
        const none = crew(false), one = crew(); none.s.spawn("engineer_2", 1, 1024, 1024, 1);
        for (const [t, have] of [[none, "a land_factory_2 makes one"], [one, `you have #${one.two!.id}`]] as const) for (const who of [t.id(t.b), t.id(t.e), t.id(t.b, t.e), "commander"]) {
          expect(t.say(t.by(who, what))).toEqual([`build ${what} by ${who} at home: ${why(what, have)}`]);
          expect(t.all.map((u) => t.work(u))).toEqual(t.all.map(() => ["move"]));
        }
        expect(none.say(none.by("builders", what))).toEqual([`build ${what} by builders at home: ${why(what, "a land_factory_2 makes one")}`]);
        for (const [t, have] of [[none, "a land_factory_2 makes one"], [one, `you have #${one.two!.id}`]] as const) {
          // the same for a tank, for one still being made, and when nobody is named
          const half = t.s.spawn("engineer", 0, 1024, 930, 0.5), foe = t.s.spawn("engineer_2", 1, 1024, 960, 1);
          for (const who of [t.id(t.s.spawn("tank", 0, 1024, 900, 1)), "engineer", t.id(half), `gamma, ${t.id(t.e)}`]) expect(t.say(t.by(who, what))).toEqual([`build ${what} by ${who} at home: ${why(what, have)}`]);
          for (const who of [undefined, "", " "]) expect(t.say({ do: "build", what, who, where: "home" })).toEqual([expect.stringMatching(new RegExp(`: ${why(what, have)}$`))]);
          // a name that is nobody's comes first
          for (const who of ["gamma", "gamma, delta", "#999", t.id(foe), "idle", ...(t === none ? ["engineer_2"] : [])]) expect(t.say(t.by(who, what))).toEqual([`build ${what} by ${who} at home: nobody matches "${who}", and ${why(what, have)}`]);
        }
        // what any builder can start takes no special one
        expect(none.say(none.by("#999", "solar"))).toEqual(['build solar by #999 at home: nobody matches "#999"']);
        expect(none.say(none.by(none.id(none.e), what), none.by(none.id(none.e), "solar"))).toEqual([expect.stringContaining("only an engineer_2")]); expect(none.work(none.e)).toEqual(["solar"]);
      }
    });

    test("is refused with where a Sindre is on order, so that no second one is ordered", () => {
      const t = crew(false), { s, b, e } = t, put = (dx: number, owner = 0) => s.spawn("land_factory_2", owner, b.x + dx, b.z + 90, 1), [f, g] = [put(90), put(200)], theirs = put(300, 1);
      const why = () => /: (?:only an engineer_2 can start a fusion: )(.*)\. Any builder/.exec(t.say(t.by(t.id(e), "fusion")).join())?.[1];
      theirs.queue = [{ def: "engineer_2", n: 1 }]; f.queue = [{ def: "tank", n: 1 }]; expect(why()).toBe("a land_factory_2 makes one");
      g.queue = [{ def: "tank", n: 1 }, { def: "engineer_2", n: 1 }]; expect(why()).toBe(`one is on order in #${g.id}`);
      g.queue = []; g.making = { def: "engineer_2", progress: 0.5 }; expect(why()).toBe(`one is on order in #${g.id}`);
      f.queue = [{ def: "engineer_2", n: 1 }]; expect(why()).toBe(`one is on order in #${f.id}, #${g.id}`);
      const two = s.spawn("engineer_2", 0, b.x, b.z + 40, 1); expect(why()).toBe(`you have #${two.id}`);
    });

    test("can be finished by a Brokk that is told to assist", () => {
      const t = crew(), { s, e, two } = t;
      expect(t.say(t.by(t.id(two), "fusion"))).toEqual([]);
      for (let i = 0; i < 100; i++) s.step();
      const site = s.units.find((u) => u.def.id === "fusion")!; two!.dead = true;
      expect(t.say({ do: "assist", who: t.id(e), what: `#${site.id}` })).toEqual([]);
      for (let i = 0; i < 6000 && site.progress < 1; i++) { Object.assign(s.players[0]!, { metal: 900, energy: 900 }); s.step(); }
      expect(site.progress).toBe(1);
    });
  });

  describe("a kind of builder as a name", () => {
    const crew = () => {
      const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, put = (id: DefId, i: number) => s.spawn(id, 0, b.x + 40 + i * 20, b.z + 40, 1), us = { b, e: put("engineer", 0), f: put("engineer", 1), two: put("engineer_2", 2), three: put("engineer_2", 3), tank: put("tank", 4) };
      s.spawn("engineer", 1, b.x, b.z + 90, 1); s.spawn("engineer_2", 1, b.x + 30, b.z + 90, 1);
      const tell = (...orders: LlmReply["orders"]) => { c.report(); c.execute({ plan: "", orders }); return [...c.failed]; };
      /** who of them goes when `who` is told to move */
      const go = (who: string) => { for (const u of s.units) u.orders = []; const no = tell({ do: "move", who, where: "H8" }); return no.length ? no : Object.entries(us).filter(([, u]) => u.orders.length).map(([k]) => k).concat(s.units.filter((u) => u.owner && u.orders.length).map(() => "enemy")); };
      return { s, c, us, tell, go, id: (u: Unit) => `#${u.id}` };
    };
    test("is all of that kind, also in a list, and the other names mean what they did", () => {
      const { go, us, id } = crew();
      for (const [who, want] of [
        ["engineer_2", ["two", "three"]], ["Engineer_2", ["two", "three"]], ["engineer_2s", ["two", "three"]], ["engineer", ["e", "f"]],
        [`${id(us.tank)}, engineer_2`, ["two", "three", "tank"]], [`engineer_2,${id(us.e)}`, ["e", "two", "three"]], ["engineer, engineer_2", ["e", "f", "two", "three"]], [`${id(us.b)}, engineers`, ["b", "e", "f", "two", "three"]],
        [`${id(us.two)} engineer_2`, ["two"]], [`${id(us.e)} engineer`, ["e"]], [`engineer ${id(us.e)}`, ["e"]], // one of them, written as in the report
        ["engineers", ["e", "f", "two", "three"]], ["builders", ["e", "f", "two", "three"]], ["commander", ["b"]], ["army", ["tank"]], ["idle", ["b", "e", "f", "two", "three"]],
        ["Sindre", ["two", "three"]], ["brokks", ["e", "f"]], [`Jarl, ${id(us.tank)}`, ["b", "tank"]],
      ] as const) expect([who, go(who)]).toEqual([who, [...want]]);
    });
    test("idle is only those without orders", () => {
      const { s, us, tell, id } = crew(), at = (u: Unit) => (u.orders[0] as { t: string } | undefined)?.t;
      expect(tell({ do: "patrol", who: `${id(us.b)}, ${id(us.e)}, ${id(us.two)}`, where: "M7" })).toEqual([]);
      expect(tell({ do: "move", who: "idle", where: "H8" })).toEqual([]);
      expect([us.b, us.e, us.f, us.two, us.three, us.tank].map(at)).toEqual(["patrol", "patrol", "move", "patrol", "move", undefined]);
      s.issue(0, { c: "stop", units: [us.e.id] }); tell({ do: "move", who: "idle", where: "H8" }); expect([at(us.e), at(us.b)]).toEqual(["move", "patrol"]);
    });
    test("nobody who is still being made is named, by a word or by an id", () => {
      const { go, us, id } = crew(); us.f.progress = us.three.progress = us.tank.progress = 0.5;
      for (const [who, want] of [["engineer", ["e"]], ["engineer_2", ["two"]], ["builders", ["e", "two"]], ["idle", ["b", "e", "two"]], [`${id(us.three)},${id(us.e)}`, ["e"]]] as const) expect([who, go(who)]).toEqual([who, [...want]]);
      for (const who of ["army", "reserve", id(us.three)]) expect(go(who)).toEqual([`move by ${who} at H8: nobody matches "${who}"`]);
    });
    test("none of them is nobody", () => {
      const { go, us } = crew(); us.two.dead = us.three.dead = true;
      expect(go("engineer_2")).toEqual(['move by engineer_2 at H8: nobody matches "engineer_2"']);
    });
    test("is no name for a squad, and neither is any other word that means somebody already", () => {
      const { c, tell } = crew();
      for (const what of ["engineers", "commander", "engineer", "engineer_2", "Engineer 2", "engineer_2s", "engineers,", "Sindre", "Brokk", "Jarl", "idle", "builders", "army", "all"]) expect([what, tell({ do: "squad", who: "reserve", what })]).toEqual([what, [`squad ${what} by reserve: needs a squad name`]]);
      expect(tell({ do: "squad", who: "reserve", what: "engineer guard" })).toEqual([]); expect([...c.squads.keys()]).toEqual(["engineer_guard"]);
    });
    test("a type that is no builder may be the name of a squad, and stands for that squad", () => {
      for (const what of ["raiders", "tank", "Huskarls"]) {
        const { s, us, tell, go } = crew(), other = s.spawn("tank", 0, us.tank.x + 20, us.tank.z, 1);
        expect([what, tell({ do: "squad", who: `#${us.tank.id}`, what })]).toEqual([what, []]);
        expect([what, go(what), other.orders]).toEqual([what, ["tank"], []]);
      }
    });
    test("the brief says so, and who has the commander among them", () => {
      expect(buildBrief(duel(), 0, "")).toContain('a builder type like "engineer_2" (all of that type), "idle" (idle builders, the commander too), "builders" (without the commander), or "army"');
    });
  });

  test("a type goes by its id or by the name on the screen, in any case and in the plural", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, tell = (o: LlmReply["orders"][number]) => { c.report(); c.execute({ plan: "", orders: [o] }); return c.failed.join(); };
    // no factory stands, so the refusal says which type was understood
    for (const id of DEF_IDS) for (const what of [id, `${id}s`, DEFS[id].name, DEFS[id].name.toUpperCase(), `${DEFS[id].name.toLowerCase()}s`]) expect([what, tell({ do: "produce", what })]).toEqual([what, expect.stringMatching(new RegExp(` (makes|to upgrade to) ${id}$`))]);
    expect(tell({ do: "produce", what: "fusion planet" })).toContain('no unit called "fusion planet"');
    const two = s.spawn("engineer_2", 0, b.x + 40, b.z + 40, 1), tank = s.spawn("tank", 0, b.x + 60, b.z + 40, 1);
    expect([tell({ do: "build", who: "Sindre", what: "fusion plant", where: "home" }), two.orders]).toEqual(["", [expect.objectContaining({ t: "build", def: "fusion" })]]);
    s.spawn("scout", 0, b.x + 80, b.z + 40, 1);
    expect([tell({ do: "squad", what: "alpha", type: "Huskarls" }), [...c.squads.get("alpha")!]]).toEqual(["", [tank.id]]);
  });

  test("a metal spot asked for by name goes to each builder once", () => {
    const { s, b, e, say, by, work } = handOver(), id = s.spotAt(...(({ x, z }) => [x, z] as const)(b.orders[0] as { x: number; z: number }), 1)!.id, both = `#${b.id},#${e.id}`;
    // the commander has it, the engineer does not
    expect(say(by(both, "mex", { where: id, queue: true }))).toEqual([]);
    expect([work(b), work(e)]).toEqual([["mex", "mex", "mex"], ["mex"]]);
    expect(say(by(both, "mex", { where: id, queue: true }))).toEqual([`build mex by ${both} at ${id}: ${id} is already on order`]);
    // the same within one reply
    expect(say(by(b, "mex", { where: id }), by(both, "mex", { where: id }))).toEqual([]);
    expect([work(b), work(e)]).toEqual([["mex"], ["mex"]]);
    // one builder, several spots by name
    const names = s.map.spots.slice(0, 4).map((p) => p.id);
    expect(say(...names.map((where) => by(e, "mex", { where })))).toEqual([]);
    expect(e.orders.map((o) => s.spotAt((o as { x: number }).x, (o as { z: number }).z, 1)!.id)).toEqual(names);
  });

  test("two lines for extractors, in every combination, against the rules written out", () => {
    const { s, c, b, e } = handOver(), home = s.map.starts[0]!, near = s.map.spots.filter((p) => Math.hypot(p.x - home.x, p.z - home.z) <= 260).sort((p, q) => Math.hypot(p.x - home.x, p.z - home.z) - Math.hypot(q.x - home.x, q.z - home.z)).map((p) => p.id);
    const list = (u: Unit) => u.orders.map((o) => s.spotAt((o as { x: number }).x, (o as { z: number }).z, 1)!.id), put = (u: Unit, ids: string[]) => { u.orders = ids.map((id) => { const p = s.map.spots.find((q) => q.id === id)!; return { t: "build", def: "mex", x: p.x, z: p.z }; }); };
    const lines = [[b], [e], [b, e]].flatMap((us) => ["home", near[0]!, near[1]!].flatMap((where) => [false, true].map((queue) => ({ us, where, queue }))));
    expect([near.length, lines.length]).toEqual([3, 18]);
    let refused = 0;
    for (const had of [[], near.slice(0, 1), near.slice(0, 2), near]) for (const one of lines) for (const two of lines) {
      put(b, had); put(e, []);
      const want = new Map([[b, [...had]], [e, [] as string[]]]), counted = new Set<Unit>(), told: string[] = [];
      for (const { us, where, queue } of [one, two]) {
        const drops = (u: Unit) => !queue && !counted.has(u), what = `build mex by ${us.map((u) => `#${u.id}`).join()} at ${where}: `;
        // a near one keeps clear of all that stays on order; one by name goes to those who do not have it
        const stays = [...want].flatMap(([u, ids]) => (us.includes(u) && drops(u) ? [] : ids)), spot = where === "home" ? near.find((id) => !stays.includes(id)) : where;
        const get = us.filter((u) => spot && (drops(u) || !want.get(u)!.includes(spot)));
        if (!spot) told.push(`${what}no room for mex near home beside what is on order`); else if (!get.length) told.push(`${what}${spot} is already on order`);
        for (const u of get) want.set(u, [...(drops(u) ? [] : want.get(u)!), spot!]);
        if (spot) for (const u of us) counted.add(u);
      }
      c.report();
      c.execute({ plan: "", orders: [one, two].map(({ us, where, queue }) => ({ do: "build" as const, who: us.map((u) => `#${u.id}`).join(), what: "mex", where, queue })) });
      expect([had, one.where, one.queue, two.where, two.queue, list(b), list(e), c.failed]).toEqual([had, one.where, one.queue, two.where, two.queue, want.get(b)!, want.get(e)!, told]);
      refused += told.length;
    }
    expect(refused).toBeGreaterThan(100);
  });

  test("another side's orders do not show in a refusal", () => {
    const { s, e, by, say, work } = handOver(), foe = s.commander(1)!;
    foe.orders = s.map.spots.map((p) => ({ t: "build", def: "mex", x: p.x, z: p.z }));
    s.commander(0)!.orders = [];
    expect(say(by(e, "mex"), by(e, "mex", { where: s.map.spots[0]!.id }))).toEqual([]);
    expect(work(e)).toEqual(["mex", "mex"]);
  });

  test.each(IN_THE_MIDDLE)("a spot that already has your extractor is not left for another, on a %s map", (size, seed, where) => {
    const s = new Sim(seed, [{ name: "A" }, { name: "B" }], size), c = new LlmCommander(s, 0), b = s.commander(0)!, mid = sectorCenter(where, s.map.size)!, spot = s.spotAt(mid.x, mid.z, 24)!, e = s.spawn("engineer", 0, spot.x + 60, spot.z, 1);
    const say = (where: string) => { c.report(); c.execute({ plan: "", orders: [{ do: "build", who: `#${e.id}`, what: "mex", where }] }); return [...c.failed]; };
    expect(say(where)).toEqual([]);
    for (let i = 0; i < 600 && s.spotOwner(spot.id) !== 0; i++) s.step();
    expect([s.spotOwner(spot.id), e.orders.length]).toEqual([0, 1]);
    for (const at of [where, spot.id]) expect(say(at)).toEqual([`build mex by #${e.id} at ${at}: ${spot.id} already has your extractor`]);
    expect([e.orders.length, b.orders.length]).toEqual([1, 0]);
  });

  test("a reply cannot ask for more than six buildings, or one extractor, in a line", () => {
    const { b, e, by, say } = handOver();
    say({ do: "stop", who: `#${b.id}` }, by(e, "solar", { count: 9 }), by(b, "mex", { count: 9 }));
    expect([e.orders.length, b.orders.length]).toEqual([6, 1]);
  });

  test("a big order hears how many fit beside what is on order", () => {
    const s = new Sim(1, [{ name: "A" }, { name: "B" }]), c = new LlmCommander(s, 0), b = s.commander(0)!, e = s.spawn("engineer", 0, b.x + 40, b.z + 40, 1), order = (u: Unit, what: string, count = 1) => ({ do: "build" as const, who: `#${u.id}`, what, where: "home", count });
    c.execute({ plan: "", orders: [order(b, "land_factory", 4)] });
    expect([b.orders.length, c.failed]).toEqual([4, []]);
    c.execute({ plan: "", orders: [order(e, "land_factory", 6)] });
    expect([e.orders.length, c.failed]).toEqual([3, [`build 6 land_factory by #${e.id} at home: room for only 3 of 6 beside what is on order`]]);
    c.report();
    c.execute({ plan: "", orders: [order(b, "radar"), order(e, "land_factory", 6)] });
    expect([e.orders.length, c.failed]).toEqual([6, []]);
  });

  test("a reply has at most 24 orders, and the log lists the accepted ones", () => {
    const { b, c, by } = handOver();
    expect(c.execute({ plan: "", orders: [by(b, "castle"), ...Array.from({ length: 30 }, () => ({ do: "stop" as const, who: "commander" }))] })).toEqual(Array(23).fill("stop by commander"));
  });

  test.each(IN_THE_MIDDLE)("a sector with a metal spot in the middle is still a sector, on a %s map", (size, seed, where) => {
    const s = new Sim(seed, [{ name: "A" }, { name: "B" }], size), c = new LlmCommander(s, 0), b = s.commander(0)!, mid = sectorCenter(where, s.map.size)!, spot = s.spotAt(mid.x, mid.z, 24)!, us = [40, 70].map((d) => s.spawn("engineer", 0, b.x + d, b.z + d, 1));
    const put = (where: string) => { c.execute({ plan: "", orders: us.map((u) => ({ do: "build" as const, who: `#${u.id}`, what: "mex", where })) }); return us.map((u) => s.spotAt((u.orders[0] as { x: number }).x, (u.orders[0] as { z: number }).z, 1)!.id); };
    const [one, two] = put(where);
    expect([one, two !== spot.id]).toEqual([spot.id, true]);
    expect(put(spot.id)).toEqual([spot.id, spot.id]);
  });

  test("the model hears when there is not room for all", () => {
    const s = duel(), c = new LlmCommander(s, 0), b = s.commander(0)!, find = s.findPlacement.bind(s);
    let left = 2;
    s.findPlacement = (...a) => (left-- > 0 ? find(...a) : null);
    c.execute({ plan: "", orders: [{ do: "build", who: `#${b.id}`, what: "solar", where: "home", count: 3 }] });
    expect(b.orders.length).toBe(2);
    expect(c.report()).toContain("ORDERS THAT FAILED build 3 solar by #1 at home: room for only 2 of 3");
  });

  test("replies are read out of loose text, and one bad order does not sink the rest", () => {
    const r = parseReply('Sure:\n```json\n{"plan":"go","say":null,"orders":[{"do":"attack","who":["#4","#5"],"where":"F7"},{"do":"dance"},{"do":"build","who":3,"what":"mex","where":"m1","count":null}]}\n```');
    expect(r.orders).toEqual([{ do: "attack", who: "#4,#5", where: "F7" }, { do: "build", who: "3", what: "mex", where: "m1" }]);
    expect(() => parseReply("I cannot do that")).toThrow();
  });
});

describe("Anthropic API provider", () => {
  const seen: any[] = [];
  const stub = Bun.serve({ port: 0, async fetch(req) {
    const b = await req.json(); seen.push(b);
    return Response.json({ id: "msg_1", type: "message", role: "assistant", model: b.model, stop_reason: "end_turn", stop_sequence: null, content: [{ type: "text", text: '{"plan":"hold","orders":[{"do":"stop","who":"army"}]}' }], usage: { input_tokens: 10, output_tokens: 7 } });
  } });
  afterAll(() => void stub.stop(true));
  test("sends the brief once as system, keeps the conversation append-only and returns typed orders", async () => {
    const p = apiProvider(new Anthropic({ apiKey: "test", baseURL: stub.url.href, maxRetries: 0 })), s = p.open({ model: "claude-opus-5-6", effort: "low", system: "BRIEF" });
    const r = await s.turn("one");
    await s.turn("two");
    expect(r.reply).toEqual({ plan: "hold", orders: [{ do: "stop", who: "army" }] });
    expect(seen[0].system).toBe("BRIEF"); expect(seen[0].output_config.effort).toBe("low"); expect(seen[0].output_config.format.type).toBe("json_schema");
    expect(seen[1].messages.length).toBe(3);
    expect(seen[1].messages[0]).toEqual(seen[0].messages[0]);
    expect(seen[1].messages[2].content).toBe("two");
  });
});

describe("Claude Code login", () => {
  test("no API key reaches the claude command, so a match counts against the plan", async () => {
    const dir = mkdtempSync(join(tmpdir(), "idavoll-test-")), names = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_OAUTH_TOKEN"], was = { ...process.env };
    // a stand-in that answers with what it was given
    writeFileSync(join(dir, "claude"), `#!/bin/sh\nwhile read -r line; do echo '{"type":"result","result":"{\\"plan\\":\\"'${names.map((n) => `"\${${n}-none}"`).join("' '")}'\\",\\"orders\\":[]}"}'; done\n`);
    chmodSync(join(dir, "claude"), 0o755);
    Object.assign(process.env, { PATH: `${dir}:${was.PATH}` }, Object.fromEntries(names.map((n) => [n, "secret"])));
    const session = cliProvider.open({ model: "claude-haiku-5-5", effort: "low", system: "" });
    try { expect((await session.turn("hello")).reply.plan).toBe("none none secret"); } // the last is the login of a plan
    finally {
      session.close();
      for (const n of ["PATH", ...names]) if (was[n] === undefined) delete process.env[n]; else process.env[n] = was[n];
      rmSync(dir, { recursive: true });
    }
  });
});
