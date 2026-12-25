import { describe, expect, test } from "bun:test";
import { CELL, DEFS, type DefId } from "../src/sim/defs.ts";
import { Sim, type Order, type Unit } from "../src/sim/sim.ts";

const duel = (seed: number) => new Sim(seed, [{ name: "a" }, { name: "b" }]);
const worth = (id: DefId, metal: number) => Array<DefId>(Math.round(metal / DEFS[id].metal)).fill(id);

/** Open ground near the middle of the map. */
function open(s: Sim): { x: number; z: number } {
  let best = { x: 0, z: 0 }, least = Infinity;
  for (let x = 600; x < 1450; x += 64) for (let z = 600; z < 1450; z += 64) {
    let blocked = 0;
    for (let i = -10; i <= 10; i += 2) for (let j = -10; j <= 10; j += 2) if (s.nav.blockedAt(x + i * 16, z + j * 16)) blocked++;
    if (blocked < least) { least = blocked; best = { x, z }; }
  }
  return best;
}

/** Aircraft of the first player in the air, in rows, `far` from a place in the direction `a` and on their way to it. */
function wing(s: Sim, ids: DefId[], at: { x: number; z: number }, a: number, far: number): Unit[] {
  const row = Math.max(2, Math.ceil(Math.sqrt(ids.length * 2))), gap = DEFS[ids[0]!].radius * 2.6;
  return ids.map((id, i) => {
    const back = far + Math.floor(i / row) * gap, side = ((i % row) - (Math.min(row, ids.length) - 1) / 2) * gap;
    const u = s.spawn(id, 0, at.x + Math.sin(a) * back + Math.cos(a) * side, at.z + Math.cos(a) * back - Math.sin(a) * side, 1);
    u.heading = a + Math.PI; u.speed = u.def.speed; u.y = s.height(u.x, u.z) + 62;
    return u;
  });
}
const ring = (s: Sim, at: { x: number; z: number }, n: number, r: number) => { for (let i = 0; i < n; i++) s.spawn("aa_tower", 1, at.x + Math.sin((i / n) * 2 * Math.PI) * r, at.z + Math.cos((i / n) * 2 * Math.PI) * r, 1); };

/** Whether bombers break something in one run: before any of them drops a second time. */
function oneRun(s: Sim, team: Unit[], v: Unit): { broke: boolean; drops: number } {
  s.players[0]!.ghosts.set(v.id, { id: v.id, def: v.def, owner: 1, x: v.x, z: v.z });
  expect(s.issue(0, { c: "order", units: team.map((u) => u.id), order: { t: "attack", target: v.id } })).toBeNull();
  const was = new Map(team.map((u) => [u, u.reload])), dropped = new Set<Unit>();
  for (let i = 0; i < 1500 && !v.dead && (s.projectiles.length || team.some((u) => !u.dead)); i++) {
    s.step(); s.fx.length = 0;
    for (const u of team) {
      if (!u.dead && u.reload > was.get(u)! + 1) { if (dropped.has(u)) return { broke: false, drops: dropped.size }; dropped.add(u); }
      was.set(u, u.reload);
    }
  }
  return { broke: v.dead, drops: dropped.size };
}

