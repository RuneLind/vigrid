import { describe, expect, test } from "bun:test";
import { SkirmishAI } from "../src/ai/skirmish.ts";
import { Routes, badges, type Leg, type Plan, type Stop } from "../src/render/routes.ts";
import { DEFS, OVERCHARGE, type DefId } from "../src/sim/defs.ts";
import { Rng } from "../src/sim/rng.ts";
import { Sim, type Order, type Unit } from "../src/sim/sim.ts";

/** On the normal map: the places in the tests were chosen on its land. */
const duel = (seed = 7) => new Sim(seed, [{ name: "A" }, { name: "B" }]);
const free = (s: Sim, x: number, z: number) => s.nav.center(s.nav.nearestFree(x, z));
const routes = (s: Sim) => { const r = new Routes(s); r.budget = Infinity; return r; };
const order = (s: Sim, us: Unit[], o: Order, queue = false) => expect(s.issue(0, { c: "order", units: us.map((u) => u.id), order: o, queue })).toBeNull();
const spots = (l: Leg) => Array.from({ length: l.pts.length / 2 }, (_, i) => ({ x: l.pts[i * 2]!, z: l.pts[i * 2 + 1]! }));
const length = (l: Leg) => spots(l).reduce((n, p, i, a) => n + (i ? Math.hypot(p.x - a[i - 1]!.x, p.z - a[i - 1]!.z) : 0), 0);
/** A way ends just inside the reach. */
const inside = (d: number, reach: number) => { expect(d).toBeLessThan(reach - 2.9); expect(d).toBeGreaterThan(reach - 12); };
/** Every place on the line, a quarter of a unit apart. */
const along = (l: Leg, f: (x: number, z: number) => void) => spots(l).forEach((p, i, a) => { const q = a[Math.max(0, i - 1)]!, n = Math.ceil(Math.hypot(p.x - q.x, p.z - q.z) * 4) || 1; for (let k = 0; k <= n; k++) f(q.x + ((p.x - q.x) * k) / n, q.z + ((p.z - q.z) * k) / n); });
const off = (l: Leg, x: number, z: number) => { let best = Infinity; along(l, (a, b) => { best = Math.min(best, Math.hypot(a - x, b - z)); }); return best; };
/** Two free places on opposite shores of water, on map 7. */
function shores(s: Sim): [{ x: number; z: number }, { x: number; z: number }] {
  const { water, size: { world } } = s.map, wet = (x: number, z: number) => water[s.nav.cell(x, z)] === 1;
  for (let z = 200; z < world - 200; z += 16) for (let x = 200; x < world - 500; x += 16) {
    if (wet(x, z) || !wet(x + 60, z) || !wet(x + 120, z) || !wet(x + 180, z) || s.nav.blockedAt(x - 30, z)) continue;
    for (let e = x + 200; e < x + 460; e += 16) if (!s.nav.blockedAt(e, z)) return [free(s, x - 30, z), free(s, e + 30, z)];
  }
  throw new Error("no lake");
}

/** Puts an unarmed scout beside something, so that player 0 sees it. */
function spotted(s: Sim, v: Unit): Unit {
  const q = free(s, v.x, v.z + 90);
  s.spawn("scout", 0, q.x, q.z, 1).def = { ...DEFS.scout, weapon: undefined };
  for (let i = 0; i < 4; i++) s.step();
  return v;
}

