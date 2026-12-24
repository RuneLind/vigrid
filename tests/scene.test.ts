import { expect, test } from "bun:test";
import { Color, Euler, Matrix4, MeshBasicMaterial, Object3D, Quaternion, Scene, Vector3, type InstancedBufferAttribute, type InstancedBufferGeometry, type InstancedMesh, type WebGLRenderer } from "three";
import { StrategicCamera } from "../src/render/camera.ts";
import { Beams, Particles } from "../src/render/fx.ts";
import { ICON_SPOT } from "../src/render/icons.ts";
import { WRECKED } from "../src/render/material.ts";
import { model } from "../src/render/models.ts";
import { Routes } from "../src/render/routes.ts";
import { Batch, Scene3D } from "../src/render/scene.ts";
import { ALL, BOTH } from "../src/render/sight.ts";
import { Terrain } from "../src/render/terrain.ts";
import { Traces } from "../src/render/traces.ts";
import { DEFS } from "../src/sim/defs.ts";
import { Nav } from "../src/sim/nav.ts";
import { Sim, angleDiff, type Unit } from "../src/sim/sim.ts";
import { sameLuck } from "./luck.ts";
import { things } from "./measure.ts";

sameLuck();

/** Stands in for all that needs a graphics card: whatever is asked of it, it answers with itself, with no elements and as the number 0. */
const nothing: object = new Proxy(() => {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? () => [].values() : nothing), set: () => true, apply: () => nothing });

/** The scene without a graphics card. `real` are the parts of it that do their work. */
const staged = (real: object) => new Proxy(Object.assign(Object.create(Scene3D.prototype) as object, { parts: new Map(), time: 0, shake: 0 }, real), { get: (o, k) => (k in o ? o[k as never] : nothing) }) as unknown as Scene3D;
/** What it needs to place units, without drawing them. */
const hands = () => ({ o: new Object3D(), m2: new Matrix4(), m3: new Matrix4(), q: new Quaternion(), q2: new Quaternion(), up: new Vector3(), v: new Vector3(), tip: new Vector3(), e: new Euler(), part: (id: Unit["def"]["id"], name: string) => (name === "turret" && !model(id).turret ? null : { put: () => {} }) });
const draw = (scene: Scene3D, viewer: number, plans = false, selected: number[] = []) => scene.render(1, 0.1, { viewer, selected: new Set(selected), hover: -1, place: null, line: null, showOrders: false, plans, next: [] });

test("a wreck that the player does not see now does not glow in the picture either, also when the view changes between two ticks", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), tank = sim.spawn("tank", 1, 1024, 1024, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles();
  (sim as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(tank, 1e6, 0); sim.step();
  sim.players[0]!.explored.fill(1); sim.players[0]!.visible.fill(0);
  cam.w = 1440; cam.h = 860; cam.jump(tank.x, tank.z, 200);
  let glow = NaN;
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), part: () => ({ put: (...a: number[]) => { glow = a[4]! - WRECKED; } }) });
  const look = (viewer: number) => { glow = NaN; draw(scene, viewer); return glow; };
  const both = look(-1); expect([both > 0.9, both <= 1]).toEqual([true, true]); // one who watches both sides
  expect([look(0), look(-1)]).toEqual([0, both]);
  sim.players[0]!.visible.fill(1); expect(look(0)).toBe(both);
});