describe("a Fafnir", () => {
  test("does about a sixth of its damage to anything that is not a building, a commander too, and all of it to one still under construction", () => {
    const w = DEFS.heavy_bomber.weapon!, s = duel(7), at = open(s), solar = s.spawn("solar", 1, at.x, at.z, 1), site = s.spawn("solar", 1, at.x, at.z + 200, 0.5), tank = s.spawn("heavy_tank", 1, at.x + 200, at.z, 1), jarl = s.commander(1)!;
    expect(Math.round(w.damage / w.toUnits!)).toBe(6);
    s.step(); solar.hp = site.hp = tank.hp = 1e5; jarl.hp = 1e5; jarl.x = at.x - 200; jarl.z = at.z;
    for (const v of [solar, site, tank, jarl]) {
      const [f] = wing(s, ["heavy_bomber"], v, 1, 200) as [Unit], was = v.hp;
      s.players[0]!.ghosts.set(v.id, { id: v.id, def: v.def, owner: 1, x: v.x, z: v.z }); s.issue(0, { c: "order", units: [f.id], order: { t: "attack", target: v.id } });
      for (let i = 0; i < 100 && v.hp > was - 100; i++) s.step();
      expect([v.def.id, v.progress, Math.round(was - v.hp)]).toEqual([v.def.id, v === site ? 0.5 : 1, v === solar || v === site ? w.damage : w.toUnits!]);
      f.dead = true;
    }
  });

  test("breaks only the middle one of nine adjoining solar arrays with one bomb", () => {
    const edge = DEFS.solar.size * CELL, nine = [0, -1, 1].flatMap((i) => [0, -1, 1].map((j) => [i * edge, j * edge] as const)); // the middle one first
    for (const seed of [1, 2, 3, 4, 5]) {
      const s = duel(seed), spots = Array.from({ length: 900 }, (_, i) => s.snap("solar", 600 + (i % 30) * 28, 600 + Math.floor(i / 30) * 28));
      const at = spots.find((p) => nine.every(([x, z]) => s.canPlace("solar", p.x + x, p.z + z)))!, field = nine.map(([x, z]) => s.spawn("solar", 1, at.x + x, at.z + z, 1));
      expect(oneRun(s, wing(s, ["heavy_bomber"], at, 1, 300), field[0]!)).toEqual({ broke: true, drops: 1 });
      expect([seed, field.filter((u) => !u.dead).length]).toEqual([seed, 8]);
    }
  });

  /** Two Fafnirs over a land factory with three tanks beside it: how much of each they have destroyed once both have dropped twice. */
  const over = (seed: number, order: (at: { x: number; z: number }) => Order) => {
    const s = duel(seed), at = open(s), v = s.spawn("land_factory", 1, at.x, at.z, 1), a = seed * 1.7;
    const tanks = [-1, 0, 1].map((i) => s.spawn("tank", 1, at.x + Math.sin(a + i * 0.5) * 70, at.z + Math.cos(a + i * 0.5) * 70, 1)), team = wing(s, ["heavy_bomber", "heavy_bomber"], at, a, 500);
    expect(s.issue(0, { c: "order", units: team.map((u) => u.id), order: order(at) })).toBeNull();
    let drops = 0;
    for (let i = 0, was = [0, 0]; i < 600 && !v.dead && drops < 4; i++) { s.step(); team.forEach((u, k) => { if (u.reload > was[k]! + 1) drops++; was[k] = u.reload; }); }
    for (let i = 0; i < 10; i++) s.step(); // the last bomb falls
    return { broke: v.dead, tanks: tanks.filter((u) => u.hp < u.def.hp).length };
  };
  test("sent at a factory with an attack-move or a patrol, two of them break it and not the tanks in front of it", () => {
    for (const t of ["attackMove", "patrol"] as const) {
      const ends = Array.from({ length: 10 }, (_, i) => over(i + 1, (at) => ({ t, ...at })));
      expect([t, ends.filter((e) => e.broke).length]).toEqual([t, 10]);
      expect([t, ends.filter((e) => e.tanks).length]).toEqual([t, 0]);
    }
  });

  test("without an order goes for a building before a unit: as far off, a little further off, and when it comes into sight behind the unit it is after", () => {
    /** What one that hovers has hit first, with a tank on one side of it and a solar array on the other, or behind the tank once it goes for that. */
    const first = (seed: number, tank: number, solar: number, late = false, id: DefId = "heavy_bomber") => {
      const s = duel(seed), at = open(s), v = s.spawn("tank", 1, at.x + tank, at.z, 1), u = s.spawn(id, 0, at.x, at.z, 1), put = (x: number) => s.spawn("solar", 1, at.x + x, at.z, 1);
      let b = late ? undefined : put(-solar);
      for (let i = 0; i < 300; i++) {
        s.step();
        if (!b && u.target === v.id) b = put(solar);
        if (v.hp < v.def.hp || (b && b.hp < b.def.hp)) return v.hp < v.def.hp ? "tank" : "solar";
      }
      return "nothing";
    };
    for (const seed of [1, 2, 3, 4, 5]) {
      expect([first(seed, 120, 120), first(seed, 10, 90), first(seed, 100, 180, true)]).toEqual(["solar", "solar", "solar"]);
      expect(first(seed, 120, 900)).toBe("tank"); // no building in reach
      expect(first(seed, 120, 120, false, "bomber")).toBe("tank"); // a Valkyrie does the same to both
    }
  });

  test("on guard bombs the units under it as often with a building near as without", () => {
    /** How often two that guard a heavy tank drop a bomb while four tanks attack it. */
    const drops = (id?: DefId, far = 0) => {
      let n = 0;
      for (let seed = 1; seed <= 6; seed++) {
        const s = duel(seed), at = open(s), own = s.spawn("heavy_tank", 0, at.x, at.z, 1), team = [-20, 20].map((x) => s.spawn("heavy_bomber", 0, at.x + x, at.z, 1));
        const tanks = [0, 1, 2, 3].map((i) => s.spawn("tank", 1, at.x + Math.sin(i * 1.57) * 60, at.z + Math.cos(i * 1.57) * 60, 1));
        if (id) s.spawn(id, 1, at.x, at.z - far, 1);
        for (let i = 0; i < 4; i++) s.step(); // until they see each other
        expect(s.issue(0, { c: "order", units: team.map((u) => u.id), order: { t: "guard", target: own.id } })).toBeNull();
        expect(s.issue(1, { c: "order", units: tanks.map((u) => u.id), order: { t: "attack", target: own.id } })).toBeNull();
        for (let i = 0, was = [0, 0]; i < 600 && !own.dead && tanks.some((u) => !u.dead); i++) { s.step(); team.forEach((u, k) => { if (u.reload > was[k]! + 1) n++; was[k] = u.reload; }); }
      }
      return n;
    };
    const alone = drops();
    expect(alone).toBeGreaterThanOrEqual(12);
    expect(drops("radar", 200)).toBe(alone);
  });

  test("leaves what is within a bomb's reach alone only for a target its order takes it to, or, on the way somewhere and on guard, for a building it is about to cross, and bombs a building before a unit", () => {
    const far = 150, rim = DEFS.heavy_bomber.weapon!.range + DEFS.land_factory.radius * 0.6;
    /**
     * What one over a place bombs or flies to there, with a factory and a tank at these distances from it. The factory is to the right, `side` off the line.
     * The bomber heads left and what it moves to or guards is on the left, unless `heads` or `goes` is 1. `also`: a second factory, that far to the right.
     */
    const does = (order: string, factory: number | null, tank: number | null, { id = "heavy_bomber" as DefId, side = 0, heads = -1, goes = -1, also = 0 } = {}) => {
      const s = duel(3), at = open(s), u = s.spawn(id, 0, at.x, at.z, 1), own = s.spawn(order === "guard a building" ? "solar" : "engineer", 0, at.x + goes * 300, at.z, 1), go = { x: at.x + goes * 400, z: at.z };
      if (also) s.spawn("land_factory", 1, at.x + also, at.z, 1);
      const b = factory === null ? null : s.spawn("land_factory", 1, at.x + factory, at.z + side, 1), t = tank === null ? null : s.spawn("tank", 1, at.x, at.z + tank, 1);
      const orders: Record<string, Order[]> = { none: [], move: [{ t: "move", ...go }], "attack-move": [{ t: "attackMove", ...go }], patrol: [{ t: "patrol", ...go }], "guard a unit": [{ t: "guard", target: own.id }], "guard a building": [{ t: "guard", target: own.id }], "attack the factory": [{ t: "attack", target: b?.id ?? 0 }], "attack the tank": [{ t: "attack", target: t?.id ?? 0 }], "guard, then attack the factory": [{ t: "guard", target: own.id }, { t: "attack", target: b?.id ?? 0 }] };
      for (let i = 0; i < 12; i++) {
        // held in place and slow, so that only the order, the directions and the distances count
        u.x = at.x; u.z = at.z; u.heading = (heads * Math.PI) / 2; u.speed = 20; u.hp = u.def.hp; u.pass = 0;
        if (b) b.hp = b.def.hp; if (t) { t.x = at.x; t.z = at.z + tank!; t.reload = 9; t.hp = t.def.hp; }
        if (i < 4) { u.reload = 9; u.orders = []; u.target = 0; } // until it sees them
        if (i === 4) { u.reload = 0; u.orders = orders[order]!; u.hasGoal = false; u.gx = at.x + 400; u.gz = at.z; }
        s.step();
        if (u.reload > 5 && i >= 4) return `bombs ${Math.abs(s.projectiles.at(-1)!.tx - at.x) > 5 ? "factory" : "tank"}`;
      }
      const near = (v: Unit | null) => !!v && u.hasGoal && Math.hypot(u.gx - v.x, u.gz - v.z) < 5;
      return near(b) ? "to factory" : near(t) ? "to tank" : "";
    };
    // the factory alone below it, alone in sight; the tank likewise; both below; the tank below and the factory in sight, or just too far for a bomb; the factory below and the tank in sight; both in sight
    const at: [number | null, number | null][] = [[20, null], [far, null], [null, 10], [null, far], [20, 10], [far, 10], [rim, 10], [20, far], [far, 120]];
    const goes = ["bombs factory", "to factory", "bombs tank", "to tank", "bombs factory", "to factory", "to factory", "bombs factory", "to factory"], stays = ["bombs factory", "", "bombs tank", "", "bombs factory", "bombs tank", "bombs tank", "bombs factory", ""];
    const free = ["none", "attack-move", "patrol"], bound = ["move", "guard a unit", "guard a building"];
    expect([...free, ...bound].map((order) => [order, ...at.map(([b, t]) => does(order, b, t))])).toEqual([...free.map((order) => [order, ...goes]), ...bound.map((order) => [order, ...stays])]);
    const both = at.slice(4);
    expect(both.map(([b, t]) => does("attack the factory", b, t))).toEqual(goes.slice(4));
    expect(both.map(([b, t]) => does("attack the tank", b, t))).toEqual(["bombs tank", "bombs tank", "bombs tank", "to tank", "to tank"]);
    expect(both.map(([b, t]) => does("guard, then attack the factory", b, t))).toEqual(stays.slice(4));

    // the tank below, and the factory two seconds of flight ahead or a little more, just within a bomb's reach of the line or just beside it
    const keeps: [number, Parameters<typeof does>[3], string][] = [
      [130, { heads: 1 }, ""], [130, { goes: 1 }, ""], [130, {}, "bombs tank"], [150, { heads: 1, goes: 1 }, "bombs tank"], [rim, { heads: 1 }, ""],
      [100, { heads: 1, side: 43 }, ""], [100, { heads: 1, side: 47 }, "bombs tank"], [100, { goes: 1, side: 43 }, ""], [100, { goes: 1, side: 47 }, "bombs tank"],
      [-20, { heads: 1, goes: 1, also: 130 }, "bombs factory"], // the one below, and not the one ahead
    ];
    for (const order of bound) expect([order, ...keeps.map(([b, how]) => does(order, b, 10, how))]).toEqual([order, ...keeps.map(([, , end]) => end)]);
    for (const order of bound.slice(1)) expect([order, does(order, 130, 10, { goes: 0.1 })]).toEqual([order, "bombs tank"]); // beside what it guards it flies nowhere, and where it flew before does not count
    // a Valkyrie does the same to both, so it bombs what is there, and a tank before a building
    for (const order of bound) expect([order, ...[...keeps.map(([b, how]) => does(order, b, 10, { ...how, id: "bomber" })), does(order, 20, 10, { id: "bomber" })]]).toEqual([order, ...Array(11).fill("bombs tank")]);
  });

  test("on the way over a building, or on guard behind an aircraft that crosses it, two of them break it and not the tanks around it", () => {
    for (const t of ["move", "guard"] as const) for (const [id, beside] of [["bastion", 12], ["bastion", 80], ["land_factory", 40]] as const) {
      const broke: string[] = [], all: string[] = [];
      for (const seed of [1, 2]) for (let i = 0; i < 6; i++) {
        const s = duel(seed), at = open(s), a = 0.4 + (i * Math.PI) / 3, v = s.spawn(id, 1, at.x, at.z, 1), r = v.def.radius + beside, go = { x: at.x - Math.sin(a) * 300, z: at.z - Math.cos(a) * 300 };
        for (let k = 0; k < 4; k++) s.spawn("tank", 1, at.x + Math.sin((k * Math.PI) / 2) * r, at.z + Math.cos((k * Math.PI) / 2) * r, 1);
        const team = wing(s, ["heavy_bomber", "heavy_bomber"], at, a, 300), [lead] = wing(s, ["fighter"], at, a, 250) as [Unit];
        lead.def = { ...lead.def, speed: 60 }; lead.speed = 0; // so that they catch up with it and one has to turn in behind it
        s.issue(0, { c: "order", units: [lead.id], order: { t: "move", ...go } });
        expect(s.issue(0, { c: "order", units: team.map((u) => u.id), order: t === "move" ? { t, ...go } : { t, target: lead.id } })).toBeNull();
        for (let k = 0; k < 110; k++) { for (const u of [lead, ...team]) u.hp = u.def.hp; s.step(); s.fx.length = 0; }
        all.push(`map ${seed}, direction ${i}`); if (v.dead) broke.push(all.at(-1)!);
      }
      expect([t, id, beside, broke]).toEqual([t, id, beside, all]);
    }
  });

  test("two of them break a bastion in one run, also with an engineer on guard beside it, but not with four missile towers there", () => {
    const two = worth("heavy_bomber", 720), ends = { alone: 0, engineer: 0, towers: 0 };
    expect(two.length).toBe(2);
    for (const seed of [1, 2, 3, 4, 5]) for (const a of [0.4, 2, 3.6, 5.2]) for (const how of ["alone", "engineer", "towers"] as const) {
      const s = duel(seed), at = open(s), v = s.spawn("bastion", 1, at.x, at.z, 1);
      if (how === "towers") ring(s, at, 4, 90);
      if (how === "engineer") expect(s.issue(1, { c: "order", units: [s.spawn("engineer", 1, at.x + 50, at.z, 1).id], order: { t: "guard", target: v.id } })).toBeNull();
      ends[how] += +oneRun(s, wing(s, two, at, a, 700), v).broke;
    }
    expect(ends).toEqual({ alone: 20, engineer: 20, towers: 0 });
  });

  test("seven of them, 2500 metal, do not kill a commander without anti-air in one run", () => {
    for (const walks of [false, true]) {
      let killed = 0, drops = 0;
      for (let seed = 1; seed <= 30; seed++) {
        const s = duel(seed), jarl = s.commander(1)!, foe = s.commander(0)!;
        if (walks) s.issue(1, { c: "order", units: [jarl.id], order: { t: "move", x: 1024, z: 1024 } });
        const end = oneRun(s, wing(s, worth("heavy_bomber", 2500), jarl, Math.atan2(foe.x - jarl.x, foe.z - jarl.z), 500), jarl);
        killed += +end.broke; drops += end.drops;
      }
      expect([walks, drops]).toEqual([walks, 210]); // all seven, on each map
      expect(killed).toBeLessThanOrEqual(5);
    }
  });
});

