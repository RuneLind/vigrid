import { describe, expect, test } from "bun:test";
import { SkirmishAI, levelIncome, type Level } from "../src/ai/skirmish.ts";
import { BIG_WORKS, CELL, DEFS, DEF_IDS, SIZES, TICK, UNIT_CAP, WRECK_SHARE, starts, type DefId } from "../src/sim/defs.ts";
import { generateMap, heightAt } from "../src/sim/map.ts";
import { Nav } from "../src/sim/nav.ts";
import { MAX_ORDERS, Sim, angleDiff, type Command, type Order, type Unit } from "../src/sim/sim.ts";

const { world: WORLD, cols: COLS } = SIZES.normal;
/** On the normal map. Seeds, places and times in the tests were chosen there: a fight in open land, a lake to walk around, a match where the script gets to a Forge. */
const duel = (seed = 7) => new Sim(seed, [{ name: "A" }, { name: "B" }]);
const run = (s: Sim, n: number) => { for (let i = 0; i < n; i++) s.step(); };
const until = (s: Sim, f: () => boolean, max = 6000) => { let i = 0; while (!f() && i++ < max) s.step(); return f(); };
const boss = (s: Sim, p = 0) => s.commander(p)!;
const free = (s: Sim, x: number, z: number) => s.nav.center(s.nav.nearestFree(x, z));

describe("map", () => {
  test.each([["normal", 25], ["large", 8]] as const)("is fair, connected and repeatable for many seeds, on a %s map", (size, seeds) => {
    const { world } = SIZES[size];
    for (let seed = 1; seed <= seeds; seed++) {
      const m = generateMap(seed, size);
      expect(m.spots.length).toBeGreaterThanOrEqual(18);
      for (let i = 0; i < m.blocked.length; i++) if (m.blocked[i] !== m.blocked[m.blocked.length - 1 - i]) throw new Error(`seed ${seed}: cell ${i} differs from its mirror`);
      for (const s of m.spots) expect(m.spots.some((t) => t.x === world - s.x && t.z === world - s.z)).toBe(true);
      const nav = new Nav(m.blocked), f = nav.field(nav.cell(m.starts[0]!.x, m.starts[0]!.z));
      for (const p of [...m.spots, m.starts[1]!]) expect(nav.reachable(f, p.x, p.z)).toBe(true);
    }
    expect(generateMap(3, size).heights).toEqual(generateMap(3, size).heights);
    expect(heightAt(generateMap(3, size), 500, 500)).not.toBe(heightAt(generateMap(4, size), 500, 500));
  });
});

describe("navigation", () => {
  test("walks around a wall and follows a new opening", () => {
    const terrain = new Uint8Array(COLS * COLS), nav = new Nav(terrain);
    for (let r = 10; r < 60; r++) terrain[r * COLS + 40] = 1;
    const goal = nav.cell(50 * CELL, 35 * CELL);
    const walk = () => {
      let p = { x: 30.5 * CELL, z: 35.5 * CELL }, len = 0;
      for (let i = 0; i < 400 && nav.cell(p.x, p.z) !== goal; i++) {
        const w = nav.waypoint(nav.field(goal), p.x, p.z)!;
        expect(nav.clear(p.x, p.z, w.x, w.z)).toBe(true);
        len += Math.hypot(w.x - p.x, w.z - p.z);
        p = w;
      }
      expect(nav.cell(p.x, p.z)).toBe(goal);
      return len;
    };
    const around = walk();
    for (const r of [34, 35, 36]) terrain[r * COLS + 40] = 0;
    nav.setOccupied([], 0); // announces the change
    nav.beginTick();
    expect(walk()).toBeLessThan(around * 0.7);
  });
});

describe("economy and building", () => {
  test("a commander builds an extractor, and it pays", () => {
    const s = duel(), spot = s.map.spots.find((p) => Math.hypot(p.x - boss(s).x, p.z - boss(s).z) < 200)!, before = s.players[0]!;
    run(s, 1);
    const inc = before.incM;
    expect(s.issue(0, { c: "order", units: [boss(s).id], order: { t: "build", def: "mex", x: spot.x + 5, z: spot.z - 4 } })).toBeNull();
    expect(until(s, () => s.spotOwner(spot.id) === 0 && s.units.some((u) => u.def.id === "mex" && u.progress >= 1))).toBe(true);
    run(s, 2);
    expect(s.players[0]!.incM).toBeCloseTo(inc + 3, 5);
    expect(s.canPlace("mex", spot.x, spot.z)).toBe(false);
    expect(s.fx.filter((e) => e.k === "done")).toEqual([{ k: "done", owner: 0, x: spot.x, z: spot.z, def: "mex" }]);
  });

  test("costs exactly its price, and running dry slows work instead of stopping it", () => {
    const s = duel(), p = s.players[0]!, b = boss(s), at = s.findPlacement("solar", b.x + 40, b.z)!;
    s.issue(0, { c: "order", units: [b.id], order: { t: "build", def: "solar", ...at } });
    p.metal = 0; p.energy = 0;
    let made = 0;
    until(s, () => { made += 0; return s.units.some((u) => u.def.id === "solar" && u.progress >= 1); });
    made = p.stats.metalMade;
    expect(made - p.metal).toBeCloseTo(DEFS.solar.metal, 0);
    expect(s.time).toBeGreaterThan(DEFS.solar.metal / 2 - 1); // 2 metal/s from the commander alone
  });

  test("a factory works through its queue, repeats it and sends units to the rally point", () => {
    const s = duel(), at = s.findPlacement("land_factory", boss(s).x + 80, boss(s).z)!, f = s.spawn("land_factory", 0, at.x, at.z, 1), rally = free(s, at.x + 160, at.z + 60);
    s.players[0]!.metal = 1000;
    s.issue(0, { c: "rally", factory: f.id, ...rally });
    expect(s.issue(0, { c: "produce", factory: f.id, def: "bomber", count: 1 })).toContain("cannot build");
    s.issue(0, { c: "produce", factory: f.id, def: "scout", count: 2 });
    const scouts = () => s.units.filter((u) => u.def.id === "scout");
    expect(until(s, () => { s.players[0]!.metal = s.players[0]!.energy = 900; return scouts().length === 2; })).toBe(true);
    run(s, 80);
    expect(scouts().length).toBe(2);
    for (const u of scouts()) expect(Math.hypot(u.x - rally.x, u.z - rally.z)).toBeLessThan(60);
    s.issue(0, { c: "repeat", factory: f.id, on: true });
    s.issue(0, { c: "produce", factory: f.id, def: "scout", count: 1 });
    expect(until(s, () => { s.players[0]!.metal = s.players[0]!.energy = 900; return scouts().length >= 5; })).toBe(true);
  });

  test("a factory still being built keeps the orders it gets, pays for none of them, and begins once it stands", () => {
    const s = duel(), b = boss(s), at = s.findPlacement("land_factory", b.x + 80, b.z)!, p = s.players[0]!, f = s.spawn("land_factory", 0, at.x, at.z, 0.5), ask = (def: DefId, count: number) => s.issue(0, { c: "produce", factory: f.id, def, count });
    b.x = b.z = 1900; // out of the way, or he would build it
    const had = [p.metal, p.energy];
    expect([ask("scout", 3), ask("land_factory_2", 1), ask("scout", -1), s.issue(0, { c: "repeat", factory: f.id, on: true })]).toEqual([null, null, null, null]);
    expect([p.metal, p.energy]).toEqual(had);
    run(s, 5);
    expect([f.progress, f.making, f.queue, f.repeat, p.useM]).toEqual([0.5, null, [{ def: "scout", n: 2 }, { def: "land_factory_2", n: 1 }], true, 0]);
    const e = s.spawn("engineer", 0, at.x + 50, at.z, 1), rich = () => Object.assign(p, { metal: 900, energy: 900 });
    s.issue(0, { c: "order", units: [e.id], order: { t: "repair", target: f.id } });
    expect(until(s, () => { rich(); return f.making !== null; })).toBe(true);
    expect([f.progress, f.making!.def]).toEqual([1, "scout"]);
    expect(until(s, () => { rich(); return f.def.id === "land_factory_2"; })).toBe(true);
  });

  describe.each<{ from: DefId; small: DefId; large: DefId; other: DefId; added: DefId[] }>([
    { from: "land_factory", small: "scout", large: "tank", other: "raider", added: ["heavy_tank", "sniper", "engineer_2", "heavy_flak"] },
    { from: "air_factory", small: "fighter", large: "bomber", other: "bomber", added: ["heavy_fighter", "heavy_bomber"] },
  ])("an upgraded $from", ({ from, small, large, other, added }) => {
    const one = DEFS[from], up = DEFS[one.build!.options.find((id) => DEFS[id].from)!], rich = (s: Sim) => Object.assign(s.players[0]!, { metal: 900, energy: 900 });
    const plant = (seed = 7) => { const s = duel(seed), at = s.findPlacement(from, boss(s).x + 80, boss(s).z)!, f = s.spawn(from, 0, at.x, at.z, 1); s.nav.setOccupied((f.cells = s["footprint"](from, at.x, at.z)!), f.id); return { s, f }; };
    const ask = (s: Sim, f: Unit, def: Unit["def"]["id"], count = 1) => s.issue(0, { c: "produce", factory: f.id, def, count });
    /** Runs until the factory has nothing left to do or `ticks` have passed. What it cost, and how long the upgrade took. */
    const watch = (s: Sim, f: Unit, ticks = 1200) => {
      const p = s.players[0]!;
      let metal = 0, energy = 0, took = 0, upgrades = 0;
      for (let i = 0; i < ticks; i++) {
        rich(s); const was = f.making?.def, m = p.metal, e = p.energy;
        s.step();
        if (was === up.id || f.making?.def === up.id) { took++; metal += m + p.incM * TICK - p.metal; energy += e + p.incE * TICK - p.energy; }
        if (was === up.id && f.making?.def !== up.id) upgrades++;
      }
      return { metal: Math.round(metal / 100) * 100, energy: Math.round(energy / 100) * 100, took, upgrades }; // the last tick may cost a little more than what is left to do
    };
    const once = { metal: up.metal, energy: up.energy, upgrades: 1 };

    test("is paid for once, also with helpers, on repeat, with Shift held and with 400 units", () => {
      const cases: Record<string, (s: Sim, f: Unit) => void> = {
        alone: (s, f) => { ask(s, f, up.id); },
        "with helpers": (s, f) => { const us = [0, 1, 2].map((i) => s.spawn("engineer", 0, f.x + 60, f.z - 20 + i * 20, 1).id); ask(s, f, up.id); s.issue(0, { c: "order", units: us, order: { t: "repair", target: f.id } }); },
        "on repeat": (s, f) => { s.issue(0, { c: "repeat", factory: f.id, on: true }); ask(s, f, up.id); },
        "on repeat, set while it runs": (s, f) => { ask(s, f, up.id); s.step(); s.issue(0, { c: "repeat", factory: f.id, on: true }); },
        "with Shift held": (s, f) => { ask(s, f, up.id, 5); ask(s, f, up.id, 5); },
        "with 400 units, and others ahead of it": (s, f) => { for (let i = s.players[0]!.count; i < UNIT_CAP; i++) s.spawn("scout", 0, 40 + (i % 20) * 12, 40 + Math.floor(i / 20) * 12, 1); s.step(); ask(s, f, large, 3); ask(s, f, up.id); },
      };
      const took: Record<string, number> = {};
      for (const [name, start] of Object.entries(cases)) {
        const { s, f } = plant();
        run(s, 2); boss(s).x = 1900; boss(s).z = 1900; // out of the way, he would help
        start(s, f);
        const { took: t, ...paid } = watch(s, f);
        expect([name, paid, f.def.id, s.players[0]!.stats.built]).toEqual([name, once, up.id, 1]);
        if (name.includes("400")) expect(f.queue).toEqual([{ def: large, n: 3 }]);
        took[name] = t * TICK;
      }
      expect(Math.abs(took.alone! - up.work / one.build!.power)).toBeLessThan(0.2);
      expect(took["with helpers"]!).toBeLessThan(took.alone! * 0.7);
    });

    test("keeps its damage, its rally point and the rest of its queue, makes the old units and the new, and tells that it is done", () => {
      const { s, f } = plant(), rally = free(s, f.x + 160, f.z + 60), cells = [...f.cells!];
      s.issue(0, { c: "rally", factory: f.id, ...rally });
      f.hp = f.def.hp / 4; ask(s, f, up.id); ask(s, f, small); expect(ask(s, f, added[1]!)).toContain("cannot build");
      expect(ask(s, f, up.id)).toContain("already");
      run(s, 2); boss(s).x = 1900; boss(s).z = 1900;
      expect(until(s, () => { rich(s); return f.making?.def === small; })).toBe(true);
      expect([f.def.id, Math.round((f.hp / f.def.hp) * 100), f.rally, f.cells, f.queue]).toEqual([up.id, 25, rally, cells, []]);
      expect(s.players[0]!.news.filter((n) => n.kind === "built").map((n) => n.def)).toEqual([up.id]);
      expect(s.fx.filter((e) => e.k === "done")).toEqual([{ k: "done", owner: 0, x: f.x, z: f.z, def: up.id }]);
      for (const def of f.def.build!.options) expect(ask(s, f, def)).toBeNull();
      expect(f.def.build!.options).toEqual([...one.build!.options.filter((id) => id !== up.id), ...added]);
      expect(until(s, () => { rich(s); return !f.making && !f.queue.length; })).toBe(true);
      expect(s.units.filter((u) => u.owner === 0 && added.includes(u.def.id)).length).toBe(added.length);
    });

    test("makes the same unit twice as fast as before, and stores as much", () => {
      const { s, f } = plant(), p = s.players[0]!;
      run(s, 2); boss(s).x = 1900; boss(s).z = 1900;
      const work = () => { ask(s, f, large); s.step(); rich(s); const was = f.making!.progress; run(s, 10); const part = f.making!.progress - was; ask(s, f, large, -1); return { part, store: [p.capM, p.capE] }; }, before = work();
      ask(s, f, up.id); expect(until(s, () => { rich(s); return f.def === up; })).toBe(true);
      const after = work();
      expect(before.part).toBeGreaterThan(0); expect(after.part / before.part).toBeCloseTo(2, 6);
      expect(after.store).toEqual(before.store); expect(before.store).toEqual([DEFS.commander.store!.metal + 100, DEFS.commander.store!.energy + 100]);
    });

    test("goes on repeating the rest of its queue", () => {
      const { s, f } = plant(), made = (def: Unit["def"]["id"]) => s.units.filter((u) => u.def.id === def).length;
      s.issue(0, { c: "repeat", factory: f.id, on: true }); ask(s, f, small); ask(s, f, up.id); ask(s, f, other);
      expect(until(s, () => { rich(s); return f.def === up; })).toBe(true);
      expect([f.repeat, made(small), made(other)]).toEqual([true, 1, 0]);
      expect(until(s, () => { rich(s); return made(small) >= 3 && made(other) >= 3; })).toBe(true);
    });

    test("gives back what the upgrade has cost when it is called off, but a unit that is called off is lost", () => {
      for (const def of [up.id, large]) {
        const { s, f } = plant(), p = s.players[0]!, d = DEFS[def];
        run(s, 2); boss(s).x = 1900; boss(s).z = 1900; ask(s, f, def); run(s, 60);
        p.metal = p.energy = 5; // so there is room for all of it
        const part = f.making!.progress, was = { m: p.metal, e: p.energy }, back = def === up.id ? part : 0;
        expect([part > 0.05, def !== up.id || d.energy * part < p.capE - 5]).toEqual([true, true]);
        s.issue(0, { c: "produce", factory: f.id, def, count: -1 });
        expect([f.making, f.def.id]).toEqual([null, from]);
        expect(p.metal - was.m).toBeCloseTo(d.metal * back, 6); expect(p.energy - was.e).toBeCloseTo(d.energy * back, 6);
        run(s, 5); expect(f.making).toBeNull();
      }
      const { s, f } = plant(), p = s.players[0]!;
      ask(s, f, up.id); run(s, 60); p.metal = p.capM - 5; p.energy = p.capE - 5;
      ask(s, f, up.id, -1); expect([p.metal, p.energy]).toEqual([p.capM, p.capE]); // what there is no room for is lost
      ask(s, f, large); ask(s, f, up.id); s.step(); const was = p.metal;
      s.issue(0, { c: "produce", factory: f.id, def: up.id, count: -1 }); // not begun, so nothing was spent
      expect([p.metal, f.queue, f.making?.def]).toEqual([was, [], large]);
    });

    test("is remembered as it was last seen: at level 2 by one who watches, at level 1 by one who does not", () => {
      for (const watching of [true, false]) {
        const { s, f } = plant(), spy = s.spawn("scout", 1, f.x + 90, f.z, 1), known = () => s.players[1]!.ghosts.get(f.id)?.def.id;
        spy.hp = 1e9; run(s, 5); expect(known()).toBe(from);
        if (!watching) { spy.dead = true; run(s, 5); }
        ask(s, f, up.id);
        expect(until(s, () => { rich(s); return f.def === up; })).toBe(true);
        run(s, 5); expect(known()).toBe(watching ? up.id : from);
        s.spawn("scout", 1, f.x + 90, f.z, 1).hp = 1e9; run(s, 5); expect(known()).toBe(up.id);
      }
    });

    test("counts for all that was paid for it when it is destroyed", () => {
      const { s, f } = plant(), both = one.metal + up.metal; f.def = up; s.step();
      s["hurt"](f, 1e6, 1);
      expect(s.players[1]!.stats.metalKilled).toBe(both);
      const w = [...s.wrecks.values()].find((v) => v.def === up)!; expect(w.full).toBeCloseTo(both * WRECK_SHARE, 6);
    });
  });

  describe("an upgraded extractor", () => {
    const up = DEFS.mex_2, rich = (s: Sim) => Object.assign(s.players[0]!, { metal: 900, energy: 900 });
    /** A finished extractor on a metal spot, as one built in a match is, with the commander out of the way. `before` comes earlier in the list of units. */
    const mine = (owner = 0, before?: (s: Sim, at: { x: number; z: number }) => void) => {
      const s = duel(), b = boss(s, owner), at = [...s.map.spots].sort((a, c) => Math.hypot(a.x - b.x, a.z - b.z) - Math.hypot(c.x - b.x, c.z - b.z))[0]!;
      before?.(s, at);
      const m = s.spawn("mex", owner, at.x, at.z, 1);
      s.nav.setOccupied((m.cells = s["footprint"]("mex", at.x, at.z)!), m.id); s["spotTaken"].set((m.spot = at.id), m.id);
      b.x = b.z = 1900 - 1750 * owner; s.step();
      return { s, m, at, p: s.players[owner]! };
    };
    const ask = (s: Sim, m: Unit, count = 1, def: DefId = up.id) => s.issue(m.owner, { c: "produce", factory: m.id, def, count });

    test("mines all the way, keeps its spot and is paid for once, also with helpers, with Shift held, ordered twice and with 400 units", () => {
      const took: Record<string, number> = {}, cases: Record<string, (s: Sim, m: Unit) => void> = {
        alone: (s, m) => { ask(s, m); },
        "with helpers": (s, m) => { const us = [0, 1, 2].map((i) => s.spawn("engineer", 0, m.x + 40, m.z - 20 + i * 20, 1).id); ask(s, m); s.issue(0, { c: "order", units: us, order: { t: "repair", target: m.id } }); },
        "with Shift held": (s, m) => { ask(s, m, 5); },
        "ordered twice": (s, m) => { ask(s, m); expect(ask(s, m)).toContain("already on order"); s.step(); expect(ask(s, m)).toContain("already on order"); },
        "with 400 units": (s, m) => { for (let i = s.players[0]!.count; i < UNIT_CAP; i++) s.spawn("scout", 0, 40 + (i % 20) * 12, 40 + Math.floor(i / 20) * 12, 1); s.step(); ask(s, m); },
      };
      for (const [name, start] of Object.entries(cases)) {
        const { s, m, at, p } = mine(), other = 2; // what the commander makes
        start(s, m);
        let metal = 0, energy = 0, ticks = 0;
        for (let i = 0; i < 400; i++) {
          rich(s); const was = m.making, before = { m: p.metal, e: p.energy };
          s.step();
          if (was || m.making) { ticks++; metal += before.m + p.incM * TICK - p.metal; energy += before.e + p.incE * TICK - p.energy; }
          expect([name, i, p.incM, s.spotOwner(at.id), s.canPlace("mex", at.x, at.z)]).toEqual([name, i, other + (was === null && m.def === up ? up : DEFS.mex).makes!.metal, 0, false]);
        }
        expect([name, m.def.id, m.making, m.queue, m.hp, p.stats.built, s.byId.get(m.id) === m]).toEqual([name, "mex_2", null, [], up.hp, 1, true]);
        expect([name, p.count]).toEqual([name, name.includes("400") ? UNIT_CAP : name === "with helpers" ? 5 : 2]);
        // the last tick may cost a little more than what is left to do
        expect([name, metal >= up.metal - 0.01, metal < up.metal * 1.04, energy >= up.energy - 0.1, energy < up.energy * 1.04]).toEqual([name, true, true, true, true]);
        took[name] = ticks * TICK;
      }
      expect(Math.abs(took.alone! - up.work / DEFS.mex.grows!.power)).toBeLessThan(0.2);
      expect(took["with helpers"]!).toBeLessThan(took.alone! * 0.4);
      expect(up.makes!.metal).toBe(DEFS.mex.makes!.metal * 2);
      expect([up.metal, up.energy, up.work / DEFS.mex.grows!.power, up.hp]).toEqual([260, 1200, 24, 1500]); // what players and models are told
    });

    test("a builder told to help just after the order stays for it, and is free when it is done", () => {
      let e!: Unit;
      const { s, m } = mine(0, (s, at) => { e = s.spawn("engineer", 0, at.x + 40, at.z, 1); }); // older than the extractor, so it looks at its order first
      ask(s, m); s.issue(0, { c: "order", units: [e.id], order: { t: "repair", target: m.id } });
      rich(s); run(s, 3); expect([e.id < m.id, e.job]).toEqual([true, { kind: "factory", id: m.id }]);
      expect(until(s, () => { rich(s); return m.def === up; })).toBe(true);
      run(s, 2); expect(e.orders).toEqual([]);
    });

    test("called off it gives back what is spent, and is the extractor it was", () => {
      const { s, m, p } = mine();
      ask(s, m); run(s, 60);
      p.metal = p.energy = 5; // so there is room for all of it
      const part = m.making!.progress; expect(part).toBeGreaterThan(0.2);
      expect(ask(s, m, -1)).toBeNull();
      expect([m.making, m.queue, m.def.id]).toEqual([null, [], "mex"]);
      expect(p.metal - 5).toBeCloseTo(up.metal * part, 6); expect(p.energy - 5).toBeCloseTo(up.energy * part, 6);
      run(s, 5); expect([m.making, p.incM]).toEqual([null, 2 + DEFS.mex.makes!.metal]);
      const was = p.metal; ask(s, m); ask(s, m, -1); expect([m.queue, p.metal]).toEqual([[], was]); // not begun, so nothing was spent
    });

    test("its spot is free once it is destroyed, halfway or done, and all that was paid for it counts", () => {
      for (const done of [false, true]) {
        const { s, m, at } = mine();
        ask(s, m); expect(until(s, () => { rich(s); return done ? m.def === up : (m.making?.progress ?? 0) > 0.5; })).toBe(true);
        expect([s.spotOwner(at.id), s.canPlace("mex", at.x, at.z)]).toEqual([0, false]);
        s["hurt"](m, 1e6, 1); s.step();
        expect([done, s.spotOwner(at.id), s.canPlace("mex", at.x, at.z), s.players[1]!.stats.metalKilled]).toEqual([done, undefined, true, DEFS.mex.metal + (done ? up.metal : 0)]);
      }
    });

    test("it takes no other order and says why, and nobody else's says more than that it is not yours", () => {
      const { s, m } = mine(), foe = s.spawn("mex", 1, 900, 900, 1), deep = s.spawn(up.id, 1, 960, 900, 1), gone = s.spawn("mex", 0, 1020, 900, 1); gone.dead = true;
      const all = (id: number) => [{ c: "repeat", factory: id, on: true }, { c: "rally", factory: id, x: 900, z: 900 }, { c: "produce", factory: id, def: up.id, count: 1 }, { c: "produce", factory: id, def: up.id, count: -1 }].map((c) => s.issue(0, c as Command)), units = (id: DefId) => `${id} makes no units`;
      expect(ask(s, m, 1, "tank")).toBe("mex cannot build tank");
      expect(all(m.id)).toEqual([units("mex"), units("mex"), null, null]);
      for (const id of [foe.id, deep.id, gone.id, 9999]) expect(all(id)).toEqual(Array(4).fill("not your factory"));
      expect([m.repeat, m.rally, m.queue, foe.queue]).toEqual([false, null, [], []]);
      m.def = up; expect(all(m.id)).toEqual([units(up.id), units(up.id), "already a mex_2", "already a mex_2"]);
      expect(ask(s, m, 1, "tank")).toBe("mex_2 cannot build tank");
    });

    test("told to upgrade again, it answers in proper English, whatever it is", () => {
      const s = new Sim(7, [{ name: "a" }, { name: "b" }]), told = DEF_IDS.filter((id) => DEFS[id].from).map((id) => s.issue(0, { c: "produce", factory: s.spawn(id, 0, 1024, 1024, 1).id, def: id, count: 1 }));
      expect(told.sort()).toEqual(["already a land_factory_2", "already a mex_2", "already an air_factory_2"]);
    });

    test("an enemy who remembers it does not take its spot for free, whichever of the two he saw", () => {
      for (const def of ["mex", "mex_2"] as const) {
        const { s, m, at } = mine(1);
        expect(s.spotLooksFree(0, at)).toBe(true); // nobody has seen it
        m.def = DEFS[def]; const spy = s.spawn("scout", 0, at.x + 60, at.z, 1); run(s, 5);
        spy.dead = true; run(s, 5);
        expect([def, s.sees(0, m), s.players[0]!.ghosts.get(m.id)?.def.id, s.spotLooksFree(0, at)]).toEqual([def, false, def, false]);
      }
    });

    test("a builder sent to put an extractor on a spot that has a deep one is done at once", () => {
      const { s, m, at } = mine(), e = s.spawn("engineer", 0, at.x + 50, at.z, 1);
      m.def = up;
      expect(s.issue(0, { c: "order", units: [e.id], order: { t: "build", def: "mex", x: at.x, z: at.z } })).toBeNull();
      run(s, 3); expect([e.orders, s.units.filter((u) => u.def.id === "mex").length]).toEqual([[], 0]);
    });
  });

  describe("a builder faces what it works on", () => {
    const off = (a: number, u: Unit, v: { x: number; z: number }) => Math.abs(angleDiff(a, Math.atan2(v.x - u.x, v.z - u.z)));
    /** Both sides have all they need. `u` stands with its back to what it is to work on. */
    const work = (id: "commander" | "engineer" | "engineer_2", start: (s: Sim, u: Unit) => { x: number; z: number }) => {
      const s = duel(), b = boss(s), u = id === "commander" ? b : s.spawn(id, 0, b.x + 30, b.z + 30, 1);
      if (u !== b) { b.x = 1900; b.z = 1900; } // out of the way, he would join in
      const on = start(s, u), away = Math.atan2(u.x - on.x, u.z - on.z);
      u.heading = u.pheading = u.turret = u.pturret = away;
      return { s, u, on };
    };
    const near = (s: Sim, u: Unit, def: Unit["def"]["id"], by = 50) => s.findPlacement(def, u.x - by, u.z)!;
    const starts: Record<string, (s: Sim, u: Unit) => { x: number; z: number }> = {
      "a building of its own": (s, u) => { const at = near(s, u, "silo"); s.issue(0, { c: "order", units: [u.id], order: { t: "build", def: "silo", ...at } }); return at; },
      "one it helps with, without an order": (s, u) => { const at = near(s, u, "silo"); return s.spawn("silo", 0, at.x, at.z, 0.1); },
      "a repair": (s, u) => { const at = near(s, u, "silo"), v = s.spawn("silo", 0, at.x, at.z, 1); v.hp = 10; s.issue(0, { c: "order", units: [u.id], order: { t: "repair", target: v.id } }); return v; },
      "a unit in a factory": (s, u) => { const at = near(s, u, "land_factory", 70), f = s.spawn("land_factory", 0, at.x, at.z, 1); f.making = { def: "artillery", progress: 0 }; s.issue(0, { c: "order", units: [u.id], order: { t: "guard", target: f.id } }); return f; },
      "a wreck": (s, u) => { const q = free(s, u.x - 40, u.z); s.wrecks.set(9999, { id: 9999, def: DEFS.tank, ...q, heading: 0, metal: 5000, full: 5000 }); s.issue(0, { c: "order", units: [u.id], order: { t: "reclaim", target: 9999 } }); return q; },
    };
    for (const id of ["commander", "engineer", "engineer_2"] as const) for (const [what, start] of Object.entries(starts)) test(`${id}: ${what}`, () => {
      const { s, u, on } = work(id, start);
      expect(until(s, () => !!u.job && u.speed === 0, 100)).toBe(true);
      const at = { x: u.x, z: u.z }, first = off(u.heading, u, on);
      s.step(); expect(off(u.heading, u, on)).toBeLessThan(first); // turns, and does not jump
      expect(off(u.turret, u, on)).toBeLessThan(off(u.heading, u, on) - 0.05); // the arm is quicker than the legs
      expect(first - off(u.heading, u, on)).toBeLessThan(u.def.turn * TICK + 1e-9);
      run(s, 14);
      expect([u.job !== null, off(u.heading, u, on) < 1e-6, off(u.turret, u, on) < 1e-6]).toEqual([true, true, true]);
      expect({ x: u.x, z: u.z }).toEqual(at);
    });

    test("not before it stands still, so it stops where it did", () => {
      const { s, u, on } = work("engineer", (s, u) => { const at = near(s, u, "silo", 190); s.issue(0, { c: "order", units: [u.id], order: { t: "build", def: "silo", ...at } }); return at; });
      expect(until(s, () => !!u.job, 200)).toBe(true);
      u.heading += 0.5; u.speed = 30; const way = u.heading; // as if it had come in from the side
      for (let i = 0; u.speed > 0.01 && i < 20; i++) { expect(u.heading).toBe(way); s.step(); }
      run(s, 5); expect(off(u.heading, u, on)).toBeLessThan(1e-6);
    });

    test("the commander shoots at an enemy meanwhile", () => {
      const { s, u, on } = work("commander", starts["a building of its own"]!), foe = s.spawn("silo", 1, u.x + 60, u.z + 40, 1);
      run(s, 30);
      expect([u.job !== null, off(u.heading, u, on) < 1e-6, off(u.turret, u, foe) < 0.01, foe.hp < DEFS.silo.hp]).toEqual([true, true, true, true]);
      foe.dead = true; run(s, 15); expect(off(u.turret, u, on)).toBeLessThan(1e-6);
    });
  });

  test("engineers finish what others started and reclaim wrecks for metal", () => {
    const s = duel(), b = boss(s), e = s.spawn("engineer", 0, b.x + 30, b.z + 30, 1), at = s.findPlacement("radar", b.x + 50, b.z + 50)!;
    const site = s.spawn("radar", 0, at.x, at.z, 0.5);
    expect(until(s, () => site.progress >= 1, 600)).toBe(true); // idle builders in reach help on their own
    const foe = s.spawn("tank", 1, b.x + 60, b.z, 1);
    expect(until(s, () => foe.dead, 900)).toBe(true);
    const w = [...s.wrecks.values()][0]!;
    s.players[0]!.metal = 0;
    s.issue(0, { c: "order", units: [e.id], order: { t: "reclaim", target: w.id } });
    expect(until(s, () => !s.wrecks.has(w.id), 900)).toBe(true);
    expect(s.players[0]!.stats.metalMade).toBeGreaterThan(w.full);
  });
});

