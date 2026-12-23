import { describe, expect, test } from "bun:test";
import { SkirmishAI } from "../src/ai/skirmish.ts";
import { Routes, type Leg } from "../src/render/routes.ts";
import { DEFS, WORLD } from "../src/sim/defs.ts";
import { Nav } from "../src/sim/nav.ts";
import { Sim, type Order, type Unit } from "../src/sim/sim.ts";

const duel = (seed = 7) => new Sim(seed, [{ name: "A" }, { name: "B" }]);
const free = (s: Sim, x: number, z: number) => Nav.center(s.nav.nearestFree(x, z));
const routes = (s: Sim) => { const r = new Routes(s); r.budget = Infinity; return r; };
const order = (s: Sim, us: Unit[], o: Order, queue = false) => expect(s.issue(0, { c: "order", units: us.map((u) => u.id), order: o, queue })).toBeNull();
const spots = (l: Leg) => Array.from({ length: l.pts.length / 2 }, (_, i) => ({ x: l.pts[i * 2]!, z: l.pts[i * 2 + 1]! }));
const length = (l: Leg) => spots(l).reduce((n, p, i, a) => n + (i ? Math.hypot(p.x - a[i - 1]!.x, p.z - a[i - 1]!.z) : 0), 0);
/** Every place on the line, a quarter of a unit apart. */
const along = (l: Leg, f: (x: number, z: number) => void) => spots(l).forEach((p, i, a) => { const q = a[Math.max(0, i - 1)]!, n = Math.ceil(Math.hypot(p.x - q.x, p.z - q.z) * 4) || 1; for (let k = 0; k <= n; k++) f(q.x + ((p.x - q.x) * k) / n, q.z + ((p.z - q.z) * k) / n); });
const off = (l: Leg, x: number, z: number) => { let best = Infinity; along(l, (a, b) => { best = Math.min(best, Math.hypot(a - x, b - z)); }); return best; };
/** Two free places on opposite shores of water, on map 7. */
function shores(s: Sim): [{ x: number; z: number }, { x: number; z: number }] {
  const { water } = s.map, wet = (x: number, z: number) => water[Nav.cell(x, z)] === 1;
  for (let z = 200; z < WORLD - 200; z += 16) for (let x = 200; x < WORLD - 500; x += 16) {
    if (wet(x, z) || !wet(x + 60, z) || !wet(x + 120, z) || !wet(x + 180, z) || s.nav.blockedAt(x - 30, z)) continue;
    for (let e = x + 200; e < x + 460; e += 16) if (!s.nav.blockedAt(e, z)) return [free(s, x - 30, z), free(s, e + 30, z)];
  }
  throw new Error("no lake");
}

/** Ground no way leads to, and a place on the mainland at most `d` from it. */
function shoal(d: number): [Sim, { x: number; z: number }, { x: number; z: number }] {
  for (let seed = 1; seed < 60; seed++) {
    const s = duel(seed), main = s.nav.field(s.nav.nearestFree(1024, 1024)), open = [...s.map.blocked.keys()].filter((i) => !s.map.blocked[i]).map((i) => Nav.center(i)), dry = open.filter((p) => s.nav.reachable(main, p.x, p.z));
    if (dry.length < open.length / 2) continue;
    for (const p of open) if (!s.nav.reachable(main, p.x, p.z)) { const q = dry.find((v) => Math.hypot(v.x - p.x, v.z - p.z) < d); if (q) return [s, p, q]; }
  }
  throw new Error("no shoal");
}

