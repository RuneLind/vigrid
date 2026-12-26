import { expect, test } from "bun:test";
import { SkirmishAI } from "../src/ai/skirmish.ts";
import { generateMap } from "../src/sim/map.ts";
import { Nav, type FlowField } from "../src/sim/nav.ts";
import { Rng } from "../src/sim/rng.ts";
import { Sim } from "../src/sim/sim.ts";

const seen = (f: FlowField) => f.dist.filter((d) => d < 0x3fffffff).length;

test("the way is the same as from a search of the whole map, whatever state the field is in", () => {
  const map = generateMap(7), part = new Nav(map.blocked), whole = new Nav(map.blocked), rng = new Rng(5), open = [...map.blocked.keys()].filter((i) => !map.blocked[i]), any = () => open[Math.floor(rng.range(0, open.length))]!;
  // an island: a ring of buildings that nobody gets out of
  const inside = part.cell(1024, 1024), ring = [...map.blocked.keys()].filter((i) => { const r = Math.max(Math.abs((i % 128) - (inside % 128)), Math.abs(Math.floor(i / 128) - Math.floor(inside / 128))); return r === 2; });
  const goals = Array.from({ length: 110 }, any), built: number[][] = [], states = new Map<string, number>();
  for (const n of [part, whole]) n.setOccupied(ring, 1);
  for (let tick = 0; tick < 400; tick++) {
    for (const n of [part, whole]) n.beginTick();
    if (tick % 9 === 4) {
      const c = any(), block = built.length > 12 ? built.shift()! : [c, c + 1, c + 128, c + 129], id = part.occupied[block[0]!] ? 0 : 2;
      if (!block.some((i) => ring.includes(i) || i === inside)) { for (const n of [part, whole]) n.setOccupied(block, id); if (id) built.push(block); }
    }
    for (let k = 0; k < 6; k++) {
      // most ask for somewhere close by, as in a fight, and now and then for a place that has not been asked for in a long time
      const goal = goals[Math.floor(rng.range(0, tick % 40 < 30 ? 12 : goals.length))]!, g = part.center(goal), near = rng.range(0, 1) < 0.7;
      const at = tick % 25 === 0 && k === 0 ? inside : near ? part.cell(g.x + rng.range(-200, 200), g.z + rng.range(-200, 200)) : any(), p = part.center(at), had = part["cache"].get(goal);
      const state = [!had ? "new" : had.version === part.version ? "up to date" : part["budget"] > 0 ? "old, brought up to date" : "old", !had ? "" : had.upTo >= had.dist[at]! ? "reached" : at === inside ? "no way there" : "not reached"].join(", ");
      states.set(state, (states.get(state) ?? 0) + 1);
      expect([tick, state, part.waypoint(part.field(goal, at), p.x, p.z)]).toEqual([tick, state, whole.waypoint(whole.field(goal), p.x, p.z)]);
    }
    if (tick % 50 === 49) { const g = goals[tick % 12]!; expect(part.field(g).dist).toEqual(whole.field(g).dist); } // asked for all of it, as the route preview does
  }
  for (const a of ["up to date", "old, brought up to date", "old"]) for (const b of ["reached", "not reached"]) expect([a, b, (states.get(`${a}, ${b}`) ?? 0) > 9]).toEqual([a, b, true]);
  expect([...states.keys()].filter((s) => s.includes("no way")).length).toBeGreaterThan(1);
  expect(states.get("new, ")).toBeGreaterThan(goals.length); // some were thrown out and begun again
});

test("a way to something close by does not take a search of the whole map, and a larger map does not make it longer", () => {
  const looked = (["normal", "large"] as const).map((size) => {
    const map = generateMap(7, size), nav = new Nav(map.blocked), { x, z } = map.starts[0]!, goal = nav.nearestFree(x, z), all = seen(new Nav(map.blocked).field(goal));
    const f = nav.field(goal, nav.nearestFree(x + 150, z)), some = seen(f);
    expect([size, some < all / 10]).toEqual([size, true]);
    expect(seen(nav.field(goal, nav.nearestFree(x, z + 100)))).toBe(some); // still within what is known
    expect(seen(nav.field(goal, nav.nearestFree(x + 500, z)))).toBeGreaterThan(some);
    expect(seen(nav.field(goal))).toBe(all);
    return some;
  });
  expect(looked[1]!).toBeLessThan(looked[0]! * 2);
});

test("somebody who cannot get there has all of it searched once, and not again each time", () => {
  const map = generateMap(7), nav = new Nav(map.blocked), goal = nav.nearestFree(map.starts[0]!.x, map.starts[0]!.z), wall = map.blocked.indexOf(1);
  const f = nav.field(goal, wall), before = f.dist;
  let looked = 0;
  f.dist = new Proxy(before, { get: (o, k) => { looked++; const v = o[k as never] as unknown; return typeof v === "function" ? v.bind(o) : v; } });
  nav.field(goal, wall);
  expect(looked).toBeLessThan(9);
  expect(seen({ ...f, dist: before })).toBe(seen(new Nav(map.blocked).field(goal)));
});

test("a match goes exactly as when every search covers the whole map", () => {
  let partly = 0;
  const play = (all: boolean) => {
    const s = new Sim(3, [{ name: "a" }, { name: "b" }]), ai = [0, 1].map((i) => new SkirmishAI(s, i, "hard")), { nav } = s, field = nav.field.bind(nav), marks: string[] = [];
    nav.field = (goal, from) => { const f = field(goal, all ? -1 : from); if (seen(f) < 6000) partly++; return f; };
    while (!s.over && s.tick < 3500) { for (const a of ai) a.tick(); s.step(); s.fx.length = 0; if (s.tick % 100 === 0) marks.push(s.hash()); }
    return marks;
  };
  const whole = play(true);
  expect(partly).toBe(0);
  expect(play(false)).toEqual(whole);
  expect(partly).toBeGreaterThan(500);
}, 30_000);