describe("only a Sindre starts what is above level 1", () => {
  type Who = "commander" | "engineer" | "engineer_2";
  const crew = (who: readonly Who[]) => { const s = duel(), b = boss(s); return { s, b, us: who.map((id, i) => (id === "commander" ? b : s.spawn(id, 0, b.x + 30 + i * 20, b.z + 30, 1))) }; };
  const works = (u: Unit) => u.orders.map((o) => (o.t === "build" ? o.def : o.t));

  test("the commander and a Brokk can start every building of level 1, and a Sindre all that is not an upgrade", () => {
    const all = DEF_IDS.filter((id) => DEFS[id].cls === "building" && !DEFS[id].from), one = all.filter((id) => DEFS[id].level === 1), can = (id: Who) => all.filter((b) => starts(DEFS[id], b));
    expect([can("commander"), can("engineer"), can("engineer_2")]).toEqual([one, one, all]);
    expect([...BIG_WORKS].sort()).toEqual(all.filter((id) => !one.includes(id)).sort());
    expect(BIG_WORKS).toContain("bastion");
  });

  test("in every mix of builders the order goes to the Sindres, and the others keep theirs, whether it replaces or is queued", () => {
    const mixes: Who[][] = [["commander"], ["engineer"], ["commander", "engineer"], ["engineer_2"], ["engineer", "engineer_2"], ["engineer_2", "commander"], ["commander", "engineer", "engineer_2", "engineer_2"]];
    for (const def of ["bastion", "fusion", "forge", "solar"] as const) for (const who of mixes) for (const queue of [false, true]) {
      const { s, b, us } = crew(who), at = s.findPlacement(def, b.x + 200, b.z + 100)!, able = (i: number) => def === "solar" || who[i] === "engineer_2", go: Order = { t: "move", x: 1024, z: 1024 };
      for (const u of us) s.issue(0, { c: "order", units: [u.id], order: go });
      const no = s.issue(0, { c: "order", units: us.map((u) => u.id), order: { t: "build", def, ...at }, queue }), some = who.some((_, i) => able(i));
      expect([def, who, queue, no, us.map(works)]).toEqual([def, who, queue, some ? null : `those units cannot build ${def}`, who.map((_, i) => (able(i) ? (queue ? ["move", def] : [def]) : ["move"]))]);
    }
  });

  test("on top of one that has begun: a Sindre goes on with it, the others are refused that but may repair, guard or just stand by", () => {
    for (const def of ["bastion", "fusion", "forge"] as const) for (const how of ["order", "repair", "guard", "none"] as const) for (const id of ["commander", "engineer", "engineer_2"] as const) {
      const { s, b, us: [u] } = crew([id]), at = s.findPlacement(def, b.x + 60, b.z + 60)!, site = s.spawn(def, 0, at.x, at.z, 0.1);
      if (id !== "commander") { b.x = 1900; b.z = 1900; } // or he would help
      if (how !== "none") Object.assign(u!, s.nav.center(s.nav.nearestFree(1024, 1024))); // or it would help without an order
      s.issue(0, { c: "stop", units: [u!.id] });
      const no = how === "none" ? null : s.issue(0, { c: "order", units: [u!.id], order: how === "order" ? { t: "build", def, ...at } : { t: how, target: site.id } });
      expect([def, how, id, no]).toEqual([def, how, id, how === "order" && id !== "engineer_2" ? `those units cannot build ${def}` : null]);
      if (no) continue;
      for (let i = 0; i < 9000 && site.progress < 1; i++) { Object.assign(s.players[0]!, { metal: 900, energy: 900 }); s.step(); }
      expect([def, how, id, site.progress, s.units.filter((v) => v.def.id === def).length]).toEqual([def, how, id, 1, 1]);
    }
  });

  test("those who guard a Sindre help with what it builds, and it can still be finished when the Sindre dies halfway", () => {
    const { s, b, us } = crew(["engineer_2", "engineer", "engineer"]), [two, e, f] = us as [Unit, Unit, Unit], at = s.findPlacement("fusion", b.x + 90, b.z + 90)!, pay = () => { Object.assign(s.players[0]!, { metal: 900, energy: 900 }); s.step(); };
    b.x = 1900; b.z = 1900;
    s.issue(0, { c: "order", units: [two.id], order: { t: "build", def: "fusion", ...at } });
    for (const u of [e, f]) s.issue(0, { c: "order", units: [u.id], order: { t: "guard", target: two.id } });
    for (let i = 0; i < 150; i++) pay();
    const site = s.units.find((u) => u.def.id === "fusion")!;
    expect([two, e, f].map((u) => u.job)).toEqual(Array(3).fill({ kind: "site", id: site.id }));
    const was = site.progress; for (let i = 0; i < 10; i++) pay();
    expect(site.progress - was).toBeCloseTo((two.def.build!.power + 2 * e.def.build!.power) / DEFS.fusion.work, 5);
    s["hurt"](two, 1e6, 1); s.step();
    expect(site.progress).toBeLessThan(0.5);
    for (const u of [e, f]) Object.assign(u, s.nav.center(s.nav.nearestFree(1024, 1024))); // or they would help without an order
    s.issue(0, { c: "order", units: [e.id], order: { t: "repair", target: site.id } });
    for (let i = 0; i < 4000 && site.progress < 1; i++) pay();
    expect(site.progress).toBe(1);
  });

  test("a level 2 land factory makes it, and a level 1 factory does not", () => {
    for (const id of ["land_factory", "land_factory_2"] as const) {
      const s = duel(), f = s.spawn(id, 0, 1024, 1024, 1), no = s.issue(0, { c: "produce", factory: f.id, def: "engineer_2", count: 1 });
      expect([id, no]).toEqual([id, id === "land_factory" ? "land_factory cannot build engineer_2" : null]);
      for (let i = 0; i < 200; i++) { Object.assign(s.players[0]!, { metal: 900, energy: 900 }); s.step(); }
      expect(s.units.filter((u) => u.def.id === "engineer_2").length).toBe(no ? 0 : 1);
    }
  });
});