test("with the fog over both sides a wreck shows where either has been, and glows where either looks. The fog alone does not wipe the ground", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), tank = sim.spawn("tank", 1, 1024, 1024, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), fogs: number[][] = [], [a, b] = sim.players as [Sim["players"][number], Sim["players"][number]];
  (sim as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(tank, 1e6, 0); sim.step();
  cam.w = 1440; cam.h = 860; cam.jump(tank.x, tank.z, 200);
  let glow: number | null = null, wiped = 0;
  const terrain = new Proxy({ setFog: (s: { id: number }[]) => { fogs.push(s.map((p) => p.id)); }, forget: () => { wiped++; } }, { get: (o, k) => (k in o ? o[k as never] : nothing) });
  const scene = staged({ sim, cam, fx, fogViewer: null, traces: new Traces(sim, fx), routes: new Routes(sim), terrain, ...hands(), part: () => ({ put: (...a: number[]) => { if (a[4]! >= WRECKED) glow = a[4]! - WRECKED; } }) });
  const look = (viewer: number) => { glow = null; draw(scene, viewer); return glow === null ? "none" : glow > 0 ? "hot" : "cold"; };
  const know = (seenA: number, wasA: number, seenB: number, wasB: number) => { a.visible.fill(seenA); a.explored.fill(wasA); b.visible.fill(seenB); b.explored.fill(wasB); return [look(ALL), look(BOTH)]; };
  expect([know(0, 0, 0, 0), know(0, 1, 0, 0), know(0, 0, 0, 1), know(1, 1, 0, 0), know(0, 0, 1, 1)]).toEqual([["hot", "none"], ["hot", "cold"], ["hot", "cold"], ["hot", "hot"], ["hot", "hot"]]);
  expect([fogs.slice(0, 2), wiped]).toEqual([[[], [0, 1]], 0]);
  look(0); expect([fogs.at(-1), wiped]).toEqual([[0], 1]);
  look(BOTH); expect([fogs.at(-1), wiped]).toEqual([[0, 1], 1]);
});

test("a builder's beams come out of its tool once it has turned to its work, and never go through its own body", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), u = sim.commander(0)!, cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), beams: number[][] = [];
  const site = sim.findPlacement("silo", u.x - 50, u.z)!, way = Math.atan2(site.x - u.x, site.z - u.z), off = () => Math.abs(angleDiff(u.turret, way));
  u.heading = u.pheading = u.turret = u.pturret = way + Math.PI;
  sim.issue(0, { c: "order", units: [u.id], order: { t: "build", def: "silo", ...site } });
  cam.w = 1440; cam.h = 860; cam.jump(u.x, u.z, 200);
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...hands(), beams: { begin: () => { beams.length = 0; }, end: () => {}, flash: () => {}, put: (...a: number[]) => beams.push(a) } });
  let turning = 0;
  for (let i = 0; i < 20; i++) {
    sim.step(); draw(scene, -1);
    if (u.job && off() > 1) { turning++; expect(beams).toEqual([]); }
  }
  expect([turning > 2, off() < 0.01, beams.length]).toEqual([true, true, 2]);
  const [tx, , tz] = model("commander").turret!.userData.tool as [number, number, number], sin = Math.sin(way), cos = Math.cos(way);
  for (const [x, , z] of beams) expect(Math.hypot(x! - (u.x + tx * cos + tz * sin), z! - (u.z - tx * sin + tz * cos))).toBeLessThan(1);
  sim.spawn("silo", 1, u.x + Math.sin(way) * -70, u.z + Math.cos(way) * -70, 1); // it shoots at this behind its back, and builds on
  for (let i = 0; i < 12; i++) sim.step();
  draw(scene, -1); expect([!!u.job, off() > 2.5, beams.length]).toEqual([true, true, 2]);
  for (const [x, , z] of beams) {
    expect((x! - u.x) * sin + (z! - u.z) * cos).toBeGreaterThan(u.def.radius * 0.5); // on the side of its work
    expect(Math.hypot(x! - u.x, z! - u.z)).toBeLessThan(u.def.radius * 1.2);
  }
});

test("what an upgrade adds rises on the factory itself, and a unit on its floor", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), b = sim.commander(0)!, at = sim.findPlacement("land_factory", b.x + 90, b.z)!, f = sim.spawn("land_factory", 0, at.x, at.z, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles();
  cam.w = 1440; cam.h = 860; cam.jump(f.x, f.z, 200);
  const seen: [string, number[], number][] = [], part = (id: string, name: string) => (name === "turret" && id !== "tank" ? null : { put: (m: Matrix4, _c: Color, p: number) => { if (id !== "commander") seen.push([`${id} ${name}`, new Vector3().setFromMatrixPosition(m).toArray(), p]); } });
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...hands(), part }), look = () => { seen.length = 0; draw(scene, -1); return seen.map(([what, , p]) => [what, p]); };
  f.making = { def: "land_factory_2", progress: 0.5 };
  expect(look()).toEqual([["land_factory body", 1], ["land_factory_2 extra", 0.5]]);
  expect(seen[1]![1]).toEqual(seen[0]![1]);
  f.making = null; f.def = DEFS.land_factory_2; expect(look()).toEqual([["land_factory_2 body", 1]]);
  f.making = { def: "tank", progress: 0.5 }; look(); expect(seen[1]![1][1]).toBeGreaterThan(seen[0]![1][1]! + 3);
});