/** Ground no way leads to, and a place on the mainland at most `d` from it. */
function shoal(d: number): [Sim, { x: number; z: number }, { x: number; z: number }] {
  for (let seed = 1; seed < 60; seed++) {
    const s = duel(seed), main = s.nav.field(s.nav.nearestFree(1024, 1024)), open = [...s.map.blocked.keys()].filter((i) => !s.map.blocked[i]).map((i) => s.nav.center(i)), dry = open.filter((p) => s.nav.reachable(main, p.x, p.z));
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
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) cells.push(s.nav.cell(at.x + dx * 16, at.z + dz * 16));
    s.nav.setOccupied((wall.cells = cells), wall.id);
    expect(s.players[0]!.ghosts.has(wall.id)).toBe(false);
    expect(r.plan(0, [t], [], true).legs[0]!.pts).toEqual(before);
    s.players[0]!.ghosts.set(wall.id, { id: wall.id, def: wall.def, owner: 1, x: at.x, z: at.z });
    const after = r.plan(0, [t], [], true).legs[0]!;
    expect(after.pts).not.toEqual(before);
    along(after, (x, z) => expect(cells.includes(s.nav.cell(x, z))).toBe(false));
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
    inside(Math.hypot(end.x - at.x, end.z - at.z), reach);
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
    order(s, [h], { t: "move", ...a }, true);
    h.y = 90;
    const fly = r.plan(0, [h], [], true).legs;
    expect(length(fly[0]!)).toBeCloseTo(Math.hypot(a.x - b.x, a.z - b.z), 3);
    expect(fly.map((l) => l.lift)).toEqual([90, 0]); // the band comes down from where it is
    const t = s.spawn("scout", 0, a.x, a.z, 1), p = s.map.spots[8]!;
    order(s, [t], { t: "patrol", ...b });
    order(s, [t], { t: "patrol", x: p.x, z: p.z }, true);
    const loop = r.plan(0, [t], [], true).legs;
    expect(spots(loop.at(-1)!).at(-1)!).toEqual(spots(loop[1]!)[0]!);
    t.orders.push(t.orders.shift()!); // on its way to the second stop: without Shift only that is shown
    expect(r.plan(0, [t], [], false).legs.length).toBe(1);
    // an island: open ground that no way leads to
    const isle = s.map.blocked.findIndex((v, i) => !v && !s.nav.reachable(s.nav.field(s.nav.cell(a.x, a.z)), s.nav.center(i).x, s.nav.center(i).z));
    if (isle < 0) throw new Error("map 7 has no island");
    expect(r.plan(0, [t], [{ t: "move", ...s.nav.center(isle) }], true).legs.filter((l) => l.t === "move")).toMatchObject([{ ok: false, next: true }]);
  });

  test("a building on the last of many stops bends that leg too", () => {
    const s = duel(1), r = routes(s), t = s.spawn("tank", 0, s.map.spots[0]!.x, s.map.spots[0]!.z, 1);
    s.map.spots.slice(2, 8).forEach((p, k) => order(s, [t], { t: "move", x: p.x, z: p.z }, k > 0));
    const last = spots(r.plan(0, [t], [], true).legs.at(-1)!), at = last.slice(8, -8).map((p) => s.snap("solar", p.x, p.z)).find((p) => s.canPlace("solar", p.x, p.z))!;
    const wall = s.spawn("solar", 0, at.x, at.z, 1), cells: number[] = [];
    for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) cells.push(s.nav.cell(at.x + dx * 16, at.z + dz * 16));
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
    const p = s.map.spots.find((q) => Math.hypot(q.x - there.x, q.z - there.z) > 500 && s.nav.reachable(s.nav.field(s.nav.cell(here.x, here.z)), q.x, q.z))!, far = s.spawn("tank", 0, p.x, p.z, 1);
    order(s, [far], { t: "attack", target: foe.id });
    expect(r.plan(0, [far], [], true).stops).toMatchObject([{ t: "attack", ok: false }]);
    const full = foe.hp, from = { x: t.x, z: t.z };
    for (let i = 0; i < 100; i++) s.step();
    expect(foe.hp).toBeLessThan(full); // as the unit then does
    expect(Math.hypot(t.x - from.x, t.z - from.z)).toBeLessThan(1);
  });

  test.each(["air_factory", "air_factory_2"] as const)("what an %s makes flies straight to its rally point", (level) => {
    const s = duel(), r = routes(s), [a, b] = shores(s), f = s.spawn(level, 0, a.x, a.z, 1), wet = s.nav.center([...s.map.water.keys()].find((i) => s.map.water[i] && Math.hypot(s.nav.center(i).x - a.x, s.nav.center(i).z - a.z) > 80 && s.map.blocked[i])!);
    for (const to of [b, wet]) {
      s.issue(0, { c: "rally", factory: f.id, ...to });
      const { legs, stops } = r.plan(0, [f], [], true);
      expect(stops).toMatchObject([{ n: 0, ok: true }]);
      expect(length(legs[0]!)).toBeCloseTo(Math.hypot(a.x - to.x, a.z - to.z), 3);
      expect(legs[0]!.lift).toBe(0);
    }
  });

  test("shows exactly what the click would order, for every order, unit and target", () => {
    const s = duel(), r = routes(s), b = s.commander(0)!, put = (id: DefId, o: number, dx: number, dz: number) => { const p = free(s, b.x + dx, b.z + dz); return s.spawn(id, o, p.x, p.z, 1); };
    const mine = (["tank", "artillery", "scout", "engineer", "fighter"] as const).map((id, i) => put(id, 0, -60 + i * 30, 60)), hurt = put("tank", 0, 30, 110), foe = put("tank", 1, 90, 60), jet = put("fighter", 1, 90, 90);
    const site = s.findPlacement("solar", b.x - 80, b.z)!, far = put("tank", 1, 0, 0);
    s.wrecks.set(9999, { id: 9999, def: DEFS.tank, x: b.x - 60, z: b.z + 90, heading: 0, metal: 50, full: 50 });
    for (let i = 0; i < 4; i++) s.step();
    Object.assign(far, { x: s.commander(1)!.x, z: s.commander(1)!.z - 60 });
    hurt.hp = 100;
    const spot = s.map.spots.find((p) => s.spotOwner(p.id) === undefined)!, ground = free(s, b.x + 40, b.z + 160);
    const targets = [hurt, mine[0]!, b, foe, jet, far].map((u) => u.id), orders: Order[] = [
      ...(["move", "attackMove", "patrol"] as const).flatMap((t) => [{ t, ...ground }, { t, x: -400, z: 300 }, { t, x: 5000, z: 9000 }]),
      ...(["attack", "overcharge", "guard", "repair"] as const).flatMap((t) => targets.map((target) => ({ t, target }))),
      { t: "reclaim", target: 9999 }, { t: "reclaim", target: 12345 }, { t: "build", def: "solar", ...site }, { t: "build", def: "mex", x: spot.x + 8, z: spot.z }, { t: "build", def: "mex", ...ground },
    ];
    const show = (stops: Stop[]) => stops.map((q) => `${q.n} ${q.t} ${q.def ?? ""} ${q.x.toFixed(0)},${q.z.toFixed(0)} ${q.ok}`).sort();
    const groups = [...mine.map((u) => [u]), [b], [mine[0]!, mine[3]!], [...mine, b]], wrong: string[] = [];
    let taken = 0, refused = 0;
    for (const us of groups) for (const before of ["nothing", "a move", "a patrol", "a full queue"]) for (const o of orders) {
      for (const u of us) u.orders = before === "nothing" ? [] : before === "a full queue" ? Array.from({ length: 40 }, () => ({ t: "move", ...ground })) : [{ t: before === "a move" ? "move" : "patrol", x: ground.x - 60, z: ground.z }];
      const seen = r.plan(0, us, [o], true).stops, err = s.issue(0, { c: "order", units: us.map((u) => u.id), order: o, queue: true }), then = r.plan(0, us, [], true).stops;
      if (err) refused++; else taken++;
      const a = show(seen), c = show(then);
      if (a.join() !== c.join() || (err && seen.some((q) => q.next))) wrong.push(`${us.map((u) => u.def.id)} with ${before}, ${JSON.stringify(o)}${err ? ` (refused: ${err})` : ""}\n  shown ${a.join(" | ")}\n  given ${c.join(" | ")}`);
    }
    expect(wrong.slice(0, 5).join("\n")).toBe("");
    // and what that is, for the orders the match turns into something else
    const tank = mine[0]!, next = (o: Order) => { tank.orders = []; return show(r.plan(0, [tank], [o], true).stops); }, at = (u: Unit) => `${u.x.toFixed(0)},${u.z.toFixed(0)} true`;
    expect(next({ t: "move", x: -400, z: 300 })).toEqual(["1 move  18,300 true"]); // the edge of the map
    expect(next({ t: "patrol", ...ground })).toEqual([`1 patrol  ${at(tank)}`, `2 patrol  ${ground.x},${ground.z} true`]);
    expect(next({ t: "attack", target: jet.id })).toEqual([`1 attackMove  ${at(jet)}`]);
    expect(next({ t: "attack", target: foe.id })).toEqual([`1 attack  ${at(foe)}`]);
    expect(next({ t: "repair", target: hurt.id })).toEqual([`1 guard  ${at(hurt)}`]);
    expect(next({ t: "repair", target: foe.id })).toEqual([]);
    // a dragged row of buildings gives several orders at once, and only what there is room for is shown
    const row: Order[] = [0, 80, 160].map((d) => ({ t: "build", def: "solar", x: site.x + d, z: site.z }));
    b.orders = Array.from({ length: 38 }, () => ({ t: "move", ...ground }));
    expect(r.plan(0, [b], row, true).stops.filter((q) => q.next).length).toBe(2);
    expect(taken).toBeGreaterThan(400);
    expect(refused).toBeGreaterThan(200);
  });

  test("a remembered building looks the same after somebody has destroyed it", () => {
    const s = duel(), c = s.commander(0)!, r = routes(s), at = s.findPlacement("silo", c.x, c.z + OVERCHARGE.range + 10)!, v = s.spawn("silo", 1, at.x, at.z, 1), wall = DEFS.silo.radius * 0.7;
    s.step();
    s.players[0]!.ghosts.set(v.id, { id: v.id, def: v.def, owner: 1, x: v.x, z: v.z });
    s.players[0]!.visible.fill(0); s.players[0]!.radar.fill(0);
    for (const t of ["attack", "overcharge"] as const) for (let d = wall * 0.2; d < wall; d += wall * 0.2) {
      Object.assign(c, { x: v.x, z: v.z - (t === "attack" ? c.def.weapon!.range * 0.92 : OVERCHARGE.range) - d, orders: [{ t, target: v.id }] });
      v.dead = false;
      const alive = r.plan(0, [c], [], true);
      v.dead = true;
      expect(r.plan(0, [c], [], true)).toEqual(alive);
      expect(alive.stops.length).toBe(1);
      expect(length(alive.legs[0]!)).toBe(0); // near enough to its wall, but not to its middle
    }
    // also where the radar reaches; and what it is, one still knows
    const at2 = free(s, v.x, v.z - 500 > 60 ? v.z - 500 : v.z + 500), gun = s.spawn("artillery", 0, at2.x, at2.z, 1), flak = s.spawn("flak", 0, at2.x, at2.z, 1), o: Order = { t: "attack", target: v.id };
    s.players[0]!.radar.fill(1);
    v.dead = false;
    expect(r.plan(0, [flak], [o], true).stops).toMatchObject([{ t: "attackMove" }]);
    gun.orders = [o];
    const alive = r.plan(0, [gun], [], true);
    v.dead = true;
    expect(r.plan(0, [gun], [], true)).toEqual(alive);
    expect(length(alive.legs[0]!)).toBeGreaterThan(50);
  });

  test("when there is too much to draw, everybody still gets the way to their first stop", () => {
    const s = duel(), r = routes(s), at = s.map.spots.slice(0, 20), us = at.map((p) => { const q = free(s, p.x + 30, p.z + 30); return s.spawn("tank", 0, q.x, q.z, 1); });
    us.forEach((u, i) => { u.orders = Array.from({ length: 12 }, (_, k) => ({ t: "move", x: at[(i + k + 1) % at.length]!.x + i * 3, z: at[(i + k + 1) % at.length]!.z + k * 3 })); });
    const { legs, stops } = r.plan(0, us, [], true);
    expect(legs.length).toBe(160);
    expect(stops.length).toBeLessThan(170); // it stops looking, too
    for (const u of us) expect(legs.some((l) => l.pts[0] === u.x && l.pts[1] === u.z)).toBe(true);
  });

  test("a building that is going up is not sketched over, whoever started it", () => {
    const s = duel(), r = routes(s), b = s.commander(0)!, at = s.findPlacement("solar", b.x + 40, b.z)!, p = free(s, b.x - 200, b.z - 200), e = s.spawn("engineer", 0, p.x, p.z, 1), o: Order = { t: "build", def: "solar", ...at };
    order(s, [b], o);
    order(s, [e], { t: "move", x: p.x + 20, z: p.z });
    order(s, [e], o, true);
    const begun = () => (r.plan(0, [e], [], true).stops.at(-1) as Stop).begun;
    expect(begun()).toBe(false);
    // the enemy's own, another kind and a ruin in the same place do not count
    for (const [def, owner, dead] of [["solar", 1, false], ["radar", 0, false], ["solar", 0, true]] as const) { const v = s.spawn(def, owner, at.x, at.z, 1); v.dead = dead; expect(begun()).toBe(false); v.dead = true; }
    s.units = s.units.filter((u) => !u.dead);
    const next = s.findPlacement("solar", at.x + 60, at.z)!, other = s.spawn("solar", 0, next.x, next.z, 1); // nor does one beside it
    expect(begun()).toBe(false);
    s.units = s.units.filter((u) => u !== other);
    for (let i = 0; i < 600 && !s.units.some((u) => u.def.id === "solar"); i++) s.step();
    expect(b.orders[0]).toMatchObject({ site: expect.any(Number) });
    e.orders = [{ t: "move", x: p.x + 20, z: p.z }, { ...o }];
    expect(begun()).toBe(true);
  });

  test("a building that has been upgraded since is not sketched over", () => {
    const s = duel(), r = routes(s), b = s.commander(0)!, at = s.findPlacement("land_factory", b.x + 90, b.z)!, o: Order = { t: "build", def: "land_factory", ...at };
    order(s, [b], o);
    const begun = () => (r.plan(0, [b], [], true).stops.at(-1) as Stop).begun, f = s.spawn("land_factory", 0, at.x, at.z, 1), two = DEFS.land_factory_2;
    expect(begun()).toBe(true);
    f.def = two; expect(begun()).toBe(true);
    f.def = { ...two, id: "forge", from: "land_factory_2" }; expect(begun()).toBe(true); // a third level
    f.def = { ...two, from: "air_factory" }; expect(begun()).toBe(false); // of something else
  });

  test("units halt where the preview says, whatever the order is about", () => {
    const wrong: string[] = [], [bx, bz] = [1500, 380];
    const run = (name: string, who: DefId, set: (s: Sim, put: (id: DefId, o: number, dx: number, dz: number, hp?: number) => Unit) => Order | null) => {
      const s = duel(), at = free(s, bx - 400, bz), u = who === "commander" ? s.commander(0)! : s.spawn(who, 0, at.x, at.z, 1);
      Object.assign(u, at);
      const o = set(s, (id, owner, dx, dz, hp) => { const def = DEFS[id], q = def.cls === "building" ? s.findPlacement(id, bx + dx, bz + dz)! : free(s, bx + dx, bz + dz), v = s.spawn(id, owner, q.x, q.z, 1); if (hp) v.hp = hp; if (def.cls === "building") s.nav.setOccupied((v.cells = s["footprint"](id, v.x, v.z)!), v.id); return v; });
      if (o) order(s, [u], o);
      const { legs, stops } = routes(s).plan(0, [u], [], true), end = spots(legs[0]!).at(-1)!, from = { x: u.x, z: u.z };
      let far = 0, still = 0;
      for (let i = 0; i < 400 && (still < 5 || far < 20); i++) { s.step(); far = Math.max(far, Math.hypot(u.x - from.x, u.z - from.z)); still = Math.hypot(u.x - u.px, u.z - u.pz) < 0.05 ? still + 1 : 0; }
      const miss = Math.hypot(u.x - end.x, u.z - end.z);
      if (legs.length !== 1 || !stops[0]!.ok || far < 20 || miss > 10) wrong.push(`${name}: ${who} halts ${miss.toFixed(1)} from the end of the band, after ${far.toFixed(0)}`);
    };
    const remembered = (s: Sim, v: Unit) => { s.players[0]!.ghosts.set(v.id, { id: v.id, def: v.def, owner: 1, x: v.x, z: v.z }); return v; };
    for (const who of ["tank", "artillery", "commander", "raider"] as const) for (const what of ["solar", "fusion"] as const) {
      run(`attack a ${what} in sight`, who, (s, put) => ({ t: "attack", target: spotted(s, put(what, 1, 0, 0, 1e6)).id }));
      run(`attack a remembered ${what}`, who, (s, put) => ({ t: "attack", target: remembered(s, put(what, 1, 0, 0, 1e6)).id }));
    }
    run("overcharge", "commander", (s, put) => ({ t: "overcharge", target: spotted(s, put("fusion", 1, 0, 0, 1e6)).id }));
    for (const who of ["commander", "engineer"] as const) {
      run("build", who, (s) => ({ t: "build", def: "solar", ...s.findPlacement("solar", bx, bz)! }));
      run("reclaim", who, (s) => { const q = free(s, bx, bz); s.wrecks.set(9999, { id: 9999, def: DEFS.tank, ...q, heading: 0, metal: 500, full: 500 }); return { t: "reclaim", target: 9999 }; });
      for (const t of ["repair", "guard"] as const) {
        run(`${t} something damaged`, who, (_, put) => ({ t, target: put("fusion", 0, 0, 0, 100).id }));
        run(`${t} a builder with nothing to do`, who, (_, put) => ({ t, target: put("engineer", 0, 0, 0).id }));
        run(`${t} a builder at work`, who, (s, put) => { const v = put("engineer_2", 0, 0, 0), b = v.x + 70; order(s, [v], { t: "build", def: "fusion", ...s.findPlacement("fusion", b, v.z)! }); for (let i = 0; i < 20; i++) s.step(); if (!v.job) throw new Error("not at work"); return { t, target: v.id }; });
      }
    }
    for (const who of ["tank", "engineer"] as const) run("guard something whole", who, (_, put) => ({ t: "guard", target: put("tank", 0, 0, 0).id }));
    expect(wrong.join("\n")).toBe("");
  });

  test("in a mixed group only those too far away have a way to go", () => {
    const s = duel(), foe = (() => { const q = free(s, 1500, 380); return s.spawn("solar", 1, q.x, q.z, 1); })(), put = (id: DefId, dx: number, dz = 0) => { const q = free(s, foe.x + dx, foe.z + dz); return s.spawn(id, 0, q.x, q.z, 1); };
    const gun = put("artillery", -260), tank = put("tank", -230, 10), r = routes(s), need = DEFS.tank.weapon!.range * 0.92 + foe.def.radius * 0.7, o: Order = { t: "attack", target: foe.id };
    spotted(s, foe);
    order(s, [gun, tank], o);
    for (const us of [[gun, tank], [tank, gun]]) {
      const { legs, stops } = r.plan(0, us, [], true), go = legs.filter((l) => length(l) > 1);
      expect(go.length).toBe(1);
      expect(spots(go[0]!)[0]).toEqual({ x: tank.x, z: tank.z });
      const end = spots(go[0]!).at(-1)!;
      expect(Math.abs(Math.hypot(end.x - foe.x, end.z - foe.z) - need)).toBeLessThan(10);
      expect(stops).toMatchObject([{ t: "attack", ok: true }]);
    }
    // afterwards they go on from where each of them stood
    order(s, [gun, tank], { t: "move", x: foe.x, z: foe.z + 300 }, true);
    expect(r.plan(0, [gun, tank], [], true).legs.slice(1).map((l) => spots(l)[0])).toEqual([{ x: gun.x, z: gun.z }, spots(r.plan(0, [gun, tank], [], true).legs[0]!).at(-1)!]);
    // the same after a move: what counts is where they are by then
    const by = free(s, foe.x - 230, foe.z), away = free(s, foe.x - 420, foe.z), a1 = s.spawn("artillery", 0, away.x, away.z, 1), t1 = s.spawn("tank", 0, away.x, away.z + 20, 1);
    for (const us of [[a1, t1], [t1, a1]]) {
      order(s, us, { t: "move", ...by });
      order(s, us, o, true);
      const go = r.plan(0, us, [], true).legs.filter((l) => length(l) > 1), end = spots(go[1]!).at(-1)!;
      expect(go.map((l) => l.t)).toEqual(["move", "attack"]);
      expect(spots(go[1]!)[0]).toEqual(spots(go[0]!).at(-1)!);
      expect(Math.abs(Math.hypot(end.x - foe.x, end.z - foe.z) - need)).toBeLessThan(10);
    }
    // and one that stays does not decide how close the others must go
    const near = put("tank", -100), behind = free(s, foe.x - 400, foe.z), a2 = s.spawn("artillery", 0, behind.x, behind.z, 1), chain = [behind, ...Array.from({ length: 5 }, (_, i) => free(s, foe.x - 340 + i * 50, foe.z))].map((q) => s.spawn("artillery", 0, q.x, q.z, 1));
    for (const u of [near, a2, ...chain]) u.orders = [{ ...o }];
    const far1 = spots(r.plan(0, [near, a2, ...chain], [], true).legs.find((l) => length(l) > 1)!).at(-1)!;
    expect(Math.hypot(far1.x - foe.x, far1.z - foe.z)).toBeGreaterThan(280);
    // nor does it matter where they are now, if they go elsewhere first
    const t2 = put("tank", -90, 40), back2 = free(s, foe.x - 300, foe.z);
    order(s, [t2], { t: "move", ...back2 });
    order(s, [t2], o, true);
    expect(length(r.plan(0, [t2], [], true).legs[1]!)).toBeGreaterThan(100);
    // those who end up close together go on together
    const g3 = put("artillery", -need - 20), t3 = put("tank", -need - 20);
    order(s, [g3, t3], o);
    order(s, [g3, t3], { t: "move", ...back2 }, true);
    expect(r.plan(0, [g3, t3], [], true).legs.map((l) => l.t)).toEqual(["attack", "move"]);
    // of two that have to go, the one that must go closest shows the way; aircraft fly right over it
    const fast = put("raider", -230, -10), jet = put("bomber", -230), end = (us: Unit[]) => { for (const u of us) u.orders = [{ ...o }]; const p = spots(r.plan(0, us, [], true).legs[0]!).at(-1)!; return Math.hypot(p.x - foe.x, p.z - foe.z); };
    expect(Math.abs(end([tank, fast]) - end([fast]))).toBeLessThan(10);
    expect(end([tank])).toBeGreaterThan(end([fast]) + 20);
    expect(end([jet])).toBeLessThan(0.1);
    // one can shoot from where it is, the other has no way there
    const [m, there, here] = shoal(90), mr = routes(m), a = m.spawn("tank", 0, here.x, here.z, 1), v = m.spawn("engineer", 1, there.x, there.z, 1), main = m.nav.field(m.nav.cell(here.x, here.z));
    const back = [...m.map.blocked.keys()].map((i) => m.nav.center(i)).find((p) => m.nav.reachable(main, p.x, p.z) && !m.nav.blockedAt(p.x, p.z) && Math.hypot(p.x - there.x, p.z - there.z) > 135 && Math.hypot(p.x - here.x, p.z - here.z) < 65)!, b = m.spawn("tank", 0, back.x, back.z, 1);
    for (let i = 0; i < 4; i++) m.step();
    Object.assign(a, here); Object.assign(b, back);
    for (const us of [[a, b], [b, a]]) {
      for (const u of us) u.orders = [{ t: "attack", target: v.id }];
      const { legs, stops } = mr.plan(0, us, [], true);
      expect(legs.filter((l) => !l.ok).length).toBe(1);
      expect(stops).toMatchObject([{ t: "attack", ok: false, stands: [{ x: a.x, z: a.z }] }]);
    }
  });

  test("a dot on the radar does not tell what it is", () => {
    const s = duel(), r = routes(s), at = free(s, 1500, 380), from = free(s, 1100, 380), t = s.spawn("tank", 0, from.x, from.z, 1), seen = new Set<string>();
    for (const id of ["raider", "jotun", "mex", "forge", "fighter", "bomber"] as const) {
      const v = s.spawn(id, 1, at.x, at.z, 1);
      s.players[0]!.visible.fill(0); s.players[0]!.radar.fill(1);
      seen.add(JSON.stringify(r.plan(0, [t], [{ t: "attack", target: v.id }], true)));
      v.dead = true;
    }
    expect(seen.size).toBe(1);
    expect(JSON.parse([...seen][0]!).stops).toMatchObject([{ t: "attack", next: true, ok: true }]);
    // nor does the overcharge gun, which cannot hit aircraft, and it is known well enough to shoot at from afar
    const c = s.commander(0)!, a = s.spawn("artillery", 0, from.x - 200, from.z, 1), more = new Set<string>();
    for (const id of ["tank", "fighter"] as const) {
      const v = s.spawn(id, 1, at.x, at.z, 1), { legs, stops } = r.plan(0, [c], [{ t: "overcharge", target: v.id }], true), end = spots(r.plan(0, [a], [{ t: "attack", target: v.id }], true).legs[0]!).at(-1)!;
      more.add(JSON.stringify([legs, stops]));
      expect(stops).toMatchObject([{ t: "overcharge" }]);
      inside(Math.hypot(end.x - v.x, end.z - v.z), 330 * 0.92 + 7.5 * 0.7);
      v.dead = true;
    }
    expect(more.size).toBe(1);
  });

  test("a first patrol starts where the click would put it, also for units on the move or at work", () => {
    const s = duel(), kept = routes(s), at = [6, 8, 10, 12].map((i) => free(s, s.map.spots[i]!.x + 40, s.map.spots[i]!.z)), put = (id: DefId, p: { x: number; z: number }, i: number) => { const q = free(s, p.x + (i % 5) * 24, p.z + Math.floor(i / 5) * 24); return s.spawn(id, 0, q.x, q.z, 1); };
    const groups = [[0, 1, 2, 3].map((i) => put("tank", at[0]!, i)), [put("scout", at[1]!, 0), put("tank", at[1]!, 1)], Array.from({ length: 15 }, (_, i) => put((["tank", "raider", "scout"] as const)[i % 3]!, at[2]!, i)), [s.commander(0)!]], to = free(s, 1024, 1024), next: Order[] = [{ t: "patrol", ...at[3]! }], marks = ({ legs, stops }: Plan) => [...stops, ...legs.flatMap((l) => [spots(l)[0]!, spots(l).at(-1)!])];
    for (const g of groups.slice(0, 3)) order(s, g, { t: "move", ...to });
    order(s, groups[3]!, { t: "build", def: "land_factory", ...s.findPlacement("land_factory", s.commander(0)!.x + 150, s.commander(0)!.z)! });
    for (let i = 0; i < 80; i++) {
      s.step();
      for (const g of groups) {
        const a = marks(kept.plan(0, g, next, true)), b = marks(routes(s).plan(0, g, next, true));
        expect(a.length).toBe(b.length);
        a.forEach((p, k) => expect(Math.hypot(p.x - b[k]!.x, p.z - b[k]!.z)).toBeLessThan(1.5)); // a way is kept until the unit has come one unit further
      }
    }
    expect(s.commander(0)!.job).not.toBeNull();
  });

  test("every way that closes a patrol ends at a stop, whoever takes part and wherever they began", () => {
    const s = duel(), r = routes(s), rng = new Rng(5), a = free(s, 1024, 1024), spot = s.map.spots.slice(4, 14), us = [0, 32, 80, 300].map((dx, i) => { const q = free(s, a.x + dx, a.z); return s.spawn(i === 3 ? "scout" : "tank", 0, q.x, q.z, 1); }), wrong = new Set<string>();
    let closed = 0;
    for (let n = 0; n < 400; n++) {
      for (const u of us) u.orders = [];
      for (let k = 0; k < 4; k++) { const p = spot[rng.int(spot.length)]!; order(s, us.filter(() => rng.next() < 0.7).concat(us[rng.int(4)]!), { t: rng.next() < 0.6 ? "patrol" : "move", x: p.x, z: p.z }, true); }
      for (const u of us) if (u.orders[0]?.t === "patrol" && rng.next() < 0.5) u.orders.push(u.orders.shift()!);
      const { legs, stops } = r.plan(0, us, [], true), known = stops.filter((q) => q.t === "patrol");
      for (const l of legs) if (l.t === "patrol") { closed++; const e = spots(l).at(-1)!; if (!known.some((q) => Math.hypot(q.x - e.x, q.z - e.z) < 1)) wrong.add(`${us.map((u) => u.orders.map((q) => q.t[0]).join("")).join(" ")}: ends at ${e.x.toFixed(0)},${e.z.toFixed(0)}`); }
    }
    expect([...wrong].slice(0, 5).join("\n")).toBe("");
    expect(closed).toBeGreaterThan(1000);
    // only the last stop has a way back
    for (const u of us) u.orders = [];
    for (const k of [0, 1, 2]) order(s, [us[0]!], { t: "patrol", x: spot[k]!.x, z: spot[k]!.z }, k > 0);
    const loop = r.plan(0, [us[0]!], [], true).legs;
    expect(loop.length).toBe(5);
    expect(spots(loop[4]!).at(-1)!).toEqual({ x: us[0]!.x, z: us[0]!.z });
    // two that began far apart each go back to their own start, and aircraft fly straight
    const [p, q] = shores(s), jets = [s.spawn("fighter", 0, p.x, p.z, 1), s.spawn("fighter", 0, p.x, p.z + 400, 1)];
    order(s, jets, { t: "patrol", ...q });
    const back = r.plan(0, jets, [], true).legs.slice(-2);
    expect(back.map((l) => spots(l).at(-1)!)).toEqual(jets.map((u) => ({ x: u.x, z: u.z })));
    for (const l of back) { const [b, e] = [spots(l)[0]!, spots(l).at(-1)!]; expect(length(l)).toBeCloseTo(Math.hypot(b.x - e.x, b.z - e.z), 3); }
  });

  test("the way that closes a patrol is the one the click gives", () => {
    const s = duel(), r = routes(s), spot = s.map.spots.slice(6, 12), a = free(s, 1024, 1024), us = [0, 1, 2].map((i) => { const q = free(s, a.x + i * 24, a.z); return s.spawn("tank", 0, q.x, q.z, 1); }), wrong: string[] = [];
    const legs = (all: Leg[]) => all.map((l) => { const p = spots(l), q = p.at(-1)!; return `${l.t} ${p[0]!.x.toFixed(0)},${p[0]!.z.toFixed(0)} > ${q.x.toFixed(0)},${q.z.toFixed(0)}`; }).sort();
    const walk = (t: "move" | "patrol", i: number): Order => ({ t, x: spot[i]!.x, z: spot[i]!.z });
    let loops = 0;
    for (const before of [[], [walk("move", 0)], [walk("patrol", 0)], [walk("patrol", 0), walk("patrol", 1)], [walk("move", 0), walk("patrol", 1)], [walk("patrol", 0), walk("move", 1)]]) for (const o of [walk("patrol", 3), walk("move", 3)]) for (const n of [1, 3]) {
      for (const u of us) u.orders = [];
      const g = us.slice(0, n);
      before.forEach((q, k) => order(s, g, q, k > 0));
      const seen = r.plan(0, g, [o], true), old = r.plan(0, g, [], true);
      order(s, g, o, true);
      const then = r.plan(0, g, [], true), last = then.legs.at(-1)!;
      if (legs(seen.legs).join() !== legs(then.legs).join()) wrong.push(`${n} with ${before.map((q) => q.t)} then ${o.t}\n  shown ${legs(seen.legs).join(" | ")}\n  given ${legs(then.legs).join(" | ")}`);
      if (g[0]!.orders.some((q) => q.t === "patrol")) { loops++; expect(last.t).toBe("patrol"); expect(seen.legs.at(-1)!.next).toBe(true); expect(old.legs.every((l) => !l.next)).toBe(true); expect(then.stops).toContainEqual(expect.objectContaining({ t: "patrol", ...spots(last).at(-1)! })); expect(r.plan(0, g, [], false).legs.length).toBe(1); }
    }
    expect(wrong.slice(0, 4).join("\n")).toBe("");
    expect(loops).toBe(20);
  });

  test("nothing is shown to somebody who can no longer give orders", () => {
    const s = duel(), r = routes(s), b = s.commander(0)!, o: Order = { t: "move", x: b.x + 200, z: b.z + 100 }, next = () => r.plan(0, [b], [o], true).stops.length, give = () => s.issue(0, { c: "order", units: [b.id], order: o, queue: true });
    expect(next()).toBe(1);
    s.players[0]!.alive = false;
    expect([next(), give()]).toEqual([0, "the match is over for you"]);
    s.players[0]!.alive = true;
    s.over = { winner: 1, reason: "" } as unknown as typeof s.over;
    expect([next(), give()]).toEqual([0, "the match is over for you"]);
  });

  test("every place somebody works or shoots from is joined to the target, and it says so if one of them cannot get there", () => {
    const [s, there, here] = shoal(90), r = routes(s), main = s.nav.field(s.nav.cell(here.x, here.z)), open = [...s.map.blocked.keys()].filter((i) => !s.map.blocked[i]).map((i) => s.nav.center(i)).filter((p) => s.nav.reachable(main, p.x, p.z));
    // four builders: one that is there already, two on their way from either side, and one with no way there
    const site = (() => { for (const p of s.map.spots) { const f = s.findPlacement("solar", p.x + 60, p.z); if (f && Math.hypot(f.x - here.x, f.z - here.z) > 400 && [-1, 1].every((k) => open.some((q) => Math.hypot(q.x - f.x - k * 170, q.z - f.z) < 20))) return f; } throw new Error("no site"); })();
    const at = (dx: number) => { const q = open.reduce((a, q) => (Math.hypot(q.x - site.x - dx, q.z - site.z) < Math.hypot(a.x - site.x - dx, a.z - site.z) ? q : a)); return s.spawn("engineer", 0, q.x, q.z, 1); };
    const close = at(-36), west = at(-170), east = at(170), lost = s.spawn("engineer", 0, there.x, there.z, 1), all = [close, west, east, lost], o: Order = { t: "build", def: "solar", ...site };
    let seen = 0;
    for (let set = 1; set < 16; set++) for (const turn of [false, true]) {
      const us = all.filter((_, i) => set & (1 << i));
      if (turn) us.reverse();
      for (const u of all) u.orders = [];
      for (const u of us) u.orders = [{ ...o }];
      const { legs, stops } = r.plan(0, us, [], true), ends = legs.filter((l) => l.ok && length(l) > 1).map((l) => spots(l).at(-1)!), want = [...ends, ...(us.includes(close) ? [{ x: close.x, z: close.z }] : [])], key = (p: { x: number; z: number }) => `${Math.round(p.x)},${Math.round(p.z)}`;
      expect(ends.length).toBe(us.filter((u) => u === west || u === east).length);
      expect([set, turn, stops.length, stops[0]!.ok, stops[0]!.stands.map(key).sort()]).toEqual([set, turn, 1, !us.includes(lost), want.map(key).sort()]);
      seen++;
    }
    expect(seen).toBe(30);
  });

  test("a shared stop has the lowest number, and a rally point does not hide an order", () => {
    const s = duel(), r = routes(s), q = free(s, 1500, 380), a = s.spawn("tank", 0, q.x, q.z, 1), far = free(s, q.x + 200, q.z), b = s.spawn("tank", 0, far.x, far.z, 1), to = free(s, 1300, 500), by = free(s, 1500, 600);
    order(s, [a], { t: "move", ...by });
    order(s, [a], { t: "move", ...to }, true);
    order(s, [b], { t: "move", ...to });
    for (const us of [[a, b], [b, a]]) expect(r.plan(0, us, [], true).stops.map((p) => [p.n, Math.round(p.x)])).toEqual([[1, Math.round(us[0] === a ? by.x : to.x)], [1, Math.round(us[0] === a ? to.x : by.x)]]);
    for (const id of ["land_factory", "air_factory"] as const) {
      const f = s.findPlacement(id, 1650, 420)!, plant = s.spawn(id, 0, f.x, f.z, 1);
      plant.rally = { ...to };
      expect(r.plan(0, [plant, b], [], true).stops.map((p) => p.n).sort()).toEqual([0, 1]);
      // nor does it hide the next click, for a tank that stands by the factory with nothing to do
      const idle = s.spawn("tank", 0, plant.x, plant.z + 60, 1);
      const { legs, stops } = r.plan(0, [plant, idle], [{ t: "move", ...to }], true);
      expect(stops.map((p) => [p.n, p.next]).sort()).toEqual([[0, false], [1, true]]);
      // and each way starts where it belongs, however close they are, also with a second factory beside the first
      expect(legs.map((l) => [l.next, spots(l)[0]])).toEqual(expect.arrayContaining([[false, { x: plant.x, z: plant.z }], [true, { x: idle.x, z: idle.z }]]));
      const g = s.findPlacement(id, plant.x, plant.z + 130)!, twin = s.spawn(id, 0, g.x, g.z, 1);
      twin.rally = { ...to };
      expect(r.plan(0, [plant, twin], [], true).legs.map((l) => spots(l)[0]!)).toEqual([plant, twin].map((u) => ({ x: u.x, z: u.z })));
    }
  });

  test("badges too close for one each become one, with the numbers of all", () => {
    const stop = (n: number, x: number, more: Partial<Stop> = {}): Stop => ({ n, t: "move", x, z: 0, ok: true, next: false, begun: false, stands: [], ...more }), at = (p: Stop) => (p.x < 0 ? null : { x: p.x, y: p.z });
    const says = (l: Stop[]) => badges(l, at).map((b) => [b.x, b.from.n, b.to.n, b.same, b.ok]);
    const many = [stop(2, 100), stop(1, 110), stop(4, 90), stop(3, 200), stop(5, 300, { next: true }), stop(6, -10)];
    expect(says(many)).toEqual([[100, 1, 4, true, true], [200, 3, 3, true, true]]);
    expect(says([stop(1, 0), stop(2, 5, { t: "patrol" })])).toEqual([[0, 1, 2, false, true]]);
    expect(says([stop(1, 0, { t: "build", def: "solar" }), stop(2, 5, { t: "build", def: "radar" })])).toEqual([[0, 1, 2, false, true]]);
    // one that cannot be reached, whichever comes first
    for (const [i, k] of [[true, false], [false, true]] as const) expect(says([stop(1, 0, { ok: i }), stop(2, 5, { ok: k })])).toEqual([[0, 1, 2, true, false]]);
    // a rally point has no number
    for (const l of [[stop(0, 0), stop(2, 5), stop(3, 5)], [stop(3, 0), stop(0, 5), stop(2, 5)]]) expect(says(l)).toEqual([[0, 2, 3, false, true]]);
    expect(says([stop(0, 0), stop(0, 5)])).toEqual([[0, 0, 0, true, true]]);
  });

  test("what several units share shows if one of them cannot get there, and what is ordered already", () => {
    const s = duel(), r = routes(s), [a] = shores(s), main = s.nav.field(s.nav.cell(a.x, a.z)), isle = s.nav.center([...s.map.blocked.keys()].find((i) => !s.map.blocked[i] && !s.nav.reachable(main, s.nav.center(i).x, s.nav.center(i).z))!);
    const put = (id: DefId, dx: number) => { const q = free(s, a.x + dx, a.z); return s.spawn(id, 0, q.x, q.z, 1); }, tank = put("tank", 0), jet = put("fighter", 0), other = put("tank", -24), to = free(s, a.x - 200, a.z);
    order(s, [tank], { t: "move", ...to });
    // the aircraft gets there first in the queue, the tank never does
    for (const us of [[tank, jet], [jet, tank]]) expect(r.plan(0, us, [{ t: "move", ...isle }], true).stops.filter((q) => q.next)).toMatchObject([{ n: 1, ok: false }]);
    expect(r.plan(0, [jet], [{ t: "move", ...isle }], true).stops).toMatchObject([{ n: 1, ok: true }]);
    // and the other way round: the tank first, and the aircraft after what it has to do already
    tank.orders = [];
    order(s, [jet], { t: "move", ...to });
    for (const us of [[tank, jet], [jet, tank]]) expect(r.plan(0, us, [{ t: "move", ...isle }], true).stops.filter((q) => q.next)).toMatchObject([{ n: 1, ok: false }]);
    // the aircraft is on its way there, and only the click for the tank is in vain
    order(s, [jet], { t: "move", ...isle });
    tank.orders = [];
    expect(r.plan(0, [jet], [], true).stops).toMatchObject([{ n: 1, ok: true }]);
    const both = r.plan(0, [jet, tank], [{ t: "move", ...isle }], true).stops;
    expect(both.filter((q) => !q.next)).toMatchObject([{ n: 1, ok: true }]);
    expect(both.filter((q) => q.next)).toMatchObject([{ ok: false }]);
    order(s, [tank], { t: "move", ...to });
    // one has the order already, the other would get it from this click
    for (const us of [[tank, other], [other, tank]]) {
      const { legs, stops } = r.plan(0, us, [{ t: "attackMove", ...to }], true), way = legs.filter((l) => length(l) > 1);
      expect(way).toMatchObject([{ t: "move", next: false }]);
      expect(stops.filter((q) => !q.next)).toMatchObject([{ t: "move", n: 1, ok: true }]);
    }
  });

  test("what there is no time to work out is shown as it was, or a little later", () => {
    const s = duel(), r = routes(s), at = [8, 9, 10].map((i) => free(s, s.map.spots[i]!.x + 40, s.map.spots[i]!.z)), [a, b, c] = at.map((p) => s.spawn("tank", 0, p.x, p.z, 1)) as [Unit, Unit, Unit], to = free(s, 1024, 1024);
    expect(new Routes(s).budget).toBe(3);
    order(s, [a, b, c], { t: "move", ...to });
    const from = (l: Leg) => spots(l)[0]!, was = r.plan(0, [a, b], [], true).legs.map((l) => l.pts), old = { x: b.x, z: b.z };
    expect(was.length).toBe(2);
    for (let i = 0; i < 20; i++) s.step();
    expect(Math.hypot(b.x - old.x, b.z - old.z)).toBeGreaterThan(5);
    r.budget = -1;
    const now = r.plan(0, [a, b, c], [], true).legs;
    expect(now.length).toBe(2); // one new way in every call, however little time there is
    expect(from(now[0]!)).toEqual({ x: a.x, z: a.z });
    expect(now[1]!.pts).toEqual(was[1]!);
    r.budget = Infinity;
    expect(r.plan(0, [a, b, c], [], true).legs.map(from)).toEqual([a, b, c].map((u) => ({ x: u.x, z: u.z })));
  });

  test("time for new ways runs out by the clock, and until then each stop keeps its own way", () => {
    const s = duel(), at = free(s, 1500, 380), t = s.spawn("tank", 0, at.x, at.z, 1), by = [free(s, 1300, 500), free(s, 1500, 700), free(s, 1100, 380), free(s, 1300, 300), free(s, 1600, 300)], now = performance.now;
    by.forEach((p, i) => order(s, [t], { t: "move", ...p }, i > 0));
    try {
      // a clock that moves on one millisecond each time somebody looks at it
      let ms = 1e6;
      performance.now = () => ms++;
      const r = new Routes(s), ends = (l: Leg[]) => l.map((q) => { const e = spots(q).at(-1)!; return by.findIndex((p) => Math.hypot(p.x - e.x, p.z - e.z) < 1); });
      r.budget = 3;
      const first = r.plan(0, [t], [], true);
      expect(ends(first.legs)).toEqual([0, 1]); // the first look sets the end, two more come before it
      // what has not been worked out yet is not said to be out of reach
      expect(first.stops.map((q) => q.ok)).toEqual([true, true, true, true, true]);
      expect(ends(r.plan(0, [t], [], true).legs)).toEqual([0, 1, 2, 3]);
      expect(ends(r.plan(0, [t], [], true).legs)).toEqual([0, 1, 2, 3, 4]);
      // the third stop has moved: it keeps the way it had, or shows none if it is another kind of order now
      r.budget = -1;
      const third = t.orders[2] as { t: string; fx?: number; fz?: number };
      Object.assign(third, { fx: by[2]!.x, fz: by[2]!.z + 200 });
      expect(ends(r.plan(0, [t], [], true).legs)).toEqual([0, 1, 2, 3, 4]);
      Object.assign(third, { t: "attackMove", fz: by[2]!.z + 300 });
      expect(ends(r.plan(0, [t], [], true).legs)).toEqual([0, 1, 3, 4]);
    } finally { performance.now = now; }
  });

  test("a unit that stands on blocked ground first gets off it", () => {
    const s = duel(), r = routes(s), p = free(s, 1024, 1024), to = free(s, 1024, 700), at = s.findPlacement("solar", p.x, p.z)!, t = s.spawn("tank", 0, at.x, at.z, 1), v = s.spawn("solar", 0, at.x, at.z, 1);
    s.nav.setOccupied((v.cells = s["footprint"]("solar", at.x, at.z)!), v.id);
    order(s, [t], { t: "move", ...to });
    const [leg] = r.plan(0, [t], [], true).legs, [from, off, ...rest] = spots(leg!);
    expect(leg!.ok).toBe(true);
    expect(from).toEqual({ x: t.x, z: t.z });
    expect(Math.hypot(off!.x - t.x, off!.z - t.z)).toBeLessThan(48);
    along({ ...leg!, pts: [off!, ...rest].flatMap((q) => [q.x, q.z]) }, (x, z) => { if (s.nav.blockedAt(x, z)) throw new Error(`blocked at ${x},${z}`); });
  });

  /**
   * Every order on something, given to every kind of unit that takes it, for every state the thing can be in,
   * from near and far, as the first order and after a move. A unit must halt where the preview says.
   */
  test("the end of the way is right for every order, unit, target and distance", () => {
    const wrong: string[] = [], [bx, bz] = [1500, 380];
    let cases = 0, dropped = 0, stayed = 0;
    type Put = (id: DefId, o: number, hp?: number) => Unit;
    const targets: Record<string, (s: Sim, put: Put) => { id: number; x: number; z: number }> = {
      "a building in sight": (s, put) => spotted(s, put("solar", 1, 1e6)),
      "a big building in sight": (s, put) => spotted(s, put("fusion", 1, 1e6)),
      "a unit in sight": (s, put) => { const v = put("tank", 1, 1e6); v.def = { ...v.def, weapon: undefined }; return spotted(s, v); },
      "a remembered building": (s, put) => { const v = put("solar", 1, 1e6); s.players[0]!.ghosts.set(v.id, { id: v.id, def: v.def, owner: 1, x: v.x, z: v.z }); return v; },
      "a whole tank": (_, put) => put("tank", 0),
      "a whole building": (_, put) => put("solar", 0),
      "a damaged tank": (_, put) => put("tank", 0, 10),
      "a damaged building": (_, put) => put("fusion", 0, 10),
      "a building site": (_, put) => { const v = put("fusion", 0, 10); v.progress = 0.01; return v; },
      "an idle builder": (_, put) => put("engineer", 0),
      "a builder at work": (s, put) => { const v = put("engineer_2", 0); order(s, [v], { t: "build", def: "fusion", ...s.findPlacement("fusion", v.x + 70, v.z)! }); for (let i = 0; i < 20; i++) s.step(); return v; },
      "an idle factory": (_, put) => put("land_factory", 0),
      "a factory at work": (s, put) => { const v = put("land_factory", 0); s.issue(0, { c: "produce", factory: v.id, def: "jotun", count: 1 }); for (let i = 0; i < 3; i++) s.step(); return v; },
      "a wreck": (s) => { const q = free(s, bx, bz); s.wrecks.set(9999, { id: 9999, def: DEFS.tank, ...q, heading: 0, metal: 5000, full: 5000 }); return { id: 9999, ...q }; },
    };
    const takes: [Order["t"], DefId[]][] = [["attack", ["tank", "raider", "artillery", "commander", "jotun"]], ["overcharge", ["commander"]], ["guard", ["tank", "engineer", "commander", "flak"]], ["repair", ["engineer", "commander"]], ["reclaim", ["engineer", "commander"]]];
    for (const [t, units] of takes) for (const [what, make] of Object.entries(targets)) for (const who of units) for (const later of [false, true]) for (const some of what === "a remembered building" ? [[30], [60], [100], [180], [380]] : [[30, 60, 100, 180, 380]]) { // one that comes near would see it for the others
      if ((t === "reclaim") !== (what === "a wreck") || (t === "attack" || t === "overcharge") !== / in sight|remembered/.test(what)) continue;
      const s = duel(), put: Put = (id, owner, hp) => { const def = DEFS[id], q = def.cls === "building" ? s.findPlacement(id, bx, bz)! : free(s, bx, bz), v = s.spawn(id, owner, q.x, q.z, 1); if (hp) v.hp = hp; if (def.cls === "building") s.nav.setOccupied((v.cells = s["footprint"](id, v.x, v.z)!), v.id); return v; };
      for (const p of s.players) Object.assign(p, { metal: 1e6, energy: 1e6 });
      const v = make(s, put), r = routes(s), as = s.units.map((u) => ({ u, x: u.x, z: u.z, hp: u.hp, progress: u.progress }));
      // one from each distance, each from its own side
      const all = some.map((away) => {
        const a = [30, 60, 100, 180, 380].indexOf(away) * 1.26 + 2.5, at = free(s, v.x + Math.sin(a) * away, v.z + Math.cos(a) * away), from = later ? free(s, at.x + Math.sin(a) * 70, at.z + Math.cos(a) * 70) : at, u = s.spawn(who, 0, from.x, from.z, 1);
        if (later) order(s, [u], { t: "move", ...at });
        order(s, [u], { t, target: v.id } as Order, later);
        s["updateFog"](); // what stands beside it sees it
        const { legs, stops } = r.plan(0, [u], [], true), end = legs.length ? spots(legs.at(-1)!).at(-1)! : from;
        cases++;
        if (stops.length === +later) dropped++; else if (length(legs.at(-1)!) < 1) stayed++;
        return { away, u, end, still: 0 };
      });
      for (let i = 0; i < 600 && all.some((q) => q.still < 12); i++) {
        s.step();
        for (const { u, ...was } of as) Object.assign(u, was); // the target stays as it is
        for (const q of all) q.still = Math.hypot(q.u.x - q.u.px, q.u.z - q.u.pz) < 0.05 && !(later && q.u.orders[0]?.t === "move") ? q.still + 1 : 0;
      }
      for (const { away, u, end } of all) { const miss = Math.hypot(u.x - end.x, u.z - end.z); if (miss > 15) wrong.push(`${t} ${what}, ${who} from ${away}${later ? " after a move" : ""}: ${miss.toFixed(0)} off${u.orders.length ? "" : ", order gone"}`); }
    }
    expect(wrong.join("\n")).toBe("");
    expect([cases, dropped]).toEqual([800, 42]); // nothing to repair, or nothing known to shoot at
    expect(stayed).toBeGreaterThan(300);
  }, 30000);

  test("those who help a builder go to its work, the others to the builder", () => {
    const s = duel(), r = routes(s), q = free(s, 1500, 380), b = s.spawn("engineer_2", 0, q.x, q.z, 1), at = s.findPlacement("fusion", b.x + 70, b.z)!;
    for (const p of s.players) Object.assign(p, { metal: 1e6, energy: 1e6 });
    order(s, [b], { t: "build", def: "fusion", ...at });
    for (let i = 0; i < 20; i++) s.step();
    const from = free(s, 1100, 380), e = s.spawn("engineer", 0, from.x, from.z, 1), t = s.spawn("tank", 0, from.x, from.z + 24, 1);
    for (const us of [[e, t], [t, e]]) {
      order(s, us, { t: "guard", target: b.id });
      const { legs, stops } = r.plan(0, us, [], true), to = (p: { x: number; z: number }, reach: number) => legs.filter((l) => { const q = spots(l).at(-1)!, d = Math.hypot(q.x - p.x, q.z - p.z); return d < reach - 2.9 && d > reach - 12; }).length;
      expect(legs.length).toBe(2);
      expect(to(at, e.def.build!.range + DEFS.fusion.radius * 0.7)).toBe(1);
      expect(to(b, b.def.radius + 48)).toBe(1);
      expect(stops).toMatchObject([{ t: "guard", x: b.x, z: b.z, ok: true }]);
    }
  });

  test("one sent to help an extractor is shown on its way from the moment the upgrade is ordered, not only when it has begun", () => {
    const s = duel(), r = routes(s), q = free(s, 1100, 380), e = s.spawn("engineer", 0, q.x, q.z, 1), at = free(s, 1500, 380), m = s.spawn("mex", 0, at.x, at.z, 1), shown = () => r.plan(0, [e], [], true).stops.map((p) => [p.t, p.x, p.z]);
    order(s, [e], { t: "repair", target: m.id });
    expect(shown()).toEqual([]); // nothing to do there
    m.queue = [{ def: "mex_2", n: 1 }]; expect(shown()).toEqual([["repair", m.x, m.z]]);
    m.queue = []; m.making = { def: "mex_2", progress: 0.5 }; expect(shown()).toEqual([["repair", m.x, m.z]]);
  });

  test("one who cannot get there does not spoil it for the others, and goes on from where it is", () => {
    const [s, there, here] = shoal(90), r = routes(s), main = s.nav.field(s.nav.cell(here.x, here.z)), spot = s.map.spots.find((q) => Math.hypot(q.x - here.x, q.z - here.z) > 400 && s.nav.reachable(main, q.x, q.z))!, q = free(s, spot.x + 40, spot.z), b = s.spawn("engineer", 0, q.x, q.z, 1);
    for (const p of s.players) Object.assign(p, { metal: 1e6, energy: 1e6 });
    order(s, [b], { t: "build", def: "solar", ...s.findPlacement("solar", b.x + 50, b.z)! });
    for (let i = 0; i < 200 && !b.job; i++) s.step();
    expect(b.job).not.toBeNull();
    const e = s.spawn("engineer", 0, here.x, here.z, 1), t = s.spawn("tank", 0, there.x, there.z, 1), to = s.map.spots.find((p) => p !== spot)!;
    for (const us of [[e, t], [t, e]]) {
      order(s, us, { t: "guard", target: b.id });
      const { legs, stops } = r.plan(0, us, [], true);
      expect(legs.map((l) => l.ok).sort()).toEqual([false, true]);
      expect(stops).toMatchObject([{ t: "guard", ok: false, stands: [spots(legs.find((l) => l.ok)!).at(-1)!] }]);
    }
    order(s, [t], { t: "guard", target: b.id });
    order(s, [t], { t: "move", x: to.x, z: to.z }, true);
    expect(r.plan(0, [t], [], true).legs.map((l) => spots(l)[0]!)).toEqual([there, there].map((p) => ({ x: p.x, z: p.z })));
  });

  test("an order the match drops at once is left out, and the next one starts where the unit is", () => {
    const s = duel(), r = routes(s), q = free(s, 1100, 380), e = s.spawn("engineer", 0, q.x, q.z, 1), at = free(s, 1500, 380), whole = s.spawn("tank", 0, at.x, at.z, 1), to = free(s, 1100, 800);
    order(s, [e], { t: "repair", target: whole.id });
    order(s, [e], { t: "move", ...to }, true);
    const { legs, stops } = r.plan(0, [e], [], true);
    expect(stops).toMatchObject([{ n: 2, t: "move" }]);
    expect(legs.map((l) => spots(l)[0])).toEqual([{ x: e.x, z: e.z }]);
    s.step(); s.step();
    expect(e.orders).toMatchObject([{ t: "move" }]);
  });
});