describe("war", () => {
  test("nobody can order another side's units or target what they cannot see", () => {
    const s = duel(), a = boss(s, 0), b = boss(s, 1);
    expect(s.issue(0, { c: "order", units: [b.id], order: { t: "move", x: 500, z: 500 } })).toBe("no such units");
    expect(s.issue(0, { c: "order", units: [a.id], order: { t: "attack", target: b.id } })).toBe("no such enemy in sight");
    expect(s.detects(0, b)).toBe(false);
  });

  test("radar shows a contact without giving sight, and seen buildings are remembered", () => {
    const s = duel(), b = boss(s);
    s.spawn("radar", 0, b.x, b.z, 1);
    const far = free(s, b.x + (b.x < 1024 ? 450 : -450), b.z), t = s.spawn("tank", 1, far.x, far.z, 1);
    run(s, 4);
    expect(s.sees(0, t)).toBe(false);
    expect(s.detects(0, t)).toBe(true);
    const m = s.spawn("solar", 1, far.x, far.z, 1), eye = s.spawn("scout", 0, far.x + 60, far.z, 1);
    run(s, 4);
    expect(s.players[0]!.ghosts.has(m.id)).toBe(true);
    eye.hp = 0; eye.dead = true;
    run(s, 8);
    expect(s.players[0]!.ghosts.has(m.id)).toBe(true);
  });

  test("tanks beat the same metal in raiders, towers stop raiders, artillery outranges towers", () => {
    const fight = (mine: Unit["def"]["id"][], theirs: Unit["def"]["id"][], gapX: number) => {
      const s = duel(11), c = free(s, 1024, 1024);
      const put = (ids: Unit["def"]["id"][], owner: number, dx: number) => ids.map((id, i) => { const p = free(s, c.x + dx, c.z + (i - ids.length / 2) * 18); return s.spawn(id, owner, p.x, p.z, 1); });
      const A = put(mine, 0, -gapX / 2), B = put(theirs, 1, gapX / 2);
      s.issue(0, { c: "order", units: A.map((u) => u.id), order: { t: "attackMove", x: B[0]!.x, z: B[0]!.z } });
      until(s, () => A.every((u) => u.dead) || B.every((u) => u.dead), 1500);
      return A.filter((u) => !u.dead).length - B.filter((u) => !u.dead).length;
    };
    expect(fight(["tank", "tank", "tank", "tank"], Array(9).fill("raider"), 240)).toBeGreaterThan(0);
    expect(fight(["raider", "raider"], ["laser_tower", "laser_tower"], 300)).toBeLessThan(0);
    expect(fight(["scout", "artillery", "artillery", "artillery"], ["laser_tower"], 420)).toBeGreaterThan(0);
  });

  test("anti-air hits only aircraft, bombers hit the ground", () => {
    const s = duel(), b = boss(s, 0), e = boss(s, 1), solar = s.spawn("solar", 1, ...Object.values(s.findPlacement("solar", e.x - 60, e.z)!) as [number, number], 1);
    const bomb = s.spawn("bomber", 0, solar.x + 200, solar.z, 1);
    run(s, 4);
    s.issue(0, { c: "order", units: [bomb.id], order: { t: "attack", target: solar.id } });
    expect(until(s, () => solar.dead, 900)).toBe(true);
    const mid = free(s, 1024, 1024), aa = s.spawn("aa_tower", 1, mid.x, mid.z, 1);
    s.issue(0, { c: "order", units: [bomb.id], order: { t: "move", ...mid } });
    expect(until(s, () => bomb.dead, 900)).toBe(true);
    const t = s.spawn("scout", 0, aa.x + 40, aa.z, 1);
    run(s, 40);
    expect(t.hp).toBeGreaterThan(0);
    expect(b.dead).toBe(false);
  });

  test("overcharge costs energy, and killing the commander ends the match", () => {
    const s = duel(), a = boss(s, 0), b = boss(s, 1);
    b.x = a.x + 100; b.z = a.z; b.hp = 1500;
    run(s, 4);
    s.players[0]!.energy = 1000;
    s.issue(0, { c: "order", units: [a.id], order: { t: "overcharge", target: b.id } });
    run(s, 2);
    expect(b.dead).toBe(true);
    expect(s.players[0]!.energy).toBeLessThan(600);
    expect(s.over).toEqual({ winner: 0 });
    const all: Command[] = [{ c: "stop", units: [1] }, { c: "produce", factory: 1, def: "tank", count: 1 }, { c: "rally", factory: 1, x: 500, z: 500 }, { c: "repeat", factory: 1, on: true }, { c: "order", units: [1], order: { t: "move", x: 500, z: 500 } }];
    for (const cmd of all) expect(s.issue(1, cmd)).toContain("over");
  });

  test("a big group arrives and spreads out", () => {
    const s = duel(), c = boss(s), army = Array.from({ length: 40 }, (_, i) => { const p = free(s, c.x + ((i % 8) - 4) * 18, c.z + 40 + Math.floor(i / 8) * 18); return s.spawn("tank", 0, p.x, p.z, 1); });
    const to = s.map.spots.map((p) => ({ p, d: Math.hypot(p.x - c.x, p.z - c.z) })).filter((q) => q.d > 500 && q.d < 1100)[0]!.p;
    s.issue(0, { c: "order", units: army.map((u) => u.id), order: { t: "move", x: to.x, z: to.z } });
    until(s, () => army.every((u) => !u.orders.length), 1500);
    const near = army.filter((u) => Math.hypot(u.x - to.x, u.z - to.z) < 190);
    expect(near.length).toBeGreaterThanOrEqual(38);
    for (const u of near) for (const v of near) if (u !== v) expect(Math.hypot(u.x - v.x, u.z - v.z)).toBeGreaterThan(9);
  });
});

describe("whole matches", () => {
  const match = (seed: number) => { const s = duel(seed), ai = [new SkirmishAI(s, 0, "normal"), new SkirmishAI(s, 1, "normal")]; while (!s.over && s.tick < 24000) { ai.forEach((a) => a.tick()); s.step(); s.fx.length = 0; } return s; };
  test("the scripted AI finishes a match, and the same seed replays it exactly", () => {
    const a = match(6), b = match(6);
    expect(a.over).not.toBeNull();
    expect(a.hash()).toBe(b.hash());
  }, 30000);

});

describe("orders", () => {
  test("what an order makes a unit do", () => {
    const s = duel(), b = boss(s), put = (id: "tank" | "engineer", o: number, dx: number) => { const q = s.nav.center(s.nav.nearestFree(b.x + dx, b.z + 60)); return s.spawn(id, o, q.x, q.z, 1); }, t = put("tank", 0, 0), e = put("engineer", 0, 30), foe = put("tank", 1, 60);
    s["updateFog"]();
    const give = (us: Unit[], order: Order, queue = false, slots?: { x: number; z: number }[]) => s.issue(0, { c: "order", units: us.map((u) => u.id), order, queue, slots }), to = { x: b.x + 40, z: b.z + 200 };
    const clear = () => { for (const u of [t, e, b]) Object.assign(u, { orders: [], target: 0, job: null, stuck: 0 }); };
    // a new order drops the old ones and what the unit was at; a queued one does not
    const busy = () => { clear(); expect(give([t], { t: "attack", target: foe.id })).toBeNull(); Object.assign(t, { target: foe.id, job: { kind: "repair", id: e.id }, stuck: 3, arrived: true, hasWay: true, lastD: 5 }); };
    busy();
    expect(give([t], { t: "move", ...to }, true)).toBeNull();
    expect(t.orders.map((o) => o.t)).toEqual(["attack", "move"]);
    expect(t).toMatchObject({ target: foe.id, job: { id: e.id }, stuck: 0, arrived: false, hasWay: false, lastD: 1e9 });
    busy();
    expect(give([t], { t: "move", ...to })).toBeNull();
    expect(t.orders).toMatchObject([{ t: "move", fx: to.x, fz: to.z }]);
    expect(t).toMatchObject({ target: 0, job: null, stuck: 0, arrived: false, hasWay: false, lastD: 1e9 });
    // the first patrol starts where the unit is; another adds a stop, queued or not, and the unit goes on with what it does
    clear();
    const from = { x: t.x, z: t.z };
    give([t], { t: "patrol", ...to });
    expect(t.orders).toMatchObject([{ t: "patrol", ...from }, { t: "patrol", fx: to.x, fz: to.z }]);
    for (const queue of [true, false]) {
      Object.assign(t, { target: foe.id, stuck: 3, arrived: true, hasWay: true, lastD: 5 });
      give([t], { t: "patrol", x: to.x + 50, z: to.z }, queue);
      expect(t).toMatchObject({ target: foe.id, stuck: 3, arrived: true, hasWay: true, lastD: 5 });
    }
    expect(t.orders.map((o) => o.t)).toEqual(["patrol", "patrol", "patrol", "patrol"]);
    // a click gives everybody a place beside the others, and one goal to find the way to
    give([t, e], { t: "move", ...to });
    expect([t, e].map((u) => u.orders)).toMatchObject([[{ fx: to.x, fz: to.z }], [{ fx: to.x, fz: to.z }]]);
    expect(new Set([t, e].map((u) => { const o = u.orders[0] as { x: number; z: number }; return `${o.x},${o.z}`; })).size).toBe(2);
    // a drawn line gives them a goal each, too
    const line = [{ x: to.x - 40, z: to.z }, { x: to.x + 40, z: to.z }];
    give([t, e], { t: "move", ...to }, false, line);
    expect([t, e].map((u) => u.orders)).toMatchObject(line.map((p) => [{ t: "move", ...p, fx: p.x, fz: p.z }]));
    // nobody guards themselves, and only the commander has the overcharge gun
    clear();
    expect(give([t, e], { t: "guard", target: t.id })).toBeNull();
    expect([t.orders.length, e.orders.length]).toEqual([0, 1]);
    expect(give([t], { t: "overcharge", target: foe.id })).toBe("those units cannot attack");
    expect(give([t, b], { t: "overcharge", target: foe.id })).toBeNull();
    expect([t.orders.length, b.orders.length]).toEqual([0, 1]);
    // a building needs room, unless it is the same one of your own that is going up there
    clear();
    const at = s.findPlacement("solar", b.x - 80, b.z)!, own = s.spawn("solar", 0, at.x, at.z, 1), solar = { t: "build", def: "solar", ...at } as const;
    s.nav.setOccupied((own.cells = s["footprint"]("solar", at.x, at.z)!), own.id);
    for (const def of ["radar", "silo"] as const) expect(give([e], { ...solar, def })).toBe(`${def} does not fit there`);
    expect(e.orders).toEqual([]);
    expect(give([e], solar)).toBeNull();
    own.owner = 1;
    expect(give([e], solar)).toBe("solar does not fit there");
    // a unit that is named twice gets the order once
    clear();
    give([t, t, e], { t: "move", ...to }, true);
    expect([t.orders.length, e.orders.length]).toEqual([1, 1]);
  });

  test("what an order does not do", () => {
    const s = duel(), b = boss(s), put = (dx: number) => { const q = free(s, b.x + dx, b.z + 60); return s.spawn("tank", 0, q.x, q.z, 1); }, t = put(0), mate = put(40), to = { x: b.x + 40, z: b.z + 200 }, half = s.spawn("tank", 0, b.x, b.z + 90, 0.5), tower = s.spawn("laser_tower", 0, b.x - 90, b.z, 1);
    const give = (us: Unit[], order: Order, queue = false) => s.issue(0, { c: "order", units: us.map((u) => u.id), order, queue });
    // neither a building nor what is still being made takes one
    for (const u of [half, tower]) expect(give([u], { t: "move", ...to })).toBe("no such units");
    // nobody shoots at their own
    for (const kind of ["attack", "overcharge"] as const) expect(give([t, b], { t: kind, target: mate.id })).toBe("no such enemy in sight");
    // a full queue takes no more, but a new order still replaces it
    for (let i = 0; i < MAX_ORDERS + 3; i++) give([t], { t: "move", x: to.x + i, z: to.z }, true);
    expect(t.orders.length).toBe(MAX_ORDERS);
    expect(give([t], { t: "attackMove", ...to })).toBeNull();
    expect(t.orders.map((o) => o.t)).toEqual(["attackMove"]);
    // stop means everything
    Object.assign(t, { target: 5, job: { kind: "repair", id: mate.id } });
    expect(s.issue(0, { c: "stop", units: [t.id] })).toBeNull();
    expect(t).toMatchObject({ orders: [], target: 0, job: null });
    // your own building of that type stands somewhere else: that is no reason to build on top of this one
    const [here, there] = [-80, -200].map((dx) => s.findPlacement("solar", b.x + dx, b.z)!) as [{ x: number; z: number }, { x: number; z: number }];
    s.spawn("solar", 0, there.x, there.z, 1);
    s.nav.setOccupied(s["footprint"]("solar", here.x, here.z)!, tower.id);
    expect(give([b], { t: "build", def: "solar", ...here })).toBe("solar does not fit there");
  });

  test("nobody is given a place on blocked ground", () => {
    const s = duel(), wet = [...s.map.blocked.keys()].filter((i) => s.map.blocked[i]).map((i) => s.nav.center(i)).find((p) => p.x > 200 && p.x < WORLD - 200 && p.z > 200 && p.z < WORLD - 200 && s.nav.nearestFree(p.x, p.z) >= 0)!;
    const us = Array.from({ length: 12 }, (_, i) => { const q = free(s, wet.x + 200 + (i % 4) * 20, wet.z + i * 6); return s.spawn("tank", 0, q.x, q.z, 1); });
    expect(s.issue(0, { c: "order", units: us.map((u) => u.id), order: { t: "move", x: wet.x, z: wet.z }, queue: false })).toBeNull();
    for (const u of us) { const o = u.orders[0] as { x: number; z: number }; expect(s.nav.blockedAt(o.x, o.z)).toBe(false); }
  });

  test("a builder helps with what the one it guards or repairs has going", () => {
    for (const t of ["guard", "repair"] as const) for (const what of ["site", "damaged", "factory", "builder at a site", "builder at a factory", "nothing"] as const) {
      const s = duel(), b = boss(s), put = (id: "engineer" | "tank", dx: number) => { const q = free(s, b.x + dx, b.z + 90); return s.spawn(id, 0, q.x, q.z, 1); };
      for (const p of s.players) Object.assign(p, { metal: 1e6, energy: 1e6 });
      const at = s.findPlacement("land_factory", b.x + 60, b.z + 170)!, f = s.spawn("land_factory", 0, at.x, at.z, 1), e = put("engineer", 0), other = put("engineer", 30);
      s.nav.setOccupied((f.cells = s["footprint"]("land_factory", at.x, at.z)!), f.id);
      if (what.includes("site")) { f.progress = 0.01; f.hp = 10; }
      if (what === "damaged") f.hp = 10;
      if (what.includes("factory")) expect(s.issue(0, { c: "produce", factory: f.id, def: "tank", count: 1 })).toBeNull();
      if (what.includes("builder")) s.issue(0, { c: "order", units: [other.id], order: { t: "guard", target: f.id } });
      const kind = what.includes("site") ? "site" : what.includes("factory") ? "factory" : "repair", target = what.includes("builder") ? other : f;
      expect(s.issue(0, { c: "order", units: [e.id], order: { t, target: target.id } })).toBeNull();
      const works = until(s, () => !!e.job, 60);
      expect([t, what, works && { ...e.job }]).toEqual([t, what, what === "nothing" ? false : { kind, id: f.id }]);
    }
  });

  test("only three flow fields are brought up to date in one step", () => {
    const s = duel(), n = new Nav(s.map.blocked), goals = s.map.spots.slice(0, 5).map((p) => s.nav.cell(p.x, p.z)), fresh = () => goals.map((g) => n.field(g).version === n.version).filter(Boolean).length;
    expect(fresh()).toBe(5);
    n.setOccupied([n.cell(1024, 1024)], 1);
    n.beginTick();
    expect([fresh(), fresh()]).toEqual([3, 3]); // the match depends on it
    // a way to somewhere new does not count
    n.setOccupied([n.cell(1024, 1024)], 0);
    n.beginTick();
    n.field(n.cell(s.map.spots[7]!.x, s.map.spots[7]!.z));
    expect(fresh()).toBe(3);
    n.beginTick(Infinity);
    expect(fresh()).toBe(5);
  });
});

