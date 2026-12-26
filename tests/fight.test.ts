import { describe, expect, test } from "bun:test";
import { Matrix4 } from "three";
import { listen } from "../src/audio/mix.ts";
import { showFight } from "../src/render/fight.ts";
import { Beams, Particles } from "../src/render/fx.ts";
import { Guns } from "../src/render/guns.ts";
import { ALL, BOTH, explored, inSight, lookers, partInSight } from "../src/render/sight.ts";
import { Traces } from "../src/render/traces.ts";
import { DEFS, type SizeName } from "../src/sim/defs.ts";
import { Sim, type Fx } from "../src/sim/sim.ts";

/** A match in which player 0 sees everything west of x = 1024, and nothing east of it. It notes what is shown. */
function stage(size?: SizeName) {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }], size), { cols } = sim.map.size, fx = new Particles(), beams = new Beams(), traces = new Traces(sim, fx), guns = new Guns(sim), shown: { k: string; at: number[] }[] = [];
  sim.players[0]!.visible.forEach((_, i, v) => { v[i] = i % cols < 64 ? 1 : 0; });
  for (const [on, k] of [[beams, "flash"], [fx, "muzzle"], [fx, "boom"], [fx, "add"], [traces, "scorch"]] as const) Object.assign(on, { [k]: (...a: unknown[]) => { shown.push({ k, at: (Array.isArray(a[0]) ? a[0] : a) as number[] }); } });
  const show = (viewer: number, ...list: Fx[]) => { shown.length = 0; sim.fx.push(...list); guns.begin(); const shake = showFight(sim, viewer, 1, { x: 1000, z: 1000, dist: 200 }, { guns, beams, fx, traces }); expect(sim.fx.length).toBe(0); return { shake, shown: [...shown], kinds: shown.map((s) => s.k).join(" ") }; };
  return { sim, show, guns, cols };
}
const WEST = 900, EAST = 1150, EDGE = 1024;