describe("over the same missile towers, with an ordinary order, Munins live at least half as long again as Hugins of the same price, and lose all the same", () => {
  /** Tenths of a second from the first hit until the last one is gone, over maps 1-3 from six directions. */
  const lived = (id: DefId, metal: number, towers: number, far: number, t: "move" | "attackMove") => {
    let ticks = 0;
    for (const seed of [1, 2, 3]) for (let i = 0, at = open(duel(seed)); i < 6; i++) {
      const s = duel(seed);
      ring(s, at, towers, far);
      const team = wing(s, worth(id, metal), at, 0.4 + (i * Math.PI) / 3, 600);
      s.issue(0, { c: "order", units: team.map((u) => u.id), order: { t, ...at } });
      while (s.tick < 1200 && !team.some((u) => u.lastHit > 0)) s.step();
      const from = s.tick;
      while (s.tick < 1200 && team.some((u) => !u.dead)) s.step();
      expect(team.filter((u) => !u.dead).length).toBe(0);
      ticks += s.tick - from;
    }
    return ticks;
  };
  // the last five are among the closest of 192: eight sizes, rings of 60, 90, 130 and 200, up to two towers more, and both orders
  for (const [metal, towers, far = 90, t = "move"] of [[990, 4], [1320, 5], [1650, 7], [1980, 8], [2640, 10], [3300, 12], [2640, 12, 130], [2640, 12, 130, "attackMove"], [2640, 11, 200], [2640, 11, 200, "attackMove"], [2310, 10, 60, "attackMove"]] as [number, number, number?, ("move" | "attackMove")?][]) test(`${metal} metal over ${towers} towers in a ring of ${far}, ${t}`, () => {
    expect(lived("heavy_fighter", metal, towers, far, t) / lived("fighter", metal, towers, far, t)).toBeGreaterThanOrEqual(1.5);
  }, 30_000);
});