describe("the way around", () => {
  /** Open ground with a wall across the middle, from one z to another. */
  const wall = (z0: number, z1: number) => {
    const s = duel(), t = s.nav.terrain;
    t.fill(0);
    for (let r = Math.floor(z0 / CELL); r < z1 / CELL; r++) t[r * COLS + 64] = 1;
    for (const p of s.players) Object.assign(p, { metal: 1000, energy: 1000 });
    return s;
  };
  const x = 64.5 * CELL, z = 1024; // the middle of the wall

  test("a move goes on while the way gets shorter, also when the goal gets farther off", () => {
    // the goal is right behind the wall; then a slow one with so far to go that it walks away from its goal for more than 25 seconds
    for (const [id, off, half] of [["tank", 40, 200], ["scout", 40, 400], ["jotun", 200, 900]] as const) {
      const s = wall(z - half, z + half), u = s.spawn(id, 0, x - off, z, 1), to = { x: x + off, z };
      s.issue(0, { c: "order", units: [u.id], order: { t: "move", ...to } });
      expect([id, until(s, () => !u.orders.length)]).toEqual([id, true]);
      expect(Math.hypot(u.x - to.x, u.z - to.z)).toBeLessThan(6);
    }
  });

  test("a builder walks around to its site instead of stopping out of reach", () => {
    const s = wall(z - 200, z + 200), e = s.spawn("engineer", 0, x - 70, z, 1), at = s.snap("solar", x + 80, z), solar = () => s.units.some((u) => u.def.id === "solar" && u.progress >= 1);
    expect(s.issue(0, { c: "order", units: [e.id], order: { t: "build", def: "solar", ...at } })).toBeNull();
    expect(until(s, solar)).toBe(true);
    // and through a crowd that stands in the way
    const t = wall(0, 0), b = t.spawn("engineer", 0, x - 300, z, 1);
    for (let i = 0; i < 60; i++) { const a = (i / 30) * Math.PI * 2, r = i < 30 ? 105 : 122; t.spawn("tank", 0, at.x + Math.cos(a) * r, at.z + Math.sin(a) * r, 1); }
    t.issue(0, { c: "order", units: [b.id], order: { t: "build", def: "solar", ...at } });
    expect(until(t, () => t.units.some((u) => u.def.id === "solar"))).toBe(true);
  });

  test("a builder that cannot get to a site goes on to the next order, and is idle after the last", () => {
    const s = wall(0, WORLD), e = s.spawn("engineer", 0, x - 200, z, 1), far = s.snap("solar", x + 200, z), near = s.snap("solar", x - 200, z + 160);
    s.issue(0, { c: "order", units: [e.id], order: { t: "build", def: "solar", ...far } });
    s.issue(0, { c: "order", units: [e.id], order: { t: "build", def: "solar", ...near }, queue: true });
    expect(until(s, () => !e.orders.length)).toBe(true);
    expect(s.units.filter((u) => u.def.id === "solar").map((u) => [u.x, u.z, u.progress])).toEqual([[near.x, near.z, 1]]);
  });

  test("a move to a point in a lake ends at the shore, and the next order starts", () => {
    for (const [seed, id, from, to] of [[8, "flak", [545, 1522], [936, 953]], [39, "engineer", [1175, 835], [1679, 115]], [44, "engineer", [643, 1964], [1121, 122]]] as const) {
      const s = new Sim(seed, [{ name: "A" }, { name: "B" }]), u = s.spawn(id, 0, from[0], from[1], 1);
      s.commander(1)!.hp = s.commander(1)!.reload = 1e9; // it only looks on
      expect(s.nav.blockedAt(to[0], to[1])).toBe(true);
      s.issue(0, { c: "order", units: [u.id], order: { t: "move", x: to[0], z: to[1] } });
      s.issue(0, { c: "order", units: [u.id], order: { t: "move", x: from[0], z: from[1] }, queue: true });
      expect([seed, id, until(s, () => !u.orders.length)]).toEqual([seed, id, true]);
      expect(Math.hypot(u.x - from[0], u.z - from[1])).toBeLessThan(10);
    }
  });

  test("a new goal does not count as going nowhere because the last one was nearer", () => {
    const s = wall(z - 200, z + 200), u = s.spawn("jotun", 0, x - 40, z, 1), go = (dx: number, dz: number) => s.issue(0, { c: "order", units: [u.id], order: { t: "move", x: x + dx, z: z + dz } });
    go(40, 0);
    run(s, 1);
    expect(Math.abs(u.way - 500)).toBeLessThan(80); // about 200 along the wall, 80 across and 200 back
    expect(until(s, () => u.lastWay > 0 && u.lastWay < 300)).toBe(true);
    go(40, -150); // farther along behind the wall
    let most = 0;
    for (let i = 0; i < 11; i++) { s.step(); most = Math.max(most, u.stuck); }
    expect([u.lastWay > 0, most]).toEqual([true, 0]);
  });

  test("a crowd still settles around a full goal", () => {
    // 60 tanks sent one by one to the very same place, in the open and behind a wall
    for (const half of [0, 200]) {
      const s = wall(z - half, z + half), us = Array.from({ length: 60 }, (_, i) => s.spawn("tank", 0, x - 90 - (i % 10) * 18, z + (Math.floor(i / 10) - 3) * 18, 1)), to = { x: x + 120, z };
      for (const u of us) s.issue(0, { c: "order", units: [u.id], order: { t: "move", ...to } });
      expect([half, until(s, () => us.every((u) => !u.orders.length), 350)]).toEqual([half, true]);
      for (const u of us) expect(Math.hypot(u.x - to.x, u.z - to.z)).toBeLessThan(130);
    }
  });
});

describe("following something that moves", () => {
  test("whoever follows stays with it all the way, also when it is hardly faster", () => {
    const lost: string[] = [];
    // follower, order, the one ahead, whose it is, how far ahead, and the most it may get ahead
    for (const [id, t, on, owner, ahead, most] of [["artillery", "guard", "heavy_tank", 0, 80, 150], ["engineer", "repair", "engineer", 0, 130, 180], ["artillery", "attack", "heavy_tank", 1, 340, 400]] as const) for (const seed of [2, 7, 9, 12]) {
      const s = duel(seed), [a, b] = s.map.starts as [{ x: number; z: number }, { x: number; z: number }], L = Math.hypot(b.x - a.x, b.z - a.z);
      const put = (who: DefId, o: number, f: number) => { const q = free(s, a.x + ((b.x - a.x) * f) / L, a.z + ((b.z - a.z) * f) / L); return s.spawn(who, o, q.x, q.z, 1); };
      const u = put(id, 0, 150), v = put(on, owner, 150 + ahead), gap = () => Math.hypot(u.x - v.x, u.z - v.z);
      s.detects = () => true;
      s["fire"] = () => {};
      expect(s.issue(owner, { c: "order", units: [v.id], order: { t: "move", ...b } })).toBeNull();
      expect(s.issue(0, { c: "order", units: [u.id], order: { t, target: v.id } })).toBeNull();
      let widest = 0;
      for (let i = 0; i < 400; i++) { s.step(); widest = Math.max(widest, gap()); }
      if (widest >= most) lost.push(`${id} ${t} map ${seed}: ${Math.round(widest)}`);
    }
    expect(lost).toEqual([]);
  });

  /** Units of these kinds in a circle, each told to guard the next one, and the last one the first. */
  const ring = (seed: number, r: number, ids: DefId[]) => {
    const s = duel(seed), put = (id: DefId, dx: number, dz: number) => { const q = free(s, WORLD / 2 + dx, WORLD / 2 + dz); return s.spawn(id, 0, q.x, q.z, 1); };
    const us = ids.map((id, i) => put(id, Math.cos((i / ids.length) * Math.PI * 2) * r, Math.sin((i / ids.length) * Math.PI * 2) * r));
    const follow = (u: Unit, v: Unit) => expect(s.issue(0, { c: "order", units: [u.id], order: { t: "repair", target: v.id } })).toBeNull(); // who builds nothing guards
    us.forEach((u, i) => follow(u, us[(i + 1) % us.length]!));
    /** whether everybody stands within two minutes, and stays there for one more */
    const rests = (all = us) => {
      run(s, 1200);
      const was = all.map((u) => ({ x: u.x, z: u.z }));
      let most = 0;
      for (let i = 0; i < 600; i++) { s.step(); all.forEach((u, k) => { most = Math.max(most, Math.hypot(u.x - was[k]!.x, u.z - was[k]!.z)); }); }
      return most < 20;
    };
    return { s, us, put, follow, rests };
  };
  const many = (n: number, id: DefId = "tank") => Array<DefId>(n).fill(id);

  test("units that guard each other in a ring come to rest", () => {
    const walk: string[] = [];
    for (const [name, r, ids] of [["2 tanks", 200, many(2)], ["4 tanks", 100, many(4)], ["12 tanks", 200, many(12)], ["6 builders", 200, many(6, "engineer")]] as const) for (const seed of [2, 5, 7]) if (!ring(seed, r, ids).rests()) walk.push(`${name} map ${seed}`);
    expect(walk).toEqual([]);
  });

  test("whoever guards one of the ring comes to rest there too", () => {
    for (const seed of [2, 5, 7]) {
      const t = ring(seed, 100, many(4)), tail = t.put("tank", 250, 0);
      t.follow(tail, t.us[0]!);
      expect([seed, t.rests([...t.us, tail]), Math.hypot(tail.x - t.us[0]!.x, tail.z - t.us[0]!.z) < 80]).toEqual([seed, true, true]);
    }
  });

  test("a ring is one only while it is closed: who leaves it is followed, also by the one that stood still", () => {
    for (const seed of [2, 5, 7]) for (const k of [0, 1, 2, 3]) {
      const t = ring(seed, 100, many(4)), out = t.us[k]!, far = free(t.s, WORLD / 2, WORLD / 2 + 500), gap = (u: Unit, v: { x: number; z: number }) => Math.hypot(u.x - v.x, u.z - v.z);
      run(t.s, 300);
      t.s.issue(0, { c: "order", units: [out.id], order: { t: "move", ...far } });
      run(t.s, 600);
      for (let i = 1; i < 4; i++) expect([seed, k, i, gap(t.us[(k + 4 - i) % 4]!, t.us[(k + 5 - i) % 4]!) < 80]).toEqual([seed, k, i, true]);
      expect([seed, k, gap(out, far) < 60]).toEqual([seed, k, true]);
      t.follow(out, t.us[(k + 1) % 4]!); // closed again
      expect([seed, k, t.rests()]).toEqual([seed, k, true]);
      t.s["hurt"](out, 1e9, 1);
      t.s.step();
      const left = t.us.filter((u) => u !== out);
      t.follow(t.us[(k + 3) % 4]!, t.us[(k + 1) % 4]!); // and once more without the one that died
      expect([seed, k, t.rests(left)]).toEqual([seed, k, true]);
    }
  });

  test("builders in a ring repair each other", () => {
    for (const seed of [2, 5, 7]) {
      const t = ring(seed, 200, many(6, "engineer"));
      for (const u of t.us) u.hp = u.def.hp / 2;
      expect([seed, t.rests(), t.us.filter((u) => u.hp < u.def.hp - 1).length]).toEqual([seed, true, 0]);
    }
  });
});

describe("the script's builders", () => {
  test("a builder that helps a factory gets other work in time", () => {
    const s = duel(), b = boss(s), ai = new SkirmishAI(s, 0, "normal"), at = s.findPlacement("land_factory", b.x + 90, b.z)!, f = s.spawn("land_factory", 0, at.x, at.z, 1), rich = () => Object.assign(s.players[0]!, { metal: 900, energy: 900 });
    s.nav.setOccupied((f.cells = s["footprint"]("land_factory", at.x, at.z)!), f.id);
    s.issue(0, { c: "produce", factory: f.id, def: "tank", count: 50 });
    s.issue(0, { c: "order", units: [b.id], order: { t: "repair", target: f.id } });
    expect(until(s, () => { rich(); ai.tick(); return b.orders[0]?.t === "build"; }, 700)).toBe(true);
  });

  test("no builder stays with a factory for the rest of the match", () => {
    // a little longer than the script's own limit, because nobody is sent anywhere while metal or energy is short
    for (const [level, most] of [["normal", 1200], ["hard", 2700]] as const) {
      const s = duel(3), ai = [0, 1].map((p) => new SkirmishAI(s, p, level)), since = new Map<Order, number>();
      let longest = 0, helped = 0;
      while (!s.over && s.tick < 6000) {
        ai.forEach((a) => a.tick()); s.step(); s.fx.length = 0;
        for (const u of s.units) { const o = u.orders[0]; if (o?.t !== "repair") continue; if (!since.has(o)) { since.set(o, s.tick); helped++; } longest = Math.max(longest, s.tick - since.get(o)!); }
      }
      expect(helped).toBeGreaterThan(5);
      expect([level, longest <= most, longest >= 600]).toEqual([level, true, true]); // nor is it called away at once
    }
  }, 30000);
});