test("what an enemy builds out of sight leaves the metal and the trees there as they are, until the player has seen it", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), land = new Terrain(sim.map), me = sim.players[0]!, inner = sim as unknown as { hurt(v: Unit, dmg: number, by: number): void; footprint(def: string, x: number, z: number): number[] };
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), routes: new Routes(sim), ...hands(), terrain: { setFog: () => {}, wear: () => {}, paint: () => {}, forget: land.forget.bind(land), update: land.update.bind(land) } });
  cam.w = 1440; cam.h = 860;
  const around = (p: { x: number; z: number }, viewer = 0) => { cam.jump(p.x, p.z, 200); draw(scene, viewer); return things(land).filter((o) => Math.hypot(o.x - p.x, o.z - p.z) < 60).map((o) => `${o.kind} ${o.x} ${o.z}`); };
  const wait = () => { for (let i = 0; i < 12; i++) sim.step(); }, hidden = (p: { x: number; z: number }) => !me.explored[Nav.cell(p.x, p.z)];
  const build = (id: "mex" | "solar", p: { x: number; z: number }) => { const u = sim.spawn(id, 1, p.x, p.z, 1); sim.nav.setOccupied((u.cells = inner.footprint(id, p.x, p.z)), u.id); return u; };
  land.update(0, new Nav(sim.nav.terrain), 200, { x0: 0, x1: 2048, z0: 0, z1: 2048 });
  const ore = sim.map.spots.find((s) => hidden(s) && things(land).some((o) => o.kind === "ore" && Math.hypot(o.x - s.x, o.z - s.z) < 1))!, tree = things(land).find((o) => o.kind === "spruce" && hidden(o) && Math.hypot(o.x - ore.x, o.z - ore.z) > 400 && sim.canPlace("solar", o.x, o.z))!, spots = [ore, sim.snap("solar", tree.x, tree.z)];
  wait(); const free = spots.map((p) => around(p));
  expect([free[0]!.filter((s) => s.startsWith("ore")).length, free[1]!.includes(`spruce ${tree.x} ${tree.z}`)]).toEqual([1, true]);
  const mex = build("mex", ore), solar = build("solar", spots[1]!), covered = (s: string) => [...mex.cells!, ...solar.cells!].includes(Nav.cell(+s.split(" ")[1]!, +s.split(" ")[2]!));
  wait(); expect(spots.map(hidden)).toEqual([true, true]); expect(spots.map((p) => around(p))).toEqual(free);
  const scouts = spots.map((p) => { const q = Nav.center(sim.nav.nearestFree(p.x + 50, p.z)); return sim.spawn("scout", 0, q.x, q.z, 1); });
  wait(); expect([me.ghosts.has(mex.id), me.ghosts.has(solar.id)]).toEqual([true, true]);
  const seen = free.map((l) => l.filter((s) => !covered(s))); expect([seen[0]!.some((s) => s.startsWith("ore")), spots.map((p) => around(p))]).toEqual([false, seen]);
  // the mine is lost while nobody looks: the player only learns that by looking again
  for (const u of scouts) inner.hurt(u, 1e6, 1); wait(); inner.hurt(mex, 1e6, 0); inner.hurt(solar, 1e6, 0); wait(); expect(spots.map((p) => around(p))).toEqual(seen);
  for (const p of spots) { const q = Nav.center(sim.nav.nearestFree(p.x + 50, p.z)); sim.spawn("scout", 0, q.x, q.z, 1); }
  wait(); expect(spots.map((p) => around(p))).toEqual(free.map((l) => l.filter((s) => s.startsWith("ore") || !covered(s))));
  const last = sim.map.spots.find(hidden)!; build("mex", last); wait(); // after the match the fog is lifted, and all of it shows
  expect([0, -1].map((viewer) => around(last, viewer).some((s) => s.startsWith("ore")))).toEqual([true, false]);
  // one who has seen everything now looks through the eyes of a side that has not
  const wood = things(land).find((o) => o.kind === "spruce" && hidden(o) && sim.canPlace("solar", o.x, o.z))!, base = sim.snap("solar", wood.x, wood.z), whole = around(base);
  build("solar", base); wait();
  expect([-1, 0].map((viewer) => around(base, viewer).includes(`spruce ${wood.x} ${wood.z}`))).toEqual([false, true]);
  expect(around(base)).toEqual(whole);
});