describe.each(["normal", "large"] as const)("what a player sees of a fight on a %s map", (size) => {
  test("a beam from gun to target, as far as sight goes", () => {
    const { show } = stage(size);
    for (const viewer of [0, -1]) for (const owner of [0, 1]) for (const [x0, x1] of [[WEST, 980], [WEST, EAST], [EAST, WEST], [EAST, 1200]] as const) {
      const got = show(viewer, { k: "beam", by: 0, owner, x0, y0: 50, z0: 700, x1, y1: 30, z1: 760, big: 1 }), line = got.shown.find((s) => s.k === "flash")?.at, name = [viewer, owner, x0, x1], all = viewer < 0 || owner === 0;
      if (!all && x0 > EDGE && x1 > EDGE) { expect([name, line]).toEqual([name, undefined]); continue; }
      const [a, , az, b, , bz] = line as [number, number, number, number, number, number];
      if (all || (x0 < EDGE && x1 < EDGE)) expect([name, a, b]).toEqual([name, x0, x1]);
      else {
        expect([name, x0 < EDGE ? a : b]).toEqual([name, WEST]); // the end in sight
        const cut = x0 < EDGE ? b : a; // and the other where sight ends, on the way there
        expect([name, cut < EDGE, cut > EDGE - 10]).toEqual([name, true, true]);
        expect((bz - az) / (b - a)).toBeCloseTo(60 / (x1 - x0), 5);
      }
      // sparks where it hits, only if that can be seen
      expect([name, got.kinds.includes("add")]).toEqual([name, viewer < 0 || x1 < EDGE]);
    }
  });

  test("a line on the very edge of sight", () => {
    const { sim } = stage(size), at = (x: number) => [x, 0, 700] as const;
    expect(partInSight(sim, 0, at(1022), at(1026), 1)).toEqual([at(1022), at(1022)]);
    expect(partInSight(sim, 0, at(1026), at(1022), 1)).toEqual([at(1022), at(1022)]);
    expect(partInSight(sim, 0, at(EAST), at(EAST), 1)).toBeNull();
    for (let x = 700; x < 1020; x += 7) { const cut = partInSight(sim, 0, at(x), at(1300 - x / 9), 1)!; expect([inSight(sim, 0, cut[1][0], 700), cut[1][0] > EDGE - 5]).toEqual([true, true]); }
  });

  test("a flash if the gun is in sight, an explosion if the spot is, and what is finished", () => {
    const { show, sim } = stage(size), y = (x: number) => sim.height(x, 700);
    for (const viewer of [0, -1]) for (const x of [WEST, EAST]) {
      const seen = viewer < 0 || x < EDGE, name = [viewer, x];
      const flash = show(viewer, { k: "muzzle", by: 0, kind: "shell", x, y: y(x) + 9, z: 700, big: 1 });
      expect([name, flash.kinds]).toEqual([name, seen ? "muzzle" : ""]);
      if (seen) expect(flash.shown[0]!.at as unknown[]).toEqual([x, y(x) + 9, 700, 1, y(x), [0, 0, 1], false]);
      const boom = show(viewer, { k: "boom", x, y: y(x) + 70, z: 700, big: 3 });
      expect([name, boom.kinds, boom.shake > 0]).toEqual([name, seen ? "boom scorch" : "", seen]);
      if (seen) expect(boom.shown[0]!.at).toEqual([x, y(x) + 70, 700, 3, y(x)]); // with the height of the land
      expect(show(viewer, { k: "boom", x, y: 0, z: 700, big: 1.5 }).shake).toBe(0);
      for (const owner of [0, 1]) expect([name, owner, show(viewer, { k: "done", owner, x, z: 700, def: "tank" }).kinds]).toEqual([name, owner, seen || owner === 0 ? "add" : ""]);
    }
  });

  test("with both sides on show an explosion is seen if either side sees it, and without the fog always", () => {
    const { show, sim, cols } = stage(size), boom = (viewer: number, x: number) => show(viewer, { k: "boom", x, y: 60, z: 700, big: 1 }).kinds !== "", grids = (k: "visible" | "explored") => sim.players[1]![k].forEach((_, i, v) => { v[i] = i % cols >= 72 ? 1 : 0; });
    grids("visible"); grids("explored"); sim.players[0]!.explored.set(sim.players[0]!.visible);
    const places = [WEST, 1100, 1200]; // seen by the first side, by neither and by the second
    expect([0, 1, BOTH, ALL].map((v) => places.map((x) => boom(v, x)))).toEqual([[true, false, false], [false, false, true], [true, false, true], [true, true, true]]);
    expect([0, 1, BOTH, ALL].map((v) => places.map((x) => explored(sim, v, x, 700)))).toEqual([[true, false, false], [false, false, true], [true, false, true], [true, true, true]]);
    expect([0, 1, BOTH, ALL].map((v) => lookers(sim, v).map((p) => p.id))).toEqual([[0], [1], [0, 1], []]);
    // what a side does itself it sees, also where it is dark
    expect([inSight(sim, BOTH, 1100, 700), inSight(sim, BOTH, 1100, 700, 1)]).toEqual([false, true]);
    expect(partInSight(sim, BOTH, [1060, 60, 700], [1100, 60, 700], 1)).toEqual([[1060, 60, 700], [1100, 60, 700]]);
    // what is not seen is not heard
    const heard = (viewer: number, x: number) => { sim.fx = [{ k: "boom", x, y: 60, z: 700, big: 1 }]; const cues = listen(sim, viewer, { x, z: 700, dist: 200, wide: 400, turn: 0 }, () => 0.5); sim.fx = []; return cues.length > 0; };
    expect([0, 1, BOTH, ALL].map((v) => places.map((x) => heard(v, x)))).toEqual([[true, false, false], [false, false, true], [true, false, true], [true, true, true]]);
  });

  test("the end of a unit is seen and heard by its own side, also when nobody else saw the place and the fog has closed over it", () => {
    for (let phase = 0; phase < 4; phase++) for (const viewer of [ALL, BOTH, 1, 0]) {
      const { sim, show } = stage(size), u = sim.spawn("mex", 1, 1024, 1024, 1);
      for (let i = 0; i < 8 + phase; i++) sim.step();
      sim.fx.length = 0; sim["hurt"](u, 1e6, 0); sim.step();
      expect(sim.players.some((_, p) => sim.sees(p, { owner: -1, x: u.x, z: u.z }))).toBe(sim.tick % 4 !== 0); // dark once the fog is worked out anew
      const heard = listen(sim, viewer, { x: u.x, z: u.z, dist: 200, wide: 400, turn: 0 }, () => 0.5).length > 0;
      expect([phase, viewer, heard, show(viewer).kinds]).toEqual([phase, viewer, viewer !== 0, viewer === 0 ? "" : "boom scorch"]);
    }
  });

  test("when a commander falls, one who looks at both sides sees all go up that its side had", () => {
    for (let phase = 0; phase < 4; phase++) {
      const { sim, show } = stage(size), c = sim.commander(1)!; sim.spawn("mex", 1, 1024, 1024, 1);
      for (let i = 0; i < 8 + phase; i++) sim.step();
      sim.fx.length = 0; sim["hurt"](c, 1e6, 0); sim.step();
      expect([phase, show(BOTH).shown.filter((s) => s.k === "boom").length]).toEqual([phase, 3]); // the commander in two, and the extractor
    }
  });

  test("a gun spits fire the way it points, a beam only light, and what is dropped neither", () => {
    const { show, sim } = stage(size), u = sim.spawn("tank", 0, WEST, 700, 1);
    u.turret = Math.PI / 2;
    const flash = (kind: "shell" | "laser" | "bomb") => { const [, , , , , way, cold] = show(-1, { k: "muzzle", by: u.id, kind, x: WEST, y: 0, z: 700, big: 1 }).shown[0]!.at as unknown as [number, number, number, number, number, number[] | undefined, boolean]; return [way?.map((v) => Math.round(v * 1000) / 1000 + 0), cold]; };
    expect([flash("shell"), flash("laser"), flash("bomb")]).toEqual([[[1, 0, 0], false], [[1, 0, 0], true], [undefined, false]]);
  });

  test("a shot out of sight counts, so that the next one comes from the other barrel", () => {
    const { sim, show } = stage(size), u = sim.spawn("jotun", 1, WEST, 700, 1), shot: Fx = { k: "muzzle", by: u.id, kind: "laser", x: WEST, y: 0, z: 700, big: 1 };
    const [a, , b] = [show(0, shot), show(0, { ...shot, x: EAST }), show(0, shot)].map((s) => s.shown[0]?.at);
    expect(a).toEqual(b);
  });
});

