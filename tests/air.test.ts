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

  test("leaves the neighbours of what it bombs standing: one bomb on the middle of nine adjoining solar arrays breaks only that one", () => {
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
  const lived = (id: DefId, metal: number, towers: number) => {
    let ticks = 0;
    for (const seed of [1, 2, 3]) for (let i = 0; i < 6; i++) {
      const s = duel(seed), at = open(s);
      ring(s, at, towers, 90);
      const team = wing(s, worth(id, metal), at, 0.4 + (i * Math.PI) / 3, 600);
      s.issue(0, { c: "order", units: team.map((u) => u.id), order: { t: "move", ...at } });
      while (s.tick < 1200 && !team.some((u) => u.lastHit > 0)) s.step();
      const from = s.tick;
      while (s.tick < 1200 && team.some((u) => !u.dead)) s.step();
      expect(team.filter((u) => !u.dead).length).toBe(0);
      ticks += s.tick - from;
    }
    return ticks;
  };
  for (const [metal, towers] of [[990, 4], [1320, 5], [1650, 7], [1980, 8], [2640, 10], [3300, 12]] as const) test(`${metal} metal over ${towers} towers`, () => {
    expect(lived("heavy_fighter", metal, towers) / lived("fighter", metal, towers)).toBeGreaterThanOrEqual(1.5);
  });
});

test("one missile of a Munin shoots down an undamaged Hugin", () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const s = duel(seed), at = open(s), hugin = s.spawn("fighter", 1, at.x + 140, at.z, 1), missiles = new Set<number>();
    s.spawn("heavy_fighter", 0, at.x, at.z, 1);
    for (let i = 0; i < 300 && !hugin.dead; i++) { s.step(); for (const q of s.projectiles) if (q.owner === 0) missiles.add(q.id); }
    expect([seed, hugin.dead, missiles.size]).toEqual([seed, true, 1]);
  }
});

test("what drops bombs flies below what shoots, at both levels", () => {
  const s = duel(7), at = open(s), all = (["bomber", "heavy_bomber", "fighter", "heavy_fighter"] as const).map((id, i) => s.spawn(id, 0, at.x + i * 60, at.z, 1));
  for (let i = 0; i < 60; i++) s.step();
  const over = all.map((u) => Math.round(u.y - s.height(u.x, u.z)));
  expect(over).toEqual([62, 62, 74, 74]);
});