test("an explosion and a beam that one side saw are gone from the picture when another side looks", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), foe = sim.commander(1)!, cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), beams = new Beams();
  const scene = staged({ sim, cam, fx, beams, traces: new Traces(sim, fx), routes: new Routes(sim), ...hands() }), at = (name: string) => fx.mesh.geometry.getAttribute(name) as InstancedBufferAttribute, inner = scene as unknown as { time: number; shake: number }, time = () => inner.time;
  const live = () => { let n = 0; for (let i = 0; i < at("aPos").count; i++) if (at("aPos").getW(i) + at("aVel").getW(i) > time()) n++; return n; }, strips = () => (beams.mesh.geometry as InstancedBufferGeometry).instanceCount;
  const blast = () => { fx.boom(foe.x, foe.y, foe.z, 2, foe.y); beams.flash([0, 0, 0, 9, 9, 9], 1, new Color(), time(), 9); };
  cam.w = 1440; cam.h = 860; cam.jump(foe.x, foe.z, 200);
  draw(scene, 1); blast(); draw(scene, 1); expect([live() > 50, strips()]).toEqual([true, 1]);
  const sent = at("aPos").version; inner.shake = 5; draw(scene, 0); expect([live(), strips(), inner.shake]).toEqual([0, 0, 0]);
  expect([at("aPos").version > sent, at("aPos").updateRanges]).toEqual([true, []]); // the graphics card gets the whole list anew
  draw(scene, 0); blast(); draw(scene, 0); const mine = live(); expect([mine > 50, strips()]).toEqual([true, 1]);
  expect([at("aPos").updateRanges.length > 0]).toEqual([true]);
  draw(scene, -1); expect([live() > 0.5 * mine, strips()]).toEqual([true, 1]); // who sees everything saw this too
  fx.forget(); blast(); fx.update(time()); expect([live() > 50, at("aPos").updateRanges]).toEqual([true, []]); // also when something new burns at once
});

test("a side that somebody else plays shows all it has on order, or that of the selected units, and one's own only what is selected", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), sites: string[] = [], [mine, foe] = [0, 1].map((p) => sim.commander(p)!) as [Unit, Unit], e = sim.spawn("engineer", 1, foe.x + 40, foe.z + 40, 1);
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), routes: new Routes(sim), ...hands(), sketch: (id: string) => { sites.push(id); } });
  cam.w = 1440; cam.h = 860; cam.jump(foe.x, foe.z, 400);
  const order = (u: Unit, def: "solar" | "radar" | "silo", queue = false) => { const at = sim.findPlacement(def, u.x + (queue ? 130 : -130), u.z)!; expect(sim.issue(u.owner, { c: "order", units: [u.id], order: { t: "build", def, ...at }, queue })).toBeNull(); };
  order(mine, "silo"); order(foe, "solar"); order(foe, "radar", true); order(e, "silo");
  const look = (viewer: number, plans: boolean, selected: Unit[] = []) => { sites.length = 0; draw(scene, viewer, plans, selected.map((u) => u.id)); return [...sites].sort(); };
  expect(look(1, true)).toEqual(["radar", "silo", "solar"]);
  expect([look(1, true, [foe]), look(1, true, [e])]).toEqual([["radar", "solar"], ["silo"]]);
  expect(look(1, true, [mine])).toEqual(["radar", "silo", "solar"]); // it stands in the way of nothing
  expect([look(0, false), look(-1, false)]).toEqual([[], []]);
});