describe("route preview", () => {
  test("goes around a lake, and the unit then drives that way", () => {
    const s = duel(), [a, b] = shores(s), t = s.spawn("tank", 0, a.x, a.z, 1), r = routes(s);
    order(s, [t], { t: "move", ...b });
    const { legs, stops } = r.plan(0, [t], [], true);
    expect(legs.length).toBe(1);
    expect(length(legs[0]!)).toBeGreaterThan(Math.hypot(a.x - b.x, a.z - b.z) * 1.15);
    along(legs[0]!, (x, z) => { if (s.nav.blockedAt(x, z)) throw new Error(`blocked at ${x},${z}`); });
    expect(stops).toMatchObject([{ n: 1, t: "move", ok: true }]);
    expect(Math.hypot(stops[0]!.x - b.x, stops[0]!.z - b.z)).toBeLessThan(1);
    let worst = 0;
    for (let i = 0; i < 3000 && t.orders.length; i++) { s.step(); worst = Math.max(worst, off(legs[0]!, t.x, t.z)); }
    expect(t.orders.length).toBe(0);
    expect(worst).toBeLessThan(16);
  });

  test("never crosses a blocked square on any map", () => {
    for (let seed = 1; seed <= 12; seed++) {
      const s = duel(seed), r = routes(s), us = s.map.spots.slice(0, 8).map((p) => s.spawn("tank", 0, p.x, p.z, 1));
      us.forEach((u, i) => s.map.spots.slice(8, 14).forEach((p, k) => order(s, [u], { t: "move", x: p.x + i, z: p.z }, k > 0)));
      const { legs } = r.plan(0, us, [], true);
      expect(legs.length).toBeGreaterThan(8);
      for (const l of legs) { expect(l.ok).toBe(true); along(l, (x, z) => { if (s.nav.blockedAt(x, z)) throw new Error(`map ${seed}: blocked at ${x},${z}`); }); }
    }
  });

  test("looking at routes does not change the match", () => {
    const match = (look: boolean) => {
      const s = duel(6), ai = [new SkirmishAI(s, 0, "normal"), new SkirmishAI(s, 1, "normal")], r = routes(s);
      let seen = 0;
      while (!s.over && s.tick < 5000) {
        ai.forEach((a) => a.tick());
        s.step();
        if (look && s.tick % 5 === 0) seen += r.plan(0, s.units.filter((u) => u.owner === 0), [{ t: "move", x: 200 + (s.tick * 7) % 1600, z: 1000 }], true).legs.length;
      }
      return { hash: s.hash(), seen };
    };
    const a = match(false), b = match(true);
    expect(b.seen).toBeGreaterThan(1000);
    expect(b.hash).toBe(a.hash);
  }, 60000);

  test("an enemy building bends the route only once it has been seen", () => {
    const s = duel(), r = routes(s), mid = free(s, 1024, 1024), t = s.spawn("tank", 0, mid.x, mid.z, 1);
    // straight open ground for a wall across the way
    const f = [[1, 0], [0, 1], [-1, 0], [0, -1]].map(([x, z]) => ({ x: x!, z: z! })).find((d) => [...Array(15).keys()].every((i) => !s.nav.blockedAt(mid.x + d.x * i * 16, mid.z + d.z * i * 16)))!;
    expect(f).toBeDefined();
    order(s, [t], { t: "move", x: mid.x + f.x * 224, z: mid.z + f.z * 224 });
    const before = r.plan(0, [t], [], true).legs[0]!.pts, at = s.snap("solar", mid.x + f.x * 120, mid.z + f.z * 120);
    const wall = s.spawn("solar", 1, at.x, at.z, 1), cells: number[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) cells.push(Nav.cell(at.x + dx * 16, at.z + dz * 16));
    s.nav.setOccupied((wall.cells = cells), wall.id);
    expect(s.players[0]!.ghosts.has(wall.id)).toBe(false);
    expect(r.plan(0, [t], [], true).legs[0]!.pts).toEqual(before);
    s.players[0]!.ghosts.set(wall.id, { id: wall.id, def: wall.def, owner: 1, x: at.x, z: at.z });
    const after = r.plan(0, [t], [], true).legs[0]!;
    expect(after.pts).not.toEqual(before);
    along(after, (x, z) => expect(cells.includes(Nav.cell(x, z))).toBe(false));
  });

  test("an unseen target is not given away", () => {
    const s = duel(), r = routes(s), b = s.commander(0)!, foe = s.spawn("tank", 1, b.x + 60, b.z + 40, 1), t = s.spawn("tank", 0, b.x - 40, b.z, 1);
    for (let i = 0; i < 4; i++) s.step();
    order(s, [t], { t: "attack", target: foe.id });
    expect(r.plan(0, [t], [], true).stops).toMatchObject([{ t: "attack", x: foe.x, z: foe.z }]);
    s.players[0]!.visible.fill(0);
    expect(r.plan(0, [t], [], true)).toEqual({ legs: [], stops: [] });
  });

  test("a group shares one route, and separate groups join at their first shared stop", () => {
    const s = duel(), r = routes(s), b = s.commander(0)!, put = (n: number, x: number, z: number) => Array.from({ length: n }, (_, i) => { const p = free(s, x + (i % 5) * 22, z + Math.floor(i / 5) * 22); return s.spawn("tank", 0, p.x, p.z, 1); });
    const A = put(12, b.x - 60, b.z - 90), B = put(3, 1024, 1024), to = s.map.spots.slice(8, 11);
    for (const g of [A, [...A, ...B]]) {
      to.forEach((p, k) => order(s, g, { t: "move", x: p.x, z: p.z }, k > 0));
      const { legs, stops } = r.plan(0, g, [{ t: "attackMove", x: 1024, z: 1024 }], true), ways = g === A ? 1 : 2;
      expect(legs.length).toBe(ways + 3);
      expect(legs.filter((l) => l.next).length).toBe(1);
      expect(stops.map((q) => q.n)).toEqual([1, 2, 3, 4]);
      expect(r.plan(0, g, [], false).legs.length).toBe(ways);
    }
  });

  test("builders stop within reach of each site, and only builders go there", () => {
    const s = duel(), r = routes(s), b = s.commander(0)!, t = s.spawn("tank", 0, b.x + 30, b.z, 1), to = free(s, 1024, 1024), at = s.findPlacement("solar", to.x, to.z)!;
    order(s, [b], { t: "build", def: "solar", ...at });
    order(s, [b], { t: "move", x: b.x, z: b.z }, true);
    const { legs, stops } = r.plan(0, [b, t], [{ t: "build", def: "mex", ...s.map.spots[8]! }], true), reach = b.def.build!.range + DEFS.solar.radius;
    expect(stops).toMatchObject([{ t: "build", def: "solar", ...at, begun: false, next: false }, { t: "move" }, { t: "build", def: "mex", next: true }]);
    expect(legs.length).toBe(3);
    const end = spots(legs[0]!).at(-1)!;
    expect(Math.hypot(end.x - at.x, end.z - at.z)).toBeLessThan(reach);
    expect(Math.hypot(end.x - at.x, end.z - at.z)).toBeGreaterThan(reach * 0.8);
    expect(spots(legs[1]!)[0]).toEqual(end);
  });

  test("a factory shows the way to its rally point", () => {
    const s = duel(), r = routes(s), b = s.commander(0)!, at = s.findPlacement("land_factory", b.x, b.z)!, f = s.spawn("land_factory", 0, at.x, at.z, 1), to = s.map.spots[8]!;
    expect(r.plan(0, [f], [], true).legs).toEqual([]);
    s.issue(0, { c: "rally", factory: f.id, x: to.x, z: to.z });
    expect(r.plan(0, [f], [{ t: "move", x: 1024, z: 1024 }], true).stops).toMatchObject([{ n: 0, t: "move", x: expect.closeTo(to.x, 1), z: expect.closeTo(to.z, 1), ok: true }]);
  });

  test("aircraft fly straight, a patrol closes its loop, and a place without a way there says so", () => {
    const s = duel(), r = routes(s), [a, b] = shores(s), h = s.spawn("fighter", 0, a.x, a.z, 1);
    order(s, [h], { t: "move", ...b });
    expect(length(r.plan(0, [h], [], true).legs[0]!)).toBeCloseTo(Math.hypot(a.x - b.x, a.z - b.z), 3);
    const t = s.spawn("scout", 0, a.x, a.z, 1), p = s.map.spots[8]!;
    order(s, [t], { t: "patrol", ...b });
    order(s, [t], { t: "patrol", x: p.x, z: p.z }, true);
    const loop = r.plan(0, [t], [], true).legs;
    expect(spots(loop.at(-1)!).at(-1)!).toEqual(spots(loop[1]!)[0]!);
    // an island: open ground that no way leads to
    const isle = s.map.blocked.findIndex((v, i) => !v && !s.nav.reachable(s.nav.field(Nav.cell(a.x, a.z)), Nav.center(i).x, Nav.center(i).z));
    if (isle < 0) throw new Error("map 7 has no island");
    expect(r.plan(0, [t], [{ t: "move", ...Nav.center(isle) }], true).legs.at(-1)).toMatchObject({ ok: false, next: true });
  });

  test("a building on the last of many stops bends that leg too", () => {
    const s = duel(1), r = routes(s), t = s.spawn("tank", 0, s.map.spots[0]!.x, s.map.spots[0]!.z, 1);
    s.map.spots.slice(2, 8).forEach((p, k) => order(s, [t], { t: "move", x: p.x, z: p.z }, k > 0));
    const last = spots(r.plan(0, [t], [], true).legs.at(-1)!), at = last.slice(8, -8).map((p) => s.snap("solar", p.x, p.z)).find((p) => s.canPlace("solar", p.x, p.z))!;
    const wall = s.spawn("solar", 0, at.x, at.z, 1), cells: number[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) cells.push(Nav.cell(at.x + dx * 16, at.z + dz * 16));
    s.nav.setOccupied((wall.cells = cells), wall.id);
    for (let i = 0; i < 3; i++) {
      const { legs } = r.plan(0, [t], [], true);
      expect(legs.length).toBe(6);
      for (const l of legs) { expect(l.ok).toBe(true); along(l, (x, z) => { if (s.nav.blockedAt(x, z)) throw new Error(`call ${i}: blocked at ${x},${z}`); }); }
    }
  });

  test("a target already within reach needs no way to it", () => {
    const [s, there, here] = shoal(90), r = routes(s), t = s.spawn("tank", 0, here.x, here.z, 1), foe = s.spawn("engineer", 1, there.x, there.z, 1);
    for (let i = 0; i < 4; i++) s.step();
    order(s, [t], { t: "attack", target: foe.id });
    const { legs, stops } = r.plan(0, [t], [], true);
    expect(stops).toMatchObject([{ t: "attack", ok: true }]);
    expect(length(legs[0]!)).toBe(0);
    // out of reach there is still no way
    const p = s.map.spots.find((q) => Math.hypot(q.x - there.x, q.z - there.z) > 500 && s.nav.reachable(s.nav.field(Nav.cell(here.x, here.z)), q.x, q.z))!, far = s.spawn("tank", 0, p.x, p.z, 1);
    order(s, [far], { t: "attack", target: foe.id });
    expect(r.plan(0, [far], [], true).stops).toMatchObject([{ t: "attack", ok: false }]);
    const full = foe.hp, from = { x: t.x, z: t.z };
    for (let i = 0; i < 100; i++) s.step();
    expect(foe.hp).toBeLessThan(full); // as the unit then does
    expect(Math.hypot(t.x - from.x, t.z - from.z)).toBeLessThan(1);
  });

  test("what an air factory makes flies straight to its rally point", () => {
    const s = duel(), r = routes(s), [a, b] = shores(s), f = s.spawn("air_factory", 0, a.x, a.z, 1), wet = Nav.center([...s.map.water.keys()].find((i) => s.map.water[i] && Math.hypot(Nav.center(i).x - a.x, Nav.center(i).z - a.z) > 80 && s.map.blocked[i])!);
    for (const to of [b, wet]) {
      s.issue(0, { c: "rally", factory: f.id, ...to });
      const { legs, stops } = r.plan(0, [f], [], true);
      expect(stops).toMatchObject([{ n: 0, ok: true }]);
      expect(length(legs[0]!)).toBeCloseTo(Math.hypot(a.x - to.x, a.z - to.z), 3);
      expect(legs[0]!.lift).toBe(0);
    }
  });
});