test("the big shot of the commander starts on the side of its target, also when he had turned his back", () => {
  const { sim, show, guns } = stage(), c = sim.commander(0)!, foe = sim.spawn("solar", 1, c.x + 120, c.z + 10, 1);
  sim.players[0]!.visible.fill(1); sim.players[0]!.energy = 1e5; c.turret = c.pturret = c.heading = c.pheading = -1.6; c.orders = [{ t: "overcharge", target: foe.id }];
  for (let i = 0; i < 20 && !sim.fx.some((f) => f.k === "beam"); i++) { sim.fx.length = 0; sim.step(); }
  const f = sim.fx.find((f) => f.k === "beam")!;
  sim.fx.length = 0;
  expect(c.pturret).toBe(-1.6);
  // the first frame after the step: drawn almost as it stood before
  const body = new Matrix4().makeRotationY(c.pheading).setPosition(c.px, c.py, c.pz), begin = guns.begin.bind(guns);
  guns.begin = () => { begin(); guns.aim(c, body, c.pheading); };
  const [x, , z] = show(0, f).shown[0]!.at as [number, number, number];
  expect(((x - c.px) * (foe.x - c.x) + (z - c.pz) * (foe.z - c.z)) / Math.hypot(foe.x - c.x, foe.z - c.z)).toBeGreaterThan(DEFS.commander.radius);
});