test("the metal under an extractor nobody has found looks as free from above as any other", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), at: string[] = [];
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), routes: new Routes(sim), ...hands(), icons: { begin: () => { at.length = 0; }, end: () => {}, put: (...a: number[]) => { if (a[4] === ICON_SPOT) at.push(`${a[0]} ${a[2]}`); } } });
  cam.w = 1440; cam.h = 860; cam.jump(1024, 1024, 2400);
  const spots = sim.map.spots.filter((p) => !sim.players[0]!.explored[Nav.cell(p.x, p.z)]), hold = (owner: number, p: (typeof spots)[number]) => { const m = sim.spawn("mex", owner, p.x, p.z, 1); (sim as unknown as { spotTaken: Map<string, number> }).spotTaken.set(p.id, m.id); return m; };
  const [found, lost, own] = [hold(1, spots[0]!), hold(1, spots.at(-1)!), hold(0, spots[1]!)];
  sim.players[0]!.ghosts.set(found.id, { id: found.id, def: found.def, owner: 1, x: found.x, z: found.z });
  const free = (viewer: number) => { draw(scene, viewer); return [found, lost, own].map((m) => at.includes(`${m.x} ${m.z}`)); };
  expect([free(0), free(-1)]).toEqual([[false, true, false], [false, false, false]]);
});

test("models are drawn in full close up and simpler farther out. A large battle makes all of them simpler, without going back and forth", () => {
  const cost = [1, 2, 4, 10]; // of the four versions, for each model
  let models = 100;
  const scene = Object.assign(Object.create(Scene3D.prototype) as object, { level: 3, parts: new Map([["a", { weight: (q: number) => cost[q]! * models }], ["b", { weight: (q: number) => cost[q]! * models }]]) }) as unknown as { level: number; pick(dist: number): number }, look = (dist: number) => (scene.level = scene.pick(dist));
  expect([90, 169, 171, 399, 401, 559, 561, 2000].map(look)).toEqual([3, 3, 2, 2, 1, 1, 0, 0]);
  look(90); models = 49_000; expect(look(90)).toBe(3); // 980,000 triangles
  models = 51_000; expect([look(90), look(450)]).toEqual([2, 1]);
  look(90); models = 45_000; expect(look(90)).toBe(2); // not back before there is room to spare
  models = 39_000; expect(look(90)).toBe(3);
  models = 1e6; expect(look(90)).toBe(0); // something is always drawn
});

test("a copy of a model comes out as it was put in, however many there are, and its shadow is made from a simpler version", () => {
  const scene = new Scene(), geo = model("tank").body, lod = geo.userData.lod as { start: number; count: number }[], b = new Batch(geo, new MeshBasicMaterial(), scene, new MeshBasicMaterial(), 4), at = new Matrix4();
  for (let frame = 0; frame < 2; frame++) {
    for (let i = 0; i < 50; i++) b.put(at.makeTranslation(i, 5, -i), new Color(i / 50, 0, 1), 1, i / 50, -i, 1, 3);
    expect([b.weight(3), b.weight(0)]).toEqual([(50 * lod[3]!.count) / 3, (50 * lod[0]!.count) / 3]);
    b.end(2, 1);
    const [mesh] = scene.children as [InstancedMesh], g = mesh.geometry, team = g.getAttribute("iTeam"), info = g.getAttribute("iInfo"), range = () => ({ start: g.drawRange.start, count: g.drawRange.count });
    expect([scene.children.length, mesh.count, mesh.visible, range()]).toEqual([1, 50, true, lod[2]]);
    for (let i = 0; i < 50; i++) { mesh.getMatrixAt(i, at); expect([at.elements[12], at.elements[13], at.elements[14], team.getW(i), info.getX(i), info.getW(i)]).toEqual([i, 5, -i, 3, 1, -i]); expect(team.getX(i)).toBeCloseTo(i / 50, 5); expect(info.getY(i)).toBeCloseTo(i / 50, 5); }
    const shadow = [mesh.onBeforeShadow, mesh.onAfterShadow].map((f) => { (f as unknown as (gl: WebGLRenderer) => void).call(mesh, {} as WebGLRenderer); return range(); });
    expect(shadow).toEqual([lod[1]!, lod[2]!]);
  }
  b.end(3, 1); expect((scene.children[0] as InstancedMesh).visible).toBe(false);
});