describe("the script's upgrades", () => {
  /** A base with a land factory, an army around it, builders, income, and nothing the script would want first. */
  const base = (army = 7, level: Level = "normal", brokks = 4) => {
    const s = duel(), b = boss(s), at = s.findPlacement("land_factory", b.x + 90, b.z)!, f = s.spawn("land_factory", 0, at.x, at.z, 1), ai = new SkirmishAI(s, 0, level), p = s.players[0]!;
    s.nav.setOccupied((f.cells = s["footprint"]("land_factory", at.x, at.z)!), f.id);
    const put = (id: DefId, o = 0, dx = 0, dz = 60) => { const q = free(s, b.x + dx, b.z + dz); return s.spawn(id, o, q.x, q.z, 1); };
    for (let i = 0; i < army; i++) put(i % 2 ? "tank" : "raider", 0, i * 15 - 50);
    for (let i = 0; i < brokks; i++) put("engineer", 0, 20 + i * 14, -40);
    Object.assign(p, { incM: 40, metal: 900, energy: 900 });
    /** what the script orders there now */
    const asks = () => { s["updateFog"](); ai.tick(); const def = f.queue[0]?.def ?? f.making?.def; f.queue = []; return def; };
    return { s, b, f, ai, p, put, asks };
  };

  test("it upgrades with an income, an army and nobody near", () => {
    expect(base().asks()).toBe("land_factory_2");
    expect(base(6).asks()).not.toBe("land_factory_2");
    const poor = base();
    poor.p.incM = 28;
    expect(poor.asks()).not.toBe("land_factory_2");
    for (const [id, dz, goes] of [["tank", 200, false], ["scout", 200, true], ["tank", 900, true]] as const) {
      const t = base(), foe = t.put(id, 1, 0, dz * (t.b.z < WORLD / 2 ? 1 : -1));
      t.put("radar", 0, 0, dz * 0.8 * (t.b.z < WORLD / 2 ? 1 : -1)); // seen in every case: it is the distance that counts
      t.s["updateFog"]();
      expect([id, dz, t.s.detects(0, foe), t.asks() === "land_factory_2"]).toEqual([id, dz, true, goes]);
    }
  });

  test("one factory at a time, and with two of them the other one works on", () => {
    const t = base(), at = t.s.findPlacement("land_factory", t.b.x - 120, t.b.z)!, g = t.s.spawn("land_factory", 0, at.x, at.z, 1);
    t.ai.tick();
    expect([t.f.queue[0]!.def, g.queue.length === 1 && g.queue[0]!.def !== "land_factory_2"]).toEqual(["land_factory_2", true]);
    t.f.queue = []; t.f.making = { def: "land_factory_2", progress: 0.1 };
    g.queue = [];
    t.ai.tick();
    expect([g.queue.length === 1 && g.queue[0]!.def !== "land_factory_2", t.f.queue]).toEqual([true, []]);
  });

  test("an attack early in the upgrade of its only factory calls it off, and gives the metal back", () => {
    for (const [progress, others, on] of [[0.3, 0, false], [0.6, 0, true], [0.3, 1, true]] as const) {
      const t = base();
      t.f.making = { def: "land_factory_2", progress };
      if (others) t.s.spawn("land_factory", 0, t.b.x - 150, t.b.z, 1);
      Object.assign(t.p, { metal: 100 });
      t.ai.tick();
      expect(t.f.making).not.toBeNull(); // nobody there yet
      t.put("tank", 1, 0, 200 * (t.b.z < WORLD / 2 ? 1 : -1));
      t.s["updateFog"]();
      t.ai.tick();
      expect([progress, others, !!t.f.making, Math.round(t.p.metal)]).toEqual([progress, others, on, on ? 100 : 100 + 0.3 * DEFS.land_factory_2.metal]);
    }
  });

  /** A foe that far from the factory of `t`, on the side away from the edge. `eye`: somebody of the script's stands beside it and sees it. */
  const near = (t: ReturnType<typeof base>, id: DefId, far: number, eye: boolean, dx = 0) => {
    const way = t.b.z < WORLD / 2 ? 1 : -1, foe = t.s.spawn(id, 1, t.f.x + dx, t.f.z + Math.sqrt(far * far - dx * dx) * way, 1);
    if (eye) t.s.spawn("scout", 0, foe.x + 20, foe.z, 1);
    else if (!t.s.units.some((u) => u.def.id === "radar" && u.owner === 0)) t.s.spawn("radar", 0, t.f.x, t.f.z - 60 * way, 1);
    t.s["updateFog"]();
    expect([id, far, Math.round(Math.hypot(foe.x - t.f.x, foe.z - t.f.z)), t.s.detects(0, foe), t.s.sees(0, foe)]).toEqual([id, far, far, true, eye]);
    return foe;
  };
  /** Whether the upgrade is ordered with those foes around, and whether one under way goes on. */
  const holds = (foes: DefId[], far: number, eye: boolean) => {
    const t = base();
    foes.forEach((id, i) => near(t, id, far, eye, i * 25));
    const starts = t.asks() === "land_factory_2";
    t.f.making = { def: "land_factory_2", progress: 0.3 };
    t.ai.tick();
    return [starts, !!t.f.making];
  };

  test("what can only hit aircraft neither stops an upgrade nor calls it off", () => {
    const goes = [["fighter", true], ["flak", true], ["heavy_flak", true], ["aa_tower", true], ["scout", true], ["tank", false], ["bomber", false], ["bastion", false]] as const;
    expect(goes.map(([id]) => [id, ...holds([id], 350, true)])).toEqual(goes.map(([id, on]) => [id, on, on]));
  });

  test("on radar alone it cannot tell one thing from another, so two dots stop no upgrade and three do", () => {
    const ids = ["scout", "tank", "fighter", "heavy_tank", "engineer", "aa_tower"] as const, all = (n: number, far: number) => ids.map((id) => [id, ...holds(Array<DefId>(n).fill(id), far, false)]);
    expect(all(2, 350)).toEqual(ids.map((id) => [id, true, true]));
    expect(all(3, 350)).toEqual(ids.map((id) => [id, false, false]));
    expect(all(3, 480)).toEqual(ids.map((id) => [id, true, true]));
  });

  test("a tower it has seen counts for what it is, also when it is on radar alone", () => {
    for (const [id, goes] of [["bastion", false], ["aa_tower", true]] as const) {
      const t = base(), all = [0, 1, 2, 3].map((i) => near(t, id, 350, true, i * 25));
      for (const u of t.s.units) if (u.owner === 0 && u.def.id === "scout") u.dead = true;
      t.s.spawn("radar", 0, t.f.x, t.f.z - 60 * (t.b.z < WORLD / 2 ? 1 : -1), 1);
      t.s.units = t.s.units.filter((u) => !u.dead);
      t.s["updateFog"]();
      expect(all.map((u) => [t.s.detects(0, u), t.s.sees(0, u)])).toEqual(all.map(() => [true, false]));
      expect([id, t.asks() === "land_factory_2"]).toEqual([id, goes]);
    }
  });

  test("a tower it only remembers does not stop the upgrade of a land factory", () => {
    const t = base(), tower = near(t, "bastion", 350, true);
    t.s.units = t.s.units.filter((u) => u.owner !== 0 || u.def.id !== "scout"); t.s["updateFog"]();
    expect([t.s.detects(0, tower), t.p.ghosts.has(tower.id), t.asks()]).toEqual([false, true, "land_factory_2"]);
  });

  test("an enemy near either of two land factories stops the upgrade", () => {
    for (const by of [0, 1, 2]) {
      const t = base(), way = t.b.z < WORLD / 2 ? 1 : -1, g = t.s.spawn("land_factory", 0, WORLD / 2, t.f.z, 1), at = [null, t.f, g][by];
      if (at) { const foe = t.s.spawn("tank", 1, at.x, at.z + 200 * way, 1); t.s.spawn("scout", 0, foe.x + 20, foe.z, 1); t.s["updateFog"](); expect(t.s.sees(0, foe)).toBe(true); }
      expect([by, Math.abs(g.x - t.f.x) > 500, t.asks() === "land_factory_2"]).toEqual([by, true, !at]);
    }
  });

  /** An income of 2 from the commander and 3 for each extractor, and `who` is busy with a wreck that gives more on top. */
  const reclaiming = (level: Level, mexes: number, who: "commander" | "engineer" | null) => {
    const t = base(7, level);
    for (let i = 0; i < mexes; i++) t.s.spawn("mex", 0, t.b.x, t.b.z, 1);
    if (who) {
      const u = t.s.units.find((v) => v.owner === 0 && v.def.id === who)!;
      t.s.wrecks.set(9999, { id: 9999, def: DEFS.jotun, x: u.x + 15, z: u.z, heading: 0, metal: 2000, full: 2000 });
      expect(t.s.issue(0, { c: "order", units: [u.id], order: { t: "reclaim", target: 9999 } })).toBeNull();
    }
    run(t.s, 40); // the script at easy looks every 40 ticks
    expect([level, mexes, who, Math.round(t.p.incM * 10) / 10]).toEqual([level, mexes, who, 2 + 3 * mexes + (who === "commander" ? 25 : who ? 12.5 : 0)]);
    return t;
  };

  test("metal from a wreck is no income to upgrade on", () => {
    for (const level of ["easy", "normal", "hard"] as const) {
      expect([level, reclaiming(level, 6, "commander").asks() === "land_factory_2"]).toEqual([level, false]); // 20 that lasts, 45 for now
      expect([level, reclaiming(level, 8, null).asks() === "land_factory_2"]).toEqual([level, false]); // 26 that lasts
      expect([level, reclaiming(level, 9, null).asks() === "land_factory_2"]).toEqual([level, true]); // 29 that lasts
      expect([level, reclaiming(level, 9, "commander").asks() === "land_factory_2"]).toEqual([level, true]);
    }
    // two at it at the same time: 20 that lasts and 37.5 for now
    const t = reclaiming("normal", 6, "commander"), e = t.s.units.find((u) => u.owner === 0 && u.def.id === "engineer")!;
    t.s.issue(0, { c: "order", units: [e.id], order: { t: "reclaim", target: 9999 } });
    run(t.s, 40);
    expect([t.p.incM, t.p.wreckM].map((v) => Math.round(v * 10) / 10)).toEqual([57.5, 37.5]);
    expect(t.asks()).not.toBe("land_factory_2");
  });

  test("a wreck makes no side fall between the rule for upgrades and the one for aircraft", () => {
    const flies = (level: Level, mexes: number, who: "commander" | "engineer" | null, def: DefId) => {
      const t = reclaiming(level, mexes, who);
      for (let i = 0; i < 8; i++) t.s.spawn("solar", 0, t.b.x, t.b.z, 1);
      t.s.spawn("radar", 0, t.b.x, t.b.z, 1);
      t.f.def = DEFS[def];
      Object.assign(t.p, { metal: 300, energy: 900, incE: 500 });
      t.ai.tick();
      return t.b.orders.some((o) => o.t === "build" && o.def === "air_factory");
    };
    // easy goes for aircraft from 22 and upgrades from 28: at 26 it is aircraft, wreck or no wreck
    for (const who of [null, "engineer"] as const) expect([who, flies("easy", 8, who, "land_factory"), flies("easy", 6, who, "land_factory")]).toEqual([who, true, false]);
    // normal goes for them from 40, once it has upgraded, and then a wreck helps it there: 32 and 12.5
    expect([flies("normal", 13, null, "land_factory_2"), flies("normal", 10, "engineer", "land_factory_2"), flies("normal", 10, null, "land_factory_2")]).toEqual([true, true, false]);
    expect([flies("normal", 8, "commander", "land_factory"), flies("normal", 13, null, "land_factory")]).toEqual([false, false]);
  });

  test("the builders it cannot do without come before the upgrade, the rest of them after it", () => {
    for (const [level, needs] of [["easy", 3], ["normal", 4], ["hard", 4]] as const) for (let n = 0; n <= needs; n++) {
      const t = base(7, level, n);
      for (let i = 0; i < 24; i++) t.s.spawn("mex", 0, t.b.x, t.b.z, 1); // enough to want as many builders as the level allows, up to 12
      expect([level, n, t.asks()]).toEqual([level, n, n < needs ? "engineer" : "land_factory_2"]);
    }
  });

  test("a Skjold for each aircraft in sight comes before the upgrade", () => {
    const t = base();
    for (let i = 0; i < 24; i++) t.s.spawn("mex", 0, t.b.x, t.b.z, 1);
    for (let i = 0; i < 3; i++) near(t, "bomber", 560, true, i * 25);
    for (let n = 0; n <= 3; n++) { expect([n, t.asks()]).toEqual([n, n < 3 ? "flak" : "land_factory_2"]); t.put("flak"); }
  });

  test("a factory with no upgrade ahead makes a Skjold for each aircraft on radar too", () => {
    const t = base(3); // no army for an upgrade, with the Skjolds either
    t.put("scout");
    for (let i = 0; i < 3; i++) near(t, "bomber", 480, false, i * 25);
    for (let n = 0; n <= 3; n++) { expect([n, t.asks() === "flak"]).toEqual([n, n < 3]); t.put("flak"); }
  });

  /** What a land factory of that level makes with so many aircraft in sight, and with those units of its own. No army, so it has no upgrade ahead. */
  const against = (level: "land_factory" | "land_factory_2", foe: DefId, foes: number, own: DefId[] = []) => {
    const t = base(0); t.f.def = DEFS[level]; t.p.incM = 20;
    for (const id of ["scout", ...own] as DefId[]) t.put(id);
    for (let i = 0; i < foes; i++) near(t, foe, 560, true, i * 25);
    return t;
  };

  test("against bombers an upgraded factory makes a Heimdall when as much anti-air is missing as one costs", () => {
    // 3.6 Skjolds
    expect([against("land_factory_2", "bomber", 4).asks(), against("land_factory_2", "bomber", 3).asks(), against("land_factory_2", "bomber", 4, ["flak"]).asks(), against("land_factory_2", "bomber", 5, ["flak"]).asks()]).toEqual(["heavy_flak", "flak", "flak", "heavy_flak"]);
    expect([against("land_factory", "bomber", 4).asks(), against("land_factory_2", "fighter", 4).asks()]).toEqual(["flak", "flak"]); // it takes the upgrade, and fighters do an army no harm
  });

  test("aircraft on radar alone call for a Heimdall too, once a bomber has been seen", () => {
    const asks = (seen: number) => { const t = against("land_factory_2", "bomber", seen); for (let i = seen; i < 4; i++) near(t, "bomber", 480, false, -400 - i * 15); const got = t.asks(); return [t.s.units.filter((u) => u.def.id === "bomber" && t.s.sees(0, u)).length, got]; };
    expect([asks(1), asks(0)]).toEqual([[1, "heavy_flak"], [0, "flak"]]);
  });

  test("anti-air counts by metal: as much of it as a Skjold for each aircraft, in Skjolds, in Heimdalls or in both", () => {
    const enough = (foes: number, ...own: DefId[]) => (["land_factory", "land_factory_2"] as const).map((level) => !["flak", "heavy_flak"].includes(against(level, "bomber", foes, own).asks()!));
    expect([enough(1), enough(3, "heavy_flak"), enough(4, "heavy_flak"), enough(4, "heavy_flak", "flak"), enough(5, "heavy_flak", "flak"), enough(3, "flak", "flak"), enough(3, "flak", "flak", "flak")]).toEqual([true, true, false, true, false, false, true].map((v) => [v, v]));
  });

  test("a Heimdall on order counts, so two factories do not both make one against the same bombers", () => {
    const t = against("land_factory_2", "bomber", 4), at = t.s.findPlacement("land_factory", t.b.x - 120, t.b.z)!, g = t.s.spawn("land_factory_2", 0, at.x, at.z, 1);
    t.ai.tick();
    expect([t.f, g].map((f) => f.queue[0]!.def)).toEqual(["heavy_flak", "flak"]); // half a Skjold is still missing
    t.f.queue = []; g.queue = []; g.making = { def: "heavy_flak", progress: 0.4 };
    expect(t.asks()).toBe("flak");
  });

  test("Heimdalls go along when the army attacks", () => {
    const t = base(0), team = [...Array.from({ length: 5 }, () => t.put("tank")), t.put("heavy_flak")];
    t.ai.tick();
    for (const u of team) expect([u.def.id, u.orders[0]?.t, t.ai["attacking"].has(u.id)]).toEqual([u.def.id, "attackMove", true]);
  });

  /** A base with the Jarl, some Brokks and nothing the script would build, except an extractor on each of `spots` metal spots. */
  const crewed = (level: Level = "normal", spots = 0, brokks = 4) => {
    const t = base(7, level, brokks), us = t.s.units.filter((u) => u.owner === 0 && u.def.build && u.def.cls !== "building");
    const by = [...t.s.map.spots].sort((a, c) => Math.hypot(a.x - t.b.x, a.z - t.b.z) - Math.hypot(c.x - t.b.x, c.z - t.b.z));
    for (const at of by.slice(spots)) t.s["spotTaken"].set(at.id, t.f.id);
    for (let i = 0; i < 5; i++) for (const id of ["mex", "solar"] as const) t.s.spawn(id, 0, t.b.x, t.b.z, 1);
    t.s.spawn("radar", 0, t.b.x, t.b.z, 1);
    Object.assign(t.p, { metal: 100, incE: 900 });
    /** the script's next look, with nothing done in between */
    const look = () => { t.s.tick += { easy: 40, normal: 10, hard: 5 }[level]; t.ai.tick(); };
    return { ...t, us, look, at: (f = t.f) => us.filter((u) => u.orders[0]?.t === "repair" && u.orders[0].target === f.id).length };
  };

  test("three builders help with it and no more, whether or not there is anything else to do", () => {
    for (const level of ["easy", "normal", "hard"] as const) for (const spots of [0, 8]) {
      const t = crewed(level, spots), most: number[] = [];
      expect(t.us.length).toBe(5);
      t.f.making = { def: "land_factory_2", progress: 0.1 };
      for (let i = 0; i < 1000; i++) { t.look(); most.push(t.at()); } // longer than a builder helps before it looks around
      expect([level, spots, most[0], Math.max(...most)]).toEqual([level, spots, 3, 3]);
      if (spots) expect(t.us.filter((u) => u.orders[0]?.t === "build").length).toBeGreaterThanOrEqual(2);
    }
  });

  test("who already helped the factory counts too, and any number helps with a unit", () => {
    const t = crewed();
    t.f.making = { def: "tank", progress: 0.1 };
    t.look();
    expect(t.at()).toBe(5);
    t.f.making = null;
    t.p.incM = 40;
    t.look();
    expect([t.f.queue[0]?.def, t.at()]).toEqual(["land_factory_2", 3]);
  });

  test("a builder with no room at the upgrade helps the other factory", () => {
    const t = crewed(), g = t.s.spawn("land_factory", 0, t.b.x - 200, t.b.z, 1);
    t.f.making = { def: "land_factory_2", progress: 0.1 };
    g.making = { def: "tank", progress: 0.1 };
    t.look();
    expect([t.at(), t.at(g)]).toEqual([3, 2]);
    const crew = () => t.us.filter((u) => (u.orders[0] as { target?: number }).target === t.f.id).map((u) => u.id), first = crew();
    for (let i = 0; i < 100; i++) { t.look(); expect(crew()).toEqual(first); } // those at the upgrade stay with it when their time there is up
  });

  test("when it is done or called off, its builders are free at the next look", () => {
    for (const level of ["normal", "hard"] as const) for (const end of ["done", "called off"] as const) {
      const t = crewed(level, 0, 2);
      t.f.making = { def: "land_factory_2", progress: 0.1 };
      t.look();
      expect(t.at()).toBe(3);
      if (end === "done") { t.f.making.progress = 1; t.s["finishUnit"](t.f); }
      else { near(t, "tank", 350, true); t.look(); }
      expect([level, end, !t.f.making, t.f.def.id]).toEqual([level, end, true, end === "done" ? "land_factory_2" : "land_factory"]);
      t.s["spotTaken"].clear();
      t.look();
      expect([level, end, t.at(), t.us.some((u) => u.orders[0]?.t === "build")]).toEqual([level, end, 0, true]);
    }
  });

  test("the first three extractors and two solar arrays come before helping with it", () => {
    for (const [id, left, first] of [["mex", 2, 1], ["mex", 3, 0], ["solar", 1, 1], ["solar", 2, 0]] as const) {
      const t = crewed("normal", 8);
      let n = 0;
      for (const u of t.s.units) if (u.def.id === id && ++n > left) u.dead = true;
      t.f.making = { def: "land_factory_2", progress: 0.1 };
      t.look();
      expect([id, left, t.us.slice(0, first).map((u) => (u.orders[0]?.t === "build" ? u.orders[0].def : "")), t.us.slice(first, first + 3).map((u) => u.orders[0]?.t)]).toEqual([id, left, Array(first).fill(id), Array(3).fill("repair")]);
    }
  });

  test("an upgraded factory is still its land factory", () => {
    for (const [def, builds] of [["land_factory", false], ["land_factory_2", false], ["solar", true]] as const) {
      const t = base();
      t.f.def = DEFS[def];
      for (let i = 0; i < 3; i++) for (const id of ["mex", "solar"] as const) t.s.spawn(id, 0, t.b.x, t.b.z, 1);
      t.p.incM = 10;
      t.ai.tick();
      expect([def, t.b.orders.some((o) => o.t === "build" && o.def === "land_factory")]).toEqual([def, builds]);
    }
  });

  test("it makes an Ull for each Berserk it has seen, and none before", () => {
    const t = base(), away = 500 * (t.b.z < WORLD / 2 ? 1 : -1);
    t.f.def = DEFS.land_factory_2;
    for (let i = 0; i < 9; i++) t.put("engineer");
    t.put("scout"); t.put("engineer_2");
    t.s.spawn("radar", 0, t.b.x, t.b.z, 1);
    const foe = t.put("heavy_tank", 1, 0, away), makes = () => Array.from({ length: 80 }, t.asks);
    t.s["updateFog"]();
    expect([t.s.detects(0, foe), t.s.sees(0, foe)]).toEqual([true, false]);
    const blind = makes();
    expect([blind.includes("sniper"), blind.includes("heavy_tank"), blind.includes("artillery")]).toEqual([false, true, true]); // a blip on the radar can be anything
    const look = t.put("tank", 0, 0, away * 0.9);
    expect(t.asks()).toBe("sniper");
    t.f.making = { def: "tank", progress: 0.1 };
    t.asks();
    look.dead = foe.dead = true;
    t.f.making = null;
    expect(t.asks()).toBe("sniper"); // it was busy when it saw it, and remembers
    t.put("sniper");
    expect(makes()).not.toContain("sniper");
  });

  /** A side with every builder and scout it wants, so its level 2 factories make fighting units, and Berserks it can be shown. */
  const shown = (factories = 1) => {
    const t = base(), way = t.b.z < WORLD / 2 ? 1 : -1, fs = [t.f];
    t.f.def = DEFS.land_factory_2;
    for (let i = 1; i < factories; i++) fs.push(t.s.spawn("land_factory_2", 0, t.b.x - 60 - 100 * i, t.b.z, 1));
    for (let i = 0; i < 9; i++) t.put("engineer");
    t.put("scout");
    const eye = t.s.spawn("scout", 0, WORLD / 2, WORLD / 2, 1), look = () => { t.s.units = t.s.units.filter((u) => !u.dead); t.s["updateFog"](); t.ai.tick(); };
    /** `n` Berserks stand in sight for one look, and are out of sight from then on */
    const show = (n: number) => {
      const bs = Array.from({ length: n }, (_, i) => t.s.spawn("heavy_tank", 1, eye.x + 20 * i, eye.z, 1));
      look();
      expect(bs.map((b) => t.s.sees(0, b))).toEqual(bs.map(() => true));
      for (const b of bs) b.x = b.z = t.b.z < WORLD / 2 ? WORLD - 60 : 60;
      t.s["updateFog"]();
      expect(bs.map((b) => t.s.detects(0, b))).toEqual(bs.map(() => false));
      return bs;
    };
    /** what the factories have ordered comes out, and each Ull is lost at once if `lose` */
    const out = (lose = false) => fs.flatMap((f) => { const q = f.queue.map((x) => x.def); f.queue = []; for (const id of q) if (id !== "sniper" || !lose) t.s.spawn(id, 0, t.b.x, t.b.z + 60 * way, 1); return q; });
    const ulls = (looks: number, lose = false) => { let n = 0; for (let i = 0; i < looks; i++) { look(); n += out(lose).filter((id) => id === "sniper").length; } return n; };
    return { ...t, fs, look, show, out, ulls };
  };

  test("two factories make one Ull for one Berserk, also while it is being made", () => {
    const t = shown(2);
    t.show(1);
    const orders = () => t.fs.map((f) => f.queue[0]?.def);
    expect(orders().filter((d) => d === "sniper")).toHaveLength(1);
    const f = t.fs.find((f) => f.queue[0]!.def === "sniper")!, g = t.fs.find((x) => x !== f)!;
    for (const stage of ["ordered", "being made"]) for (let i = 0; i < 20; i++) {
      if (stage === "being made") { f.queue = []; f.making = { def: "sniper", progress: 0.5 }; }
      g.queue = [];
      t.show(1);
      expect([stage, g.queue[0]!.def]).not.toEqual([stage, "sniper"]);
    }
    g.queue = [];
    t.show(2); // one more than it is making
    expect(g.queue[0]!.def).toBe("sniper");
  });

  test("Berserks shown once give one Ull each, also when those are lost, and seen again they give more", () => {
    const t = shown();
    for (let round = 0; round < 3; round++) {
      t.show(3);
      const first = t.out(true).length; // ordered while they were in sight
      expect(first).toBe(1);
      expect([round, first + t.ulls(40, true)]).toEqual([round, 3]);
    }
    let n = 0;
    for (let i = 0; i < 12; i++) { t.show(1); n += t.out(true).filter((id) => id === "sniper").length; }
    expect(n).toBe(12); // it goes on for as long as they come
  });

  test("a Berserk that stays in sight gets no second Ull while the first one lives", () => {
    const t = shown();
    for (let n = 0; n < 2; n++) { // the second one gets its own
      const b = t.s.spawn("heavy_tank", 1, WORLD / 2 + 20 * n, WORLD / 2, 1);
      expect([n, t.ulls(60), t.s.sees(0, b)]).toEqual([n, 1, true]);
    }
  });

  test("a Berserk that dies out of sight changes nothing it does", () => {
    const runs = [false, true].map((dies) => {
      const t = shown(), bs = t.show(3), made: DefId[] = t.out();
      if (dies) for (const b of bs) t.s["hurt"](b, 1e9, 0);
      for (let i = 0; i < 40; i++) { t.look(); made.push(...t.out(i % 2 > 0)); }
      return made;
    });
    expect(runs[0]!.filter((id) => id === "sniper")).toHaveLength(3);
    expect(runs[1]).toEqual(runs[0]!);
  });

  test("the long-range guns stay behind the Berserks of an attack", () => {
    for (const lead of ["heavy_tank", "tank"] as const) {
      const t = base(0), [a, u, g] = [t.put(lead), t.put("sniper", 0, 20), t.put("artillery", 0, 40)];
      for (let i = 0; i < 4; i++) t.put("tank", 0, -40);
      t.ai.tick();
      expect([lead, a.orders[0]!.t]).toEqual([lead, "attackMove"]);
      const stay = () => { for (const v of [u, g]) expect(v.orders[0]).toMatchObject(lead === "tank" ? { t: "attackMove" } : { t: "guard", target: a.id }); };
      stay();
      u.target = g.target = t.put("tank", 1, 0, 90).id; // they shoot from there
      t.ai["fight"](t.s.units.filter((v) => v.owner === 0), []);
      stay();
    }
  });

  test("a Berserk that joins the attack at home calls no gun back from the front", () => {
    const t = base(0), foe = t.s.map.starts[1]!, L = Math.hypot(foe.x - t.b.x, foe.z - t.b.z), at = (f: number) => t.put("artillery", 0, ((foe.x - t.b.x) * f) / L, ((foe.z - t.b.z) * f) / L);
    const out = at(1000), busy = at(200), prey = t.put("tank", 1, 0, 60);
    for (const g of [out, busy]) { t.ai["attacking"].add(g.id); t.s.issue(0, { c: "order", units: [g.id], order: { t: "attackMove", ...foe } }); }
    t.ai["aim"] = foe;
    busy.target = prey.id;
    const lead = t.put("heavy_tank"), near = t.put("artillery", 0, 30);
    for (let i = 0; i < 4; i++) t.put("tank", 0, -40);
    t.ai["fight"](t.s.units.filter((u) => u.owner === 0), []);
    expect(t.ai["attacking"].has(lead.id)).toBe(true);
    expect([out, busy, near].map((g) => g.orders[0]!.t)).toEqual(["attackMove", "attackMove", "guard"]);
    busy.target = 0; // it is done there, and the Berserk is close by
    t.ai["fight"](t.s.units.filter((u) => u.owner === 0), []);
    expect([out, busy, near].map((g) => g.orders[0]!.t)).toEqual(["attackMove", "guard", "guard"]);
  });

  test("when the last Berserk of an attack dies, its guns go on with the others", () => {
    for (const others of [4, 0]) for (const late of [1, 0]) {
      const t = base(0), lead = t.put("heavy_tank"), guns = [t.put("sniper", 0, 20), t.put("artillery", 0, 40)], tanks = Array.from({ length: others }, () => t.put("tank", 0, -40));
      const step = () => { t.ai.tick(); t.s.step(); };
      for (let i = 0; i < 50; i++) step();
      expect(guns.map((g) => g.orders[0])).toEqual(guns.map(() => ({ t: "guard", target: lead.id })));
      t.s["hurt"](lead, 1e9, 1);
      if (late) t.s.step(); // the guns know it is dead before the script does
      expect(guns.map((g) => g.orders.length)).toEqual(guns.map(() => 1 - late));
      while (t.s.tick % 10) t.s.step();
      t.ai.tick();
      for (const g of [...guns, ...tanks]) expect([others, late, g.def.id, g.orders[0]?.t]).toEqual([others, late, g.def.id, "attackMove"]);
      for (const g of guns) expect(g.orders[0]).toMatchObject({ x: t.ai["aim"]!.x, z: t.ai["aim"]!.z });
    }
  });

  test("when the last Berserk dies just as others join the attack, its guns go with those", () => {
    for (const late of [1, 0]) {
      const t = base(0), lead = t.put("heavy_tank"), guns = [t.put("sniper", 0, 20), t.put("artillery", 0, 40)];
      for (let i = 0; i < 4; i++) t.put("tank", 0, -40);
      t.ai.tick();
      expect(guns.map((g) => g.orders[0])).toEqual(guns.map(() => ({ t: "guard", target: lead.id })));
      t.s["hurt"](lead, 1e9, 1);
      if (late) t.s.step();
      while (t.s.tick % 10) t.s.tick++;
      const joins = t.put("tank", 0, -40);
      t.ai["waveAt"] = 0;
      t.ai.tick();
      expect(t.ai["attacking"].has(joins.id)).toBe(true);
      for (const g of [...guns, joins]) expect([late, g.def.id, g.orders[0]?.t]).toEqual([late, g.def.id, "attackMove"]);
    }
  });

  /** What `crewed` is without its loose extractors, and with three on metal spots, the nearest to home first. `from`: how many spots nearer home are left free. */
  const mines = (level: Level = "normal", from = 0) => {
    const t = base(0, level), spots = [...t.s.map.spots].sort((a, c) => Math.hypot(a.x - t.b.x, a.z - t.b.z) - Math.hypot(c.x - t.b.x, c.z - t.b.z)).slice(from, from + 3);
    const ms = [2, 0, 1].map((i) => { const m = t.s.spawn("mex", 0, spots[i]!.x, spots[i]!.z, 1); t.s["spotTaken"].set(spots[i]!.id, m.id); return m; }), [far, near, mid] = ms as [Unit, Unit, Unit];
    Object.assign(t.p, { incM: 60 });
    /** the extractors with an upgrade on order after the script's next look */
    const look = () => { t.s["updateFog"](); t.s.tick += { easy: 40, normal: 10, hard: 5 }[level]; t.ai.tick(); return [near, mid, far].map((m) => +(m.queue.length > 0 || !!m.making)).join(""); };
    return { ...t, near, mid, far, look };
  };

  test("it upgrades one extractor at a time, the nearest to home first", () => {
    for (const level of ["easy", "normal", "hard"] as const) {
      const t = mines(level);
      expect([level, t.look(), t.look()]).toEqual([level, "100", "100"]);
      t.near.queue = []; t.near.making = { def: "mex_2", progress: 0.9 }; expect(t.look()).toBe("100");
      t.near.making = null; t.near.def = DEFS.mex_2; expect([t.look(), t.look()]).toEqual(["010", "010"]);
      t.mid.queue = []; t.mid.def = DEFS.mex_2; expect(t.look()).toBe("001");
      t.far.queue = []; t.far.def = DEFS.mex_2; expect(t.look()).toBe("000");
    }
  });

  test("it upgrades none without the income, while the building crawls, or beside an armed enemy", () => {
    const orders = (set: (t: ReturnType<typeof mines>) => void) => { const t = mines(); set(t); return t.look(); };
    for (const level of ["easy", "normal", "hard"] as const) expect([level, ...[24.9, 25].map((incM) => { const t = mines(level); t.p.incM = incM; return t.look(); })]).toEqual([level, "000", "100"]);
    expect(orders((t) => { t.p.wreckM = 48; })).toBe("000"); // from a wreck, and gone in a moment
    expect(orders((t) => { t.p.eff = 0.8; })).toBe("000");
    /** `far` from the nearest, on the side away from the next */
    const foe = (id: DefId, far: number) => orders((t) => { const way = Math.atan2(t.near.x - t.mid.x, t.near.z - t.mid.z), u = t.s.spawn(id, 1, t.near.x + Math.sin(way) * far, t.near.z + Math.cos(way) * far, 1); t.s.spawn("scout", 0, u.x + 20, u.z, 1); });
    expect([foe("tank", 325), foe("tank", 335), foe("engineer", 325)]).toEqual(["010", "100", "100"]);
  });

  /** The first extractor the script orders an upgrade for, with these enemies `off` from the nearest and too far from the others. `now`: how much it knows of them. */
  const besideAt = (off: number, now: "seen" | "radar" | "remembered", ...ids: DefId[]) => {
    const t = mines("normal", 3), far = (m: Unit, p: { x: number; z: number }) => Math.hypot(m.x - p.x, m.z - p.z), at: { x: number; z: number }[] = [];
    t.s["updateFog"]();
    for (let way = 0; way < 6.28; way += 0.02) { const p = { x: t.near.x + Math.sin(way) * off, z: t.near.z + Math.cos(way) * off }; if (Math.min(p.x, p.z) > 10 && Math.max(p.x, p.z) < WORLD - 10 && far(t.mid, p) > 345 && far(t.far, p) > 345 && !ids.some((_, i) => t.s.sees(0, { owner: 1, x: p.x + i, z: p.z }))) at.push(p); }
    const { x, z } = at.sort((a, c) => far(t.b, a) - far(t.b, c))[0]!, us = ids.map((id, i) => t.s.spawn(id, 1, x + i, z, 1)), spy = now === "radar" ? undefined : t.s.spawn("scout", 0, x + 20, z, 1);
    if (now === "radar") t.s.spawn("radar", 0, t.near.x, t.near.z, 1);
    t.s["updateFog"]();
    if (now === "remembered") { t.s["hurt"](spy!, 1e9, 1); t.s.units = t.s.units.filter((u) => u !== spy); t.s["updateFog"](); }
    for (const u of us) expect([t.s.sees(0, u), t.s.detects(0, u)]).toEqual([now === "seen", now !== "remembered"]);
    return { "100": "nearest", "010": "next" }[t.look()];
  };
  const beside = (now: "seen" | "radar" | "remembered", ...ids: DefId[]) => besideAt(280, now, ...ids);

  test("beside an extractor one or two dots on the radar stop no upgrade, whatever they are, and three do", () => {
    expect((["tank", "jotun", "engineer", "scout", "fighter"] as const).map((id) => [id, beside("radar", id), beside("radar", id, id), beside("radar", id, id, id)])).toEqual((["tank", "jotun", "engineer", "scout", "fighter"] as const).map((id) => [id, "nearest", "nearest", "next"]));
  });

  test("an armed building it remembers stops the upgrade of an extractor beside it, also when nothing detects it now", () => {
    expect((["bastion", "laser_tower", "aa_tower", "solar"] as const).map((id) => [id, besideAt(150, "remembered", id)])).toEqual([["bastion", "next"], ["laser_tower", "next"], ["aa_tower", "nearest"], ["solar", "nearest"]]);
  });

  test("a tower stops the upgrade of an extractor only where it can hit it, and what can move stops it from further off", () => {
    for (const now of ["seen", "remembered"] as const) {
      expect([now, besideAt(250, now, "laser_tower"), besideAt(150, now, "laser_tower")]).toEqual([now, "nearest", "next"]);
      expect([now, ...[179, 183].map((off) => besideAt(off, now, "laser_tower")), ...[289, 293].map((off) => besideAt(off, now, "bastion"))]).toEqual([now, "next", "nearest", "next", "nearest"]); // it aims at the edge of the slab
    }
    expect([besideAt(250, "seen", "tank"), besideAt(325, "seen", "tank"), besideAt(325, "radar", "tank", "tank", "tank")]).toEqual(["next", "next", "next"]);
    const s = new Sim(7, [{ name: "a" }, { name: "b" }]), p = s.map.spots[5]!, hit = (off: number) => { s.units = []; const m = s.spawn("mex", 0, p.x, p.z, 1); s.spawn("laser_tower", 1, p.x + off, p.z, 1); run(s, 30); return m.hp < m.def.hp; };
    expect([hit(179), hit(183)]).toEqual([true, false]);
  });

  test("only what can hurt an extractor stops its upgrade: nothing that just hits aircraft, and no scout", () => {
    const stops = (...ids: DefId[]) => ids.filter((id) => beside("seen", id) === "next");
    expect(stops("fighter", "flak", "heavy_flak", "aa_tower", "scout", "engineer")).toEqual([]);
    expect(stops("raider", "tank", "bomber", "bastion", "commander")).toEqual(["raider", "tank", "bomber", "bastion", "commander"]);
  });

  test("a deep extractor counts as one: for how many builders it wants, and it gets a tower as far out", () => {
    for (const def of ["mex", "mex_2"] as const) {
      const t = crewed("normal", 0, 0), put = (n: number) => { for (let i = 0; i < n; i++) t.s.spawn(def, 0, t.b.x, t.b.z, 1); };
      for (const u of t.s.units) if (u.def.id === "mex") u.dead = true;
      t.s.units = t.s.units.filter((u) => !u.dead); put(24);
      t.p.incM = 10; // too little for an upgrade, which would come first
      let made = 0; for (let i = 0; i < 200; i++) if (t.asks() === "engineer") { made++; t.s.spawn("engineer", 0, t.b.x + 30, t.b.z, 1); }
      expect([def, made]).toEqual([def, 9]);
      const out = t.s.map.spots.map((p) => ({ p, d: Math.hypot(p.x - t.b.x, p.z - t.b.z) })).filter(({ d }) => d > 300).sort((a, b) => a.d - b.d)[0]!.p, lone = t.s.spawn(def, 0, out.x, out.z, 1);
      let tower: Order | undefined;
      for (let i = 0; i < 60 && !tower; i++) { t.p.metal = 400; for (const u of t.s.units) if (u.owner === 0 && u.def.id === "engineer") u.orders = []; t.look(); tower = t.s.units.flatMap((u) => u.orders).find((o) => o.t === "build" && o.def === "laser_tower"); }
      expect([def, !!tower && Math.hypot((tower as { x: number }).x - lone.x, (tower as { z: number }).z - lone.z) < 130]).toEqual([def, true]);
    }
  });

  test("its builders leave the extractors to themselves", () => {
    const t = crewed(), m = t.s.spawn("mex", 0, t.b.x + 60, t.b.z, 1);
    m.making = { def: "mex_2", progress: 0.1 }; t.f.making = { def: "tank", progress: 0.1 };
    for (let i = 0; i < 200; i++) { t.look(); expect([i, t.at(m), t.at()]).toEqual([i, 0, 5]); }
  });

  test("in a match both sides upgrade extractors, and never two at a time", () => {
    for (const level of ["easy", "normal", "hard"] as const) {
      const s = new Sim(9, ["A", "B"].map((name) => ({ name, incomeMul: levelIncome(level) }))), ai = [0, 1].map((p) => new SkirmishAI(s, p, level)), busy = (p: number) => s.units.filter((u) => u.owner === p && (u.making?.def === "mex_2" || u.queue.some((q) => q.def === "mex_2"))).length, deep = (p: number) => s.units.filter((u) => u.owner === p && u.def.id === "mex_2").length;
      let most = 0;
      while (!s.over && s.tick < 9000 && ![0, 1].every((p) => deep(p) >= 3)) { ai.forEach((a) => a.tick()); most = Math.max(most, busy(0), busy(1)); s.step(); s.fx.length = 0; }
      expect([level, most, deep(0) >= 3, deep(1) >= 3]).toEqual([level, 1, true, true]);
    }
  }, 30000);

  /** A base with a level 2 land factory, an air factory `g` and two Hugins. `luck`: what the script draws every time. */
  const airbase = (level: Level = "normal", luck = 0.9) => {
    const t = base(0, level), at = t.s.findPlacement("air_factory", t.b.x - 120, t.b.z)!, g = t.s.spawn("air_factory", 0, at.x, at.z, 1);
    t.s.nav.setOccupied((g.cells = t.s["footprint"]("air_factory", at.x, at.z)!), g.id);
    t.f.def = DEFS.land_factory_2;
    t.put("fighter"); t.put("fighter");
    t.ai["rng"].next = () => luck;
    /** what the script orders in the air factory at its next look */
    const flies = () => { t.s["updateFog"](); t.s.tick += { easy: 40, normal: 10, hard: 5 }[level]; t.ai.tick(); const def: DefId | null = g.queue[0]?.def ?? null; g.queue = []; return def; };
    /** an enemy aircraft well away from the base, with a scout of the script's below it or only on radar */
    const enemy = (id: DefId, eye = true) => { const way = t.b.z < WORLD / 2 ? 1 : -1, v = t.s.spawn(id, 1, t.b.x, t.b.z + 600 * way, 1); t.s.spawn(eye ? "scout" : "radar", 0, t.b.x, t.b.z + (eye ? 600 : 100) * way, 1); t.s["updateFog"](); expect([t.s.detects(0, v), t.s.sees(0, v)]).toEqual([true, eye]); return v; };
    return { ...t, g, flies, enemy };
  };

  test("it upgrades the air factory with an income, something in store, a level 2 land factory and two aircraft", () => {
    const goes = (set: (t: ReturnType<typeof airbase>) => void) => { const t = airbase(); set(t); return t.flies() === "air_factory_2"; };
    for (const level of ["easy", "normal", "hard"] as const) expect([level, ...[40, 41].map((incM) => { const t = airbase(level); t.p.incM = incM; return t.flies() === "air_factory_2"; })]).toEqual([level, false, true]);
    expect([goes((t) => { Object.assign(t.p, { incM: 60, wreckM: 25 }); }), goes((t) => { Object.assign(t.p, { incM: 60, wreckM: 15 }); })]).toEqual([false, true]);
    expect([goes((t) => { t.p.incM = 60; t.p.metal = 190; }), goes((t) => { t.p.incM = 60; t.p.metal = 210; })]).toEqual([false, true]);
    expect([goes((t) => { t.p.incM = 60; t.f.def = DEFS.land_factory; }), goes((t) => { t.p.incM = 60; t.s.units.find((u) => u.def.id === "fighter")!.dead = true; })]).toEqual([false, false]);
  });

  test("what has to be in store for aircraft and for that upgrade grows with the silos", () => {
    const makes = (metal: number, energy: number) => { const t = airbase(); Object.assign(t.p, { incM: 60, metal, capM: 5000, energy, capE: 9000 }); return t.flies(); };
    expect<(DefId | null)[]>([makes(900, 4000), makes(1100, 4000), makes(1100, 3000)]).toEqual(["bomber", "air_factory_2", null]);
  });

  test("it starts no upgrade of the air factory beside another upgrade, or with an enemy near", () => {
    const goes = (set: (t: ReturnType<typeof airbase>) => void) => { const t = airbase(); t.p.incM = 60; set(t); return t.flies() === "air_factory_2"; }, way = (t: ReturnType<typeof airbase>) => (t.b.z < WORLD / 2 ? 1 : -1);
    const other = (def: DefId, up: DefId) => goes((t) => { t.s.spawn(def, 0, t.b.x - 250, t.b.z, 1).making = { def: up, progress: 0.5 }; });
    expect([other("land_factory", "land_factory_2"), other("air_factory", "air_factory_2"), other("land_factory", "tank")]).toEqual([false, false, true]);
    const foe = (id: DefId, far: number) => goes((t) => { t.s.spawn(id, 1, t.g.x, t.g.z + far * way(t), 1); t.s.spawn("scout", 0, t.g.x + 20, t.g.z + far * way(t), 1); });
    expect([foe("tank", 380), foe("tank", 420), foe("scout", 380)]).toEqual([false, true, true]);
  });

  test("a land factory and the air factory never start their upgrades in the same look", () => {
    const starts = (set: (t: ReturnType<typeof airbase>) => void = () => {}) => {
      const t = airbase(), at = t.s.findPlacement("land_factory", t.b.x, t.b.z - 120)!, h = t.s.spawn("land_factory", 0, at.x, at.z, 1);
      for (let i = 0; i < 7; i++) t.put("tank", 0, i * 15 - 50);
      t.p.incM = 60; set(t);
      const air = t.flies(); return [h.queue[0]?.def ?? null, air];
    };
    expect<(DefId | null)[]>(starts()).toEqual(["land_factory_2", "bomber"]);
    // where the land factory makes something else first, the air factory need not wait, and the land factory waits for no one
    expect<(DefId | null)[]>(starts((t) => { t.s.units.find((u) => u.def.id === "engineer")!.dead = true; })).toEqual(["engineer", "air_factory_2"]);
    expect<(DefId | null)[]>(starts((t) => { t.enemy("fighter"); t.enemy("fighter"); })).toEqual(["flak", "air_factory_2"]);
    expect<(DefId | null)[]>(starts((t) => { t.g.making = { def: "air_factory_2", progress: 0.5 }; })).toEqual(["land_factory_2", null]);
  });

  test("short of energy it makes no aircraft but fighters against those it has seen, and does not upgrade the air factory", () => {
    const makes = (energy: number, foe?: DefId, incM = 40) => { const t = airbase(); Object.assign(t.p, { energy, incM }); if (foe) { t.enemy(foe); t.enemy(foe); } return t.flies(); };
    expect<(DefId | null)[]>([makes(390), makes(410), makes(390, "bomber")]).toEqual([null, "bomber", "fighter"]);
    expect<(DefId | null)[]>([makes(390, undefined, 60), makes(410, undefined, 60)]).toEqual([null, "air_factory_2"]);
  });

  test("an upgraded air factory goes on making aircraft: Munins, and Fafnirs up to two", () => {
    const makes = (luck: number, fafnirs = 0) => { const t = airbase("normal", luck); t.g.def = DEFS.air_factory_2; for (let i = 0; i < fafnirs; i++) t.put("heavy_bomber"); return t.flies(); };
    expect([makes(0.05), makes(0.3), makes(0.3, 1), makes(0.3, 2), makes(0.9)]).toEqual(["heavy_fighter", "heavy_bomber", "heavy_bomber", "bomber", "bomber"]);
  });

  test("it makes fighters until they are worth as much metal as the aircraft it has seen lately", () => {
    for (const [def, one, id] of [["air_factory", "fighter", "fighter"], ["air_factory_2", "heavy_fighter", "heavy_fighter"]] as const) {
      const t = airbase(); t.g.def = DEFS[def];
      for (let i = 0; i < 4; i++) t.enemy("bomber"); // 760 metal, and it has 220
      let made = 0; while (t.flies() === one && made < 20) { made++; t.put(id); }
      expect([def, made]).toEqual([def, def === "air_factory" ? 5 : 2]);
    }
    const t = airbase(), foes = [0, 1, 2].map(() => t.enemy("bomber"));
    expect(t.flies()).toBe("fighter");
    for (const v of foes) v.dead = true; t.s.units = t.s.units.filter((u) => !u.dead);
    t.s.tick += 280; expect(t.flies()).toBe("fighter");
    t.s.tick += 20; expect(t.flies()).toBe("bomber");
  });

  test("aircraft that are only dots on the radar call for no fighters and no missile towers", () => {
    for (const [eye, first] of [[true, "fighter"], [false, "bomber"]] as const) {
      const t = airbase(); for (let i = 0; i < 4; i++) t.enemy("bomber", eye);
      expect([eye, t.flies()]).toEqual([eye, first]);
      const c = crewed(); // nothing else to build
      Object.assign(c.p, { incM: 20, metal: 300 });
      c.s.spawn("bomber", 1, c.b.x, c.b.z + 600 * (c.b.z < WORLD / 2 ? 1 : -1), 1);
      if (eye) c.s.spawn("scout", 0, c.b.x, c.b.z + 600 * (c.b.z < WORLD / 2 ? 1 : -1), 1);
      c.s["updateFog"](); c.look();
      expect([eye, c.us.some((u) => u.orders.some((o) => o.t === "build" && o.def === "aa_tower"))]).toEqual([eye, eye]);
    }
  });

  test("once it has seen a bomber it does not wait for the land factory's upgrade to get an air factory", () => {
    const plans = (foe: DefId | null, incM: number, land: DefId = "land_factory") => {
      const t = crewed(); Object.assign(t.p, { incM, metal: 300 }); t.f.def = DEFS[land];
      for (let i = 0; i < 4; i++) t.s.spawn("aa_tower", 0, t.b.x, t.b.z, 1); // those come first
      if (foe) { const z = t.b.z + 600 * (t.b.z < WORLD / 2 ? 1 : -1); t.s.spawn(foe, 1, t.b.x, z, 1); t.s.spawn("scout", 0, t.b.x, z, 1); t.s["updateFog"](); }
      t.look();
      return t.us.some((u) => u.orders.some((o) => o.t === "build" && o.def === "air_factory"));
    };
    for (const land of ["land_factory", "land_factory_2"] as const) // nor does the upgrade, once done, make it wait for more income
      expect([land, plans("bomber", 21, land), plans("bomber", 20, land), plans("fighter", 21, land), plans(null, 21, land)]).toEqual([land, true, false, false, false]);
  });

  test("once it has seen a bomber, metal from a wreck counts towards the income for an air factory, before the land factory's upgrade and after it", () => {
    const flies = (wreck: boolean, bomber: boolean, land: DefId) => {
      const t = reclaiming("normal", 5, wreck ? "engineer" : null); // 17 that lasts, 29.5 with the wreck
      for (let i = 0; i < 8; i++) t.s.spawn("solar", 0, t.b.x, t.b.z, 1);
      for (const id of ["radar", "aa_tower", "aa_tower", "aa_tower", "aa_tower"] as const) t.s.spawn(id, 0, t.b.x, t.b.z, 1);
      if (bomber) { const z = t.b.z + 600 * (t.b.z < WORLD / 2 ? 1 : -1); t.s.spawn("bomber", 1, t.b.x, z, 1); t.s.spawn("scout", 0, t.b.x, z, 1); t.s["updateFog"](); }
      t.f.def = DEFS[land];
      Object.assign(t.p, { metal: 300, energy: 900, incE: 500 });
      t.ai.tick();
      return t.s.units.some((u) => u.owner === 0 && u.orders.some((o) => o.t === "build" && o.def === "air_factory"));
    };
    for (const land of ["land_factory", "land_factory_2"] as const) expect([land, flies(false, true, land), flies(true, true, land), flies(true, false, land)]).toEqual([land, false, true, false]);
  });

  test("three builders help with the air factory's upgrade too, and are free when it is done", () => {
    for (const spots of [0, 8]) { // with nothing else to do, and with metal spots to go to
      const t = crewed("normal", spots), g = t.s.spawn("air_factory", 0, t.b.x - 120, t.b.z, 1), most: number[] = [];
      g.making = { def: "air_factory_2", progress: 0.1 };
      for (let i = 0; i < 1000; i++) { t.look(); most.push(t.at(g)); }
      expect([spots, most[0], Math.max(...most), t.at(g) > 0]).toEqual([spots, 3, 3, true]);
      g.making = null; g.def = DEFS.air_factory_2; t.f.making = { def: "tank", progress: 0.1 };
      t.look();
      expect([spots, t.at(g)]).toEqual([spots, 0]);
    }
  });

  /** Two Fafnirs at the base of `t`, and buildings of the enemy's the script remembers: `far` along a line from the base, `side` across it. */
  const raid = (fafnirs: number, ...known: [DefId, number, number][]) => {
    const t = airbase(), a = Math.atan2(WORLD / 2 - t.b.x, WORLD / 2 - t.b.z), us = Array.from({ length: fafnirs }, (_, i) => t.s.spawn("heavy_bomber", 0, t.b.x + i * 30, t.b.z, 1));
    t.g.dead = true;
    const vs: Unit[] = [], know = (id: DefId, far: number, side: number) => { const v = t.s.spawn(id, 1, t.b.x + Math.sin(a) * far + Math.cos(a) * side, t.b.z + Math.cos(a) * far - Math.sin(a) * side, 1); t.p.ghosts.set(v.id, { id: v.id, def: v.def, owner: 1, x: v.x, z: v.z }); vs.push(v); };
    for (const k of known) know(...k);
    /** which of the buildings each Fafnir goes for after the script's next look */
    const look = () => { t.s.tick += 10; t.ai.tick(); return us.map((u) => (u.orders[0]?.t === "attack" ? vs.findIndex((v) => v.id === (u.orders[0] as { target: number }).target) : null)); };
    return { ...t, us, vs, know, look, go: look() };
  };

  test("two Fafnirs go together, for the building worth most for each bomb", () => {
    expect(raid(2, ["solar", 900, 0], ["fusion", 900, 100]).go).toEqual([1, 1]); // it takes two bombs
    expect(raid(2, ["solar", 900, 0], ["mex_2", 900, 100]).go.sort()).toEqual([0, 1]); // one each
    expect(raid(2, ["solar", 900, 0], ["mex_2", 900, 300]).go.sort()).toEqual([0, 1]);
    expect(raid(2, ["solar", 900, 0], ["mex_2", 900, 400]).go).toEqual([1, 1]); // the other is too far from it
    expect(raid(2, ["land_factory", 900, 0], ["mex_2", 900, 400]).go).toEqual([1, 1]); // 480 metal for two bombs, 320 for one
    expect(raid(2, ["mex_2", 1400, 0], ["mex_2", 700, 0]).go).toEqual([1, 1]);
    expect([raid(1, ["fusion", 900, 0]).go, raid(2).go]).toEqual([[null], [null, null]]);
  });

  test("a Fafnir waits until the second is near, and two under way keep to their target", () => {
    const t = raid(2), [a, b] = t.us as [Unit, Unit];
    t.know("solar", 900, 0);
    b.x = a.x - 450; expect(t.look()).toEqual([null, null]);
    b.orders = []; b.x = a.x - 350; expect(t.look()).toEqual([0, 0]);
    t.know("fusion", 900, 100); expect(t.look()).toEqual([0, 0]); // worth more, but found too late
  });

  test("they leave alone what a missile tower it knows of covers, and what lies behind one", () => {
    expect(raid(2, ["fusion", 1200, 0], ["mex", 900, -500], ["aa_tower", 1200, 280]).go).toEqual([1, 1]);
    expect(raid(2, ["fusion", 1200, 0], ["mex", 900, -500], ["aa_tower", 1200, 320]).go).toEqual([0, 0]);
    expect(raid(2, ["fusion", 1200, 0], ["mex", 900, -500], ["aa_tower", 700, 280]).go).toEqual([1, 1]);
    for (const far of [-320, 1220]) expect([far, raid(2, ["fusion", 900, 0], ["mex", 900, -500], ["aa_tower", far, 0]).go]).toEqual([far, [0, 0]]); // one behind them, or well beyond the target, is not on the way
    const t = raid(2, ["fusion", 1200, 0]); // a tower nobody has seen
    t.s.spawn("aa_tower", 1, t.vs[0]!.x + 100, t.vs[0]!.z, 1); for (const u of t.us) u.orders = [];
    t.s.tick += 10; t.ai.tick();
    expect(t.us.map((u) => u.orders[0]?.t)).toEqual(["attack", "attack"]);
  });

  test("a building that has gone since costs two Fafnirs no time: together they take the next best, or fly home", () => {
    const again = (gone: number[], ...known: [DefId, number, number][]) => {
      const t = raid(2, ...known);
      for (const i of gone) t.vs[i]!.dead = true;
      t.us.forEach((u, i) => { u.orders = []; u.x = t.b.x + (WORLD / 2 - t.b.x) * 0.9 + i * 30; u.z = t.b.z + (WORLD / 2 - t.b.z) * 0.9; });
      t.s.tick += 10; t.ai.tick();
      expect(gone.map((i) => [t.p.ghosts.has(t.vs[i]!.id), t.s.sees(0, t.vs[i]!)])).toEqual(gone.map(() => [true, false])); // it cannot know
      return t.us.map((u) => { const o = u.orders[0]; return o?.t === "attack" ? t.vs.findIndex((v) => v.id === o.target) : o?.t === "move" && Math.hypot(o.x - t.b.x, o.z - t.b.z) < 60 ? "home" : null; });
    };
    expect(again([0], ["fusion", 1500, 0], ["solar", 1500, 500])).toEqual([1, 1]);
    expect(again([0], ["mex_2", 1500, 0], ["solar", 1500, 100], ["solar", 1500, 500])).toEqual([1, 1]); // the first of two that take one bomb each
    expect(again([1], ["mex_2", 1500, 0], ["mex", 1500, 100], ["solar", 1500, 500])).toEqual([0, 0]); // the second
    expect(again([1], ["mex_2", 1500, 0], ["mex", 1500, 100], ["solar", 1500, 200])).toEqual([0, 2]);
    expect(again([0, 1], ["fusion", 1500, 0], ["solar", 1500, 500])).toEqual(["home", "home"]);
  });

  test("a Fafnir left alone flies home, stays where it is if that is near, and none joins an attack", () => {
    const t = raid(1, ["fusion", 1200, 0]), u = t.us[0]!;
    u.x = t.b.x - 350; t.look();
    expect(u.orders).toEqual([]);
    u.x = t.vs[0]!.x; u.z = t.vs[0]!.z; t.s.tick += 10; t.ai.tick();
    expect(u.orders[0]).toMatchObject({ t: "move", x: t.b.x, z: t.b.z });
    const w = raid(2), tank = w.put("tank"); w.ai["waveAt"] = 0; w.s.tick += 10; w.ai.tick();
    expect([tank, ...w.us].map((v) => w.ai["attacking"].has(v.id))).toEqual([true, false, false]);
  });

  describe("with a Sindre", () => {
    const two = (level: Level = "normal", brokks = 6) => { const t = base(7, level, brokks); t.f.def = DEFS.land_factory_2; t.put("scout"); t.p.incM = 41; return t; };
    test("one is made in the level 2 factory, before the rest of the army but after the Brokks and an Ull that is needed", () => {
      for (const level of ["easy", "normal", "hard"] as const) expect([level, two(level).asks()]).toEqual([level, "engineer_2"]);
      const poor = two(), low = two("normal", 3), foe = two(), have = two(), old = base(7, "normal", 6);
      poor.p.incM = 40; expect(poor.asks()).not.toBe("engineer_2");
      Object.assign(poor.p, { incM: 60, wreckM: 20 }); expect(poor.asks()).not.toBe("engineer_2"); // a wreck does not last
      poor.p.wreckM = 19; expect(poor.asks()).toBe("engineer_2");
      expect(low.asks()).toBe("engineer");
      const v = foe.put("heavy_tank", 1, 0, 150); expect(foe.asks()).toBe("sniper"); v.dead = true; expect(foe.asks()).toBe("engineer_2");
      const s = have.put("engineer_2"); expect(Array.from({ length: 20 }, have.asks)).not.toContain("engineer_2");
      s.dead = true; expect(have.asks()).toBe("engineer_2");
      old.put("scout"); expect(Array.from({ length: 20 }, old.asks)).not.toContain("engineer_2");
    });

    test("with two level 2 factories it makes one, also while that is being made", () => {
      for (const [mine, other] of [["free", "free"], ["busy", "free"], ["free", "busy"]] as const) {
        const t = two(), g = t.s.spawn("land_factory_2", 0, t.b.x - 200, t.b.z, 1), making = () => ({ def: "engineer_2" as const, progress: 0.5 });
        if (mine === "busy") t.f.making = making();
        if (other === "busy") g.making = making();
        for (let i = 0; i < 20; i++) { t.s["updateFog"](); t.ai.tick(); for (const f of [t.f, g]) f.queue = f.queue.filter((q) => q.def === "engineer_2"); }
        expect([mine, other, [t.f, g].map((f) => f.queue.length + (f.making ? 1 : 0)).reduce((n, k) => n + k)]).toEqual([mine, other, 1]);
      }
    });

    /** What the base of `t` begins at the next look, with that income and store. */
    const rich = (who: DefId[], stands: DefId[], metal = 701, incM = 46, room = true, wreckM = 0) => {
      const t = crewed(); for (const u of t.us) if (u !== t.b) u.dead = true;
      t.f.queue = [{ def: "tank" } as never];
      const us = who.map((id) => t.put(id)); for (const id of stands) t.s.spawn(id, 0, t.b.x, t.b.z, 1);
      t.b.orders = [{ t: "move", x: 1024, z: 1024 }]; // he is busy
      Object.assign(t.p, { metal, incM, wreckM });
      const real = t.s.findPlacement.bind(t.s); if (!room) t.s.findPlacement = (id, x, z, max = 340, ...rest) => (max === 600 ? real(id, x, z, max, ...rest) : null);
      t.look(); return us.flatMap((u) => u.orders.map((o) => (o.t === "build" ? o.def : o.t)));
    };
    test("it starts a fusion plant when it is rich, a Forge once that stands, and looks further out for a place than for anything else", () => {
      expect(rich(["engineer_2"], [])).toEqual(["fusion"]);
      expect(rich(["engineer_2"], [], 701, 46, false)).toEqual(["fusion"]);
      expect(rich(["engineer_2"], [], 701, 46, true, 30)).toEqual(["fusion"]); // what comes from wrecks counts here
      expect(rich(["engineer_2"], ["fusion"])).toEqual(["forge"]);
      expect(rich(["engineer_2"], ["fusion"], 701, 46, false)).toEqual(["forge"]);
      expect(rich(["engineer_2", "engineer_2"], ["fusion"], 1000, 71)).toEqual(["forge", "fusion"]);
      expect(rich(["engineer_2", "engineer_2"], ["fusion"], 1000, 69)[1]).not.toBe("fusion");
      expect(rich(["engineer_2", "engineer_2"], [])[1]).not.toBe("fusion"); // one is planned already
      for (const [metal, incM] of [[700, 46], [1000, 45]] as const) for (const stands of [[], ["fusion"]] as const) expect([metal, incM, rich(["engineer_2"], [...stands], metal, incM).filter((id) => id === "fusion" || id === "forge")]).toEqual([metal, incM, []]);
    });
    test("with a very large income it does not wait for the store to fill", () => {
      for (const [stands, want] of [[[], "fusion"], [["fusion"], "forge"]] as [DefId[], DefId][]) for (const [incM, begins] of [[91, true], [90, false]] as const) expect([want, incM, rich(["engineer_2"], stands, 100, incM).includes(want)]).toEqual([want, incM, begins]);
    });
    test("nobody else is asked to", () => {
      for (const stands of [[], ["fusion"]] as const) { const got = rich(["engineer", "engineer"], [...stands], 1000, 80); expect([got.includes("fusion"), got.includes("forge")]).toEqual([false, false]); }
    });

    test("a Sindre stays near home, and leaves the far metal spots to the Brokks", () => {
      for (const id of ["engineer", "engineer_2"] as const) {
        const t = crewed(), u = t.put(id); for (const v of t.us) if (v !== t.b) v.dead = true;
        for (const p of t.s.map.spots) if (Math.hypot(p.x - t.b.x, p.z - t.b.z) > 500) t.s["spotTaken"].delete(p.id);
        Object.assign(t.p, { metal: 50, eff: 0.5 }); t.look(); // short of metal, and then a Brokk always goes for one
        expect([id, u.orders.some((o) => o.t === "build" && o.def === "mex")]).toEqual([id, id === "engineer"]);
      }
    });

    /** A rich base where the Jarl, a Brokk and a Sindre are free. `sites`: what stands there, how far from home, and how much of it is done. */
    const left = (sites: [DefId, number, number][], sindres = 1, metal = 1000, incM = 46) => {
      const t = crewed("normal", 0, 1), side = t.b.x < WORLD / 2 ? 1 : -1, us = Array.from({ length: sindres }, () => t.put("engineer_2"));
      const stand = (id: DefId, far: number, progress: number) => { const at = t.s.findPlacement(id, t.b.x + side * far, t.b.z)!, v = t.s.spawn(id, 0, at.x, at.z, progress); t.s.nav.setOccupied((v.cells = t.s["footprint"](id, at.x, at.z)!), v.id); return v; };
      const vs = sites.map((q) => stand(...q));
      t.f.queue = [{ def: "tank" } as never];
      Object.assign(t.p, { metal, incM });
      /** an enemy tower it knows of */
      const tower = (at: { x: number; z: number }) => t.p.ghosts.set(1e6, { id: 1e6, def: DEFS.laser_tower, owner: 1, x: at.x + 60, z: at.z });
      /** what a builder is on its way to: the number of a site, or a new plant or Forge */
      const to = (u: Unit) => { const o = u.orders[0]; if (!o) return null; const i = vs.findIndex((v) => (o.t === "repair" && o.target === v.id) || (o.t === "build" && o.def === v.def.id && Math.hypot(o.x - v.x, o.z - v.z) < 2)); return i >= 0 ? i : o.t === "build" && (o.def === "fusion" || o.def === "forge") ? o.def : null; };
      return { ...t, sindres: us, vs, stand, tower, to, go: () => { t.look(); return us.map(to); }, others: () => t.us.map(to) };
    };

    test("it begins no fusion plant and no Forge beside an armed enemy it knows of, but other buildings as before", () => {
      for (const plant of [false, true]) for (const what of ["tank", "tower", "nobody"] as const) for (const where of ["there", "at home"] as const) {
        const t = left(plant ? [["fusion", 200, 1]] : []), place = t.s.findPlacement("forge", t.b.x, t.b.z - 500 * Math.sign(t.b.z - WORLD / 2))!, at = where === "there" ? place : t.b;
        t.s.findPlacement = () => place;
        if (what === "tank") { t.s.spawn("tank", 1, at.x + 60, at.z, 1); t.s.spawn("raider", 0, at.x + 90, at.z, 1); t.s["updateFog"](); }
        if (what === "tower") t.tower(at);
        expect([plant, what, where, t.go()[0]]).toEqual([plant, what, where, where === "there" && what !== "nobody" ? null : plant ? "forge" : "fusion"]);
      }
      const t = left([]), place = t.s.findPlacement("solar", t.b.x, t.b.z)!;
      t.s.findPlacement = () => place; t.tower(place); t.p.incE = 0;
      t.look(); expect(t.sindres[0]!.orders[0]).toMatchObject({ t: "build", def: "solar", ...place });
    });

    test("with less than a plant takes it begins a bastion, but not beside an armed enemy, and the Jarl and the Brokks are not even asked to", () => {
      const begins = (u: Unit) => u.orders.some((o) => o.t === "build" && o.def === "bastion");
      for (const [n, enemy] of [[1, false], [1, true], [0, false]] as const) {
        const t = left([], n, 450, 40), refused: string[] = [], issue = t.s.issue.bind(t.s), place = t.s.findPlacement("bastion", t.b.x, t.b.z - 500 * Math.sign(t.b.z - WORLD / 2))!;
        t.s.issue = (p, c) => { const no = issue(p, c); if (no) refused.push(no); return no; };
        if (enemy) { t.s.findPlacement = () => place; t.tower(place); }
        t.go(); expect([n, enemy, t.sindres.map(begins)]).toEqual([n, enemy, n ? [!enemy] : []]);
        for (let i = 0; i < 20; i++) { for (const u of t.us) u.orders = []; t.look(); expect([n, enemy, t.us.some(begins)]).toEqual([n, enemy, false]); }
        expect([n, enemy, refused]).toEqual([n, enemy, []]);
      }
    });

    test("a Sindre goes on with a plant or a Forge that was left, and nobody else does", () => {
      for (const id of ["fusion", "forge"] as const) {
        const stands: [DefId, number, number][] = id === "forge" ? [["fusion", 250, 1]] : [], n = stands.length;
        const t = left([...stands, [id, 450, 0.4]]), two = left([...stands, [id, 450, 0.4]], 2), none = left([...stands, [id, 200, 0.4]], 0);
        expect([id, t.go(), t.others()]).toEqual([id, [n], [null, null]]);
        expect([id, two.go()]).toEqual([id, [n, null]]);
        none.go(); expect([id, none.others()]).toEqual([id, [null, null]]);
        for (const [metal, incM] of [[700, 46], [1000, 45]] as const) { const poor = left([...stands, [id, 450, 0.4]], 1, metal, incM); expect([id, metal, incM, poor.go(), poor.others()]).toEqual([id, metal, incM, [null], [null, null]]); }
      }
      const t = left([["bastion", 300, 0.4]]); expect([t.go(), t.others()]).toEqual([["fusion"], [null, null]]); // nothing else is gone on with
    });

    test("of what was left it takes the plant before the Forge, as when it begins them, and first the one that is furthest along", () => {
      expect(left([["forge", 250, 0.8], ["fusion", 450, 0.2]]).go()).toEqual([1]);
      expect(left([["forge", 250, 0.8]]).go()).toEqual(["fusion"]); // the plant that stood is gone
      expect(left([["fusion", 200, 1], ["fusion", 400, 0.8], ["forge", 550, 0.2]]).go()).toEqual([2]);
      expect(left([["fusion", 200, 0.2], ["fusion", 450, 0.6]]).go()).toEqual([1]);
      expect(left([["fusion", 450, 0.6]], 2, 1000, 71).go()).toEqual([0, "fusion"]); // with the income for two, not both to the same one
      const t = left([["fusion", 200, 1], ["forge", 350, 1], ["fusion", 500, 0.8]]);
      expect(t.go()).toEqual([null]); // it would not begin a second one either
      t.p.incM = 71; t.sindres[0]!.orders = []; expect(t.go()).toEqual([2]);
    });

    test("what was left beside an enemy is let be, and it begins another somewhere else", () => {
      for (const id of ["fusion", "forge"] as const) {
        const t = left([...(id === "forge" ? [["fusion", 250, 1] as [DefId, number, number]] : []), [id, 600, 0.9]]), site = t.vs.at(-1)!;
        t.tower(site);
        expect([id, t.go(), t.others()]).toEqual([id, [id], [null, null]]);
      }
    });

    test("only what can hurt a fusion plant or a Forge keeps it from one, and a dot on the radar does not say what it is", () => {
      // what is there, how far away, and whether that stops it
      const seen: [DefId, number, boolean][] = [["tank", 240, true], ["tank", 280, false], ["scout", 60, false], ["flak", 60, false], ["bomber", 60, false]];
      const remembered: [DefId, number, boolean][] = [["bastion", 310, true], ["bastion", 350, false], ["aa_tower", 60, false]];
      const dots: [DefId[], number, boolean][] = [[["tank"], 100, false], [["tank", "tank"], 100, false], [["engineer", "engineer", "engineer"], 100, true]];
      const cases = [...seen.map(([id, far, stops]) => ({ how: "seen", ids: [id], far, stops })), ...remembered.map(([id, far, stops]) => ({ how: "remembered", ids: [id], far, stops })), ...dots.map(([ids, far, stops]) => ({ how: "a dot", ids, far, stops }))];
      const all = (["a new place", "a left site"] as const).flatMap((where) => (["fusion", "forge"] as const).flatMap((id) => cases.map((c) => ({ where, id, ...c }))));
      const line = ({ where, id, how, ids, far }: (typeof all)[number], stops: boolean) => `${id}, ${where}, ${how}: ${ids.join()} at ${far}: ${stops ? "stopped" : "goes"}`;
      expect(all.map((c) => {
        const { where, id, how, ids, far } = c;
        const stands: [DefId, number, number][] = id === "forge" ? [["fusion", 200, 1]] : [], t = left(where === "a left site" ? [...stands, [id, 450, 0.4]] : stands), side = t.b.x < WORLD / 2 ? 1 : -1;
        const at = where === "a left site" ? t.vs.at(-1)! : t.s.findPlacement(id, t.b.x, t.b.z - 500 * Math.sign(t.b.z - WORLD / 2))!, x = at.x + side * far;
        if (where === "a new place") t.s.findPlacement = () => ({ x: at.x, z: at.z });
        if (how === "remembered") t.p.ghosts.set(1e6, { id: 1e6, def: DEFS[ids[0]!], owner: 1, x, z: at.z });
        else { const foes = ids.map((d) => t.s.spawn(d, 1, x, at.z, 1)); if (how === "seen") t.s.spawn("raider", 0, x, at.z, 1); t.s["updateFog"](); expect(foes.map((f) => [t.s.detects(0, f), t.s.sees(0, f)])).toEqual(foes.map(() => [true, how === "seen"])); }
        const to = t.go()[0];
        return line(c, to !== (where === "a left site" ? t.vs.length - 1 : id));
      })).toEqual(all.map((c) => line(c, c.stops)));
    });

    test("it stays with what was left until that is done, also when it gets poor", () => {
      const t = left([["fusion", 450, 0.1]]), u = t.sindres[0]!, site = t.vs[0]!;
      t.b.x = 1900; t.b.z = 1900; for (const v of t.us) if (v !== t.b) v.dead = true;
      t.go(); const o = u.orders[0]!;
      expect(t.to(u)).toBe(0);
      while (site.progress < 1 && t.s.tick < 3000) { Object.assign(t.p, { metal: 300, energy: 900, incM: 5 }); t.ai.tick(); if (site.progress < 1) expect(u.orders[0]).toBe(o); t.s.step(); }
      expect([site.progress, t.s.units.filter((v) => v.def.id === "fusion").length, t.s.tick > 700]).toEqual([1, 1, true]);
    });

    test("what a Sindre cannot get to does not keep it from beginning another, and the next Sindre tries again", () => {
      const t = left([["fusion", 550, 0.5]]), u = t.sindres[0]!, site = t.vs[0]!, wall = Array.from({ length: COLS * COLS }, (_, i) => i).filter((i) => { const c = t.s.nav.center(i), d = Math.hypot(c.x - site.x, c.z - site.z); return d > 170 && d < 200; });
      t.s.nav.setOccupied(wall, 1e6);
      expect(t.go()).toEqual([0]);
      expect(until(t.s, () => !u.orders.length, 1500)).toBe(true);
      Object.assign(t.p, { metal: 1000, incM: 46, incE: 900 });
      for (const v of t.us) v.orders = []; // free as well, and still not the ones to go
      t.s.tick -= t.s.tick % 10; expect(t.go()).toEqual(["fusion"]);
      u.dead = true; const next = t.put("engineer_2"); t.look(); expect(t.to(next)).toBe(0);
    });

    test("its Forge makes a Jotun when the store and half a minute of income pay for one, and a Fenrir when not", () => {
      const makes = (metal: number, incM: number) => { const t = left([["forge", 450, 1]], 1, metal, incM); t.go(); return t.vs[0]!.queue.map((q) => q.def); };
      expect([makes(2200, 100), makes(2199, 100), makes(700, 150), makes(700, 149), makes(5200, 0), makes(0, 50)]).toEqual([["jotun"], ["fenrir"], ["jotun"], ["fenrir"], ["jotun"], ["fenrir"]]);
    });

    test("in a match it gets to a fusion plant, a Forge and a giant, also when it makes Heimdalls on the way", () => {
      const s = duel(190), ai = [0, 1].map((p) => new SkirmishAI(s, p, "normal")), got = new Set<string>();
      while (!s.over && s.tick < 12000 && !got.has("jotun") && !got.has("fenrir")) { ai.forEach((a) => a.tick()); s.step(); s.fx.length = 0; for (const u of s.units) if (u.progress >= 1) got.add(u.def.id); }
      expect(["heavy_flak", "engineer_2", "fusion", "forge", "fenrir"].filter((id) => !got.has(id))).toEqual([]);
    }, 60000);
  });

  test("in a match it upgrades its air factory and bombs with what comes out of it", () => {
    const s = duel(31), ai = [0, 1].map((p) => new SkirmishAI(s, p, "normal")), got = new Set<string>();
    let bombs = 0;
    while (!s.over && s.tick < 9000 && !(bombs && got.has("heavy_fighter"))) {
      ai.forEach((a) => a.tick()); s.step(); s.fx.length = 0;
      for (const u of s.units) got.add(u.def.id);
      bombs += s.projectiles.filter((q) => q.damage === DEFS.heavy_bomber.weapon!.damage).length;
    }
    expect([!s.over, got.has("air_factory_2"), got.has("heavy_fighter"), got.has("heavy_bomber"), bombs > 0]).toEqual([true, true, true, true, true]);
  }, 30000);

  test("when the upgraded factory falls, it builds a new one and upgrades that too", () => {
    const s = duel(3), ai = new SkirmishAI(s, 0, "normal"), two = () => s.units.find((u) => u.owner === 0 && u.def.id === "land_factory_2"), step = () => { boss(s, 1).hp = 1e9; ai.tick(); s.step(); s.fx.length = 0; return !!two(); };
    let i = 0;
    while (!step() && i++ < 6000);
    const first = two()!;
    s["hurt"](first, 1e9, 1);
    s.step();
    expect(two()).toBeUndefined();
    i = 0;
    while (!step() && i++ < 6000);
    expect(two()!.id).toBeGreaterThan(first.id);
  }, 30000);

  test("each level gets to a level 2 factory and a Berserk", () => {
    for (const level of ["easy", "normal", "hard"] as const) {
      const s = new Sim(15, ["A", "B"].map((name) => ({ name, incomeMul: levelIncome(level) }))), ai = [0, 1].map((p) => new SkirmishAI(s, p, level)), has = (id: DefId) => [0, 1].every((p) => got.has(`${p} ${id}`)), got = new Set<string>();
      let early = 0;
      while (!s.over && s.tick < 9000 && !has("heavy_tank")) { ai.forEach((a) => a.tick()); s.step(); s.fx.length = 0; for (const u of s.units) { got.add(`${u.owner} ${u.def.id}`); if (level !== "easy" && u.def.id === "air_factory" && !got.has(`${u.owner} land_factory_2`)) early++; } }
      expect([level, has("land_factory_2"), has("heavy_tank"), early]).toEqual([level, true, true, 0]); // and to no aircraft before that, but for easy, which upgrades late
    }
  }, 30000);
});