test("one missile of a Munin shoots down an undamaged Hugin", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = duel(seed), at = open(s), hugin = s.spawn("fighter", 1, at.x + 140, at.z, 1), missiles = new Set<number>();
    s.spawn("heavy_fighter", 0, at.x, at.z, 1);
    for (let i = 0; i < 300 && !hugin.dead; i++) { s.step(); for (const q of s.projectiles) if (q.owner === 0) missiles.add(q.id); }
    expect([seed, hugin.dead, missiles.size]).toEqual([seed, true, 1]);
  }
});

test("a Forge and a level 2 land factory fall to four Fafnir bombs, a level 2 air factory to three, and a land factory, an air factory, a fusion plant and a Bastion to two", () => {
  /** How many bombs, dropped one at a time and left to fall, it takes. */
  const bombs = (id: DefId) => {
    const s = duel(7), at = open(s), v = s.spawn(id, 1, at.x, at.z, 1), [f] = wing(s, ["heavy_bomber"], at, 1, 200) as [Unit];
    s.players[0]!.ghosts.set(v.id, { id: v.id, def: v.def, owner: 1, x: v.x, z: v.z });
    expect(s.issue(0, { c: "order", units: [f.id], order: { t: "attack", target: v.id } })).toBeNull();
    let n = 0;
    for (let i = 0, was = 0; i < 1500 && !v.dead; i++) { s.step(); f.hp = f.def.hp; if (f.reload > was + 1) n++; was = f.reload; }
    return v.dead ? n : Infinity;
  };
  const two = ["land_factory", "air_factory", "fusion", "bastion"] as const;
  expect((["forge", "land_factory_2", "air_factory_2", ...two] as const).map((id) => [id, bombs(id)])).toEqual([["forge", 4], ["land_factory_2", 4], ["air_factory_2", 3], ...two.map((id) => [id, 2])]);
});

test("Hugins with half as much metal more beat Munins", () => {
  /** Whether the Hugins win on a map, coming from the left or from the right, with nothing else there. */
  const win = (seed: number, metal: number, hugins: 0 | 1) => {
    const s = duel(seed), left = (p: number) => s.units.some((u) => u.owner === p && !u.dead);
    s.units = []; s.byId.clear();
    for (const p of [0, 1] as const) {
      const ids = p === hugins ? worth("fighter", metal * 1.5) : worth("heavy_fighter", metal), dir = p ? 1 : -1, row = Math.ceil(ids.length / 3);
      const team = ids.map((id, i) => { const u = s.spawn(id, p, 1024 + dir * (290 + Math.floor(i / row) * 24), 1024 + ((i % row) - (row - 1) / 2) * 22, 1); u.heading = (-dir * Math.PI) / 2; return u.id; });
      s.issue(p, { c: "order", units: team, order: { t: "patrol", x: 1024 - dir * 260, z: 1024 } }); // back and forth until one side is gone
    }
    while (s.tick < 1800 && left(0) && left(1)) { s.step(); s.fx.length = 0; }
    return left(hugins) && !left(1 - hugins);
  };
  for (const metal of [1980, 3300]) {
    let won = 0;
    for (let seed = 1; seed <= 10; seed++) for (const hugins of [0, 1] as const) won += +win(seed, metal, hugins);
    expect([metal, won, won >= 18]).toEqual([metal, won, true]); // of 20
  }
}, 30_000);

test("what drops bombs flies below what shoots, at both levels", () => {
  const s = duel(7), at = open(s), all = (["bomber", "heavy_bomber", "fighter", "heavy_fighter"] as const).map((id, i) => s.spawn(id, 0, at.x + i * 60, at.z, 1));
  for (let i = 0; i < 60; i++) s.step();
  const over = all.map((u) => Math.round(u.y - s.height(u.x, u.z)));
  expect(over).toEqual([62, 62, 74, 74]);
});
