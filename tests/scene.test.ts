import { expect, test } from "bun:test";
import { Color, Euler, Matrix4, MeshBasicMaterial, Object3D, Quaternion, Scene, Triangle, Vector3, type InstancedBufferAttribute, type InstancedBufferGeometry, type InstancedMesh, type WebGLRenderer } from "three";
import { StrategicCamera } from "../src/render/camera.ts";
import { Beams, Particles } from "../src/render/fx.ts";
import { ICON_SPOT } from "../src/render/icons.ts";
import { CRANE, PUMP, SWAY } from "../src/render/kit.ts";
import { WRECKED } from "../src/render/material.ts";
import { model } from "../src/render/models.ts";
import { Routes } from "../src/render/routes.ts";
import { Batch, Scene3D } from "../src/render/scene.ts";
import { ALL, BOTH } from "../src/render/sight.ts";
import { Terrain } from "../src/render/terrain.ts";
import { Traces } from "../src/render/traces.ts";
import { DEFS, type DefId } from "../src/sim/defs.ts";
import { Nav } from "../src/sim/nav.ts";
import { Sim, angleDiff, type Unit } from "../src/sim/sim.ts";
import { sameLuck } from "./luck.ts";
import { pieces, things } from "./measure.ts";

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

test.each([["land_factory", "land_factory_2", "tank"], ["air_factory", "air_factory_2", "bomber"]] as const)("what the upgrade of a %s adds rises on the factory itself, and a unit on its floor", (one, two, made) => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), b = sim.commander(0)!, at = sim.findPlacement(one, b.x + 90, b.z)!, f = sim.spawn(one, 0, at.x, at.z, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles();
  cam.w = 1440; cam.h = 860; cam.jump(f.x, f.z, 200);
  const seen: [string, number[], number][] = [], part = (id: string, name: string) => (name === "turret" && id !== "tank" ? null : { put: (m: Matrix4, _c: Color, p: number) => { if (id !== "commander") seen.push([`${id} ${name}`, new Vector3().setFromMatrixPosition(m).toArray(), p]); } });
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...hands(), part }), look = () => { seen.length = 0; draw(scene, -1); return seen.map(([what, , p]) => [what, p]); };
  f.making = { def: two, progress: 0.5 };
  expect(look()).toEqual([[`${one} body`, 1.5], [`${two} extra`, 0.5]]); // over 1 cranes rise, see `CRANE`
  expect(seen[1]![1]).toEqual(seen[0]![1]);
  f.making = { def: made, progress: 0.5 }; expect(look()[0]).toEqual([`${one} body`, 1]);
  const cranes = (id: DefId, up: number) => { const g = model(id).body, p = g.getAttribute("position"), move = g.getAttribute("move"), out: string[] = []; for (let i = 0; i < p.count; i++) if (g.getAttribute("info").getW(i) === CRANE) out.push([p.getX(i), p.getY(i) + up * move.getX(i), p.getZ(i), move.getY(i), move.getZ(i), move.getW(i)].map((v) => v.toFixed(3)).join()); return out; };
  if (one === "land_factory") { // fully lifted they hang where those of the new factory do, so nothing jumps, and those rise no further
    expect(cranes(one, 1).length).toBeGreaterThan(100);
    expect([cranes(one, 1), cranes(two, 1)]).toEqual([cranes(two, 0), cranes(two, 0)]);
  } else expect([one, two].map((id) => cranes(id, 0).length)).toEqual([0, 0]); // the air factory has none that move, at either level
  // nor does the paint: its plates are laid out by the same numbers
  const paint = (id: DefId, part: "body" | "extra") => { const g = model(id)[part]!, { start, count } = (g.userData.lod as { start: number; count: number }[])[3]!; return [...g.index!.array.slice(start, start + count)].map((i) => g.getAttribute("info").getZ(i)); }, added = paint(two, "extra"), whole = paint(two, "body").slice(-added.length);
  expect([added.length > 1000, added.filter((v, i) => v !== whole[i]).length]).toEqual([true, 0]);
  f.making = null; f.def = DEFS[two]; expect(look()).toEqual([[`${two} body`, 1]]);
  f.making = { def: made, progress: 0.5 }; look(); expect(seen[1]![1][1]).toBeGreaterThan(seen[0]![1][1]! + (one === "land_factory" ? 3 : 1));
});

test("an aircraft on the deck of an air factory is clear of the hangar, the houses and the cranes", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), b = sim.commander(0)!, at = sim.findPlacement("air_factory", b.x + 90, b.z)!, f = sim.spawn("air_factory", 0, at.x, at.z, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), put: [DefId, Matrix4][] = [];
  cam.w = 1440; cam.h = 860; cam.jump(f.x, f.z, 200);
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...hands(), part: (id: DefId, name: string) => (name === "turret" ? null : { put: (m: Matrix4) => { if (id !== "commander") put.push([id, m.clone()]); } }) }), hit: string[] = [], tried: string[] = [];
  for (const level of ["air_factory", "air_factory_2"] as const) {
    f.def = DEFS[level];
    const stands = pieces(model(level).body).map((c) => c.box).filter((c) => c.max.y > 5); // all that rises over the deck
    expect(stands.length).toBeGreaterThan(10);
    for (const id of f.def.build!.options) {
      if (DEFS[id].from) continue;
      put.length = 0; f.making = { def: id, progress: 0.5 }; draw(scene, -1);
      expect(put.map(([d]) => d)).toEqual([level, id]); tried.push(id);
      const floor = put[0]![1].clone().invert(), t = new Triangle();
      for (const { at } of pieces(model(id).body)) {
        for (const p of at) p.applyMatrix4(put[1]![1]).applyMatrix4(floor);
        for (let i = 0; i < at.length; i += 3) if (stands.some((c) => c.intersectsTriangle(t.set(at[i]!, at[i + 1]!, at[i + 2]!)))) { hit.push(`${level}: ${id}`); break; }
      }
    }
  }
  expect([tried.length, [...new Set(hit)]]).toEqual([6, []]);
});

test("an aircraft stands on the deck of its air factory while it is made", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), b = sim.commander(0)!, at = sim.findPlacement("air_factory", b.x + 90, b.z)!, f = sim.spawn("air_factory", 0, at.x, at.z, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), put: [DefId, Matrix4][] = [];
  cam.w = 1440; cam.h = 860; cam.jump(f.x, f.z, 200);
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...hands(), part: (id: DefId, name: string) => (name === "turret" ? null : { put: (m: Matrix4) => { if (id !== "commander") put.push([id, m.clone()]); } }) }), over: [string, string][] = [];
  for (const level of ["air_factory", "air_factory_2"] as const) {
    f.def = DEFS[level];
    const deck = Math.max(...pieces(model(level).body).map((c) => c.box).filter((c) => c.max.y < 6 && c.min.x < 15 && c.max.x > -15 && c.min.z < 20 && c.max.z > -10).map((c) => c.max.y)); // with what is painted on it
    expect([deck > 4, deck < 4.5]).toEqual([true, true]);
    for (const id of f.def.build!.options) {
      if (DEFS[id].from) continue;
      put.length = 0; f.making = { def: id, progress: 0.5 }; draw(scene, -1);
      const low = Math.min(...pieces(model(id).body).flatMap((c) => c.at).map((p) => p.applyMatrix4(put[1]![1]).y)) - put[0]![1].elements[13]! - deck;
      over.push([`${level}: ${id}`, low < 0 ? `${low.toFixed(2)}, in the deck` : low > 0.5 ? `${low.toFixed(2)}, in the air` : "on the deck"]);
    }
  }
  expect(over).toEqual([["air_factory", "fighter"], ["air_factory", "bomber"], ...["fighter", "bomber", "heavy_fighter", "heavy_bomber"].map((id) => ["air_factory_2", id])].map(([l, id]) => [`${l}: ${id}`, "on the deck"]));
  // what a land factory makes stands where it always has
  f.def = DEFS.land_factory; put.length = 0; f.making = { def: "raider", progress: 0.5 }; draw(scene, -1);
  expect(new Vector3().setFromMatrixPosition(put[1]![1]).sub(new Vector3().setFromMatrixPosition(put[0]![1])).toArray().map((v) => +v.toFixed(3))).toEqual([0, 5, 6]);
});

test.each(["fighter", "bomber", "heavy_fighter", "heavy_bomber"] as const)("a %s takes off from where it stood, without a jump, and is soon where the game has it", (id) => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), b = sim.commander(0)!, at = sim.findPlacement("air_factory_2", b.x + 90, b.z)!, f = sim.spawn("air_factory_2", 0, at.x, at.z, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles();
  cam.w = 1440; cam.h = 860; cam.jump(f.x, f.z, 200); f.rally = { x: f.x + 20, z: f.z - 400 }; // so it has to turn round
  let seen: Matrix4 | null = null;
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...hands(), part: (d: DefId, name: string) => (name === "turret" ? null : { put: (m: Matrix4) => { if (d === id) seen = m.clone(); } }) });
  const look = (alpha: number) => { scene.render(alpha, 0.02, { viewer: -1, selected: new Set(), hover: -1, place: null, line: null, showOrders: false, plans: false, next: [] }); return { p: new Vector3().setFromMatrixPosition(seen!), q: new Quaternion().setFromRotationMatrix(seen!) }; };
  f.making = { def: id, progress: 0.999 }; let last = look(1), far = 0, turn = 0; const nose = (l: typeof last) => new Vector3(0, 0, 1).applyQuaternion(l.q);
  f.making.progress = 1; sim.step(); const u = sim.units.find((v) => v.def.id === id)!, off = look(0); expect([off.p.distanceTo(last.p) < 0.01, off.q.angleTo(last.q) < 0.01]).toEqual([true, true]);
  for (let i = 0; i < 15; i++) {
    for (const alpha of [0, 0.2, 0.4, 0.6, 0.8]) { const now = look(alpha); far = Math.max(far, now.p.distanceTo(last.p)); turn = Math.max(turn, nose(now).angleTo(nose(last))); last = now; }
    sim.step();
  }
  // a fiftieth of a second between two looks. The fastest flies 3.2 in that time
  expect([far < 4 ? "smooth" : `jumps ${far.toFixed(1)}`, turn < 0.2 ? "smooth" : `turns ${turn.toFixed(2)} at once`]).toEqual(["smooth", "smooth"]);
  const { p } = look(1); expect([p.x - u.x, p.y - u.y, p.z - u.z].map((v) => Math.abs(v) < 0.001)).toEqual([true, true, true]);
});

test("an extractor goes on pumping while its upgrade rises around it, and what is added stands clear of the drill", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), b = sim.commander(0)!, at = [...sim.map.spots].sort((p, q) => Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z))[0]!, f = sim.spawn("mex", 0, at.x, at.z, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles();
  cam.w = 1440; cam.h = 860; cam.jump(f.x, f.z, 200);
  const seen: [string, number, number][] = [], part = (id: string, name: string) => (name === "turret" ? null : { put: (_m: Matrix4, _c: Color, p: number, _f: number, state: number) => { if (id !== "commander") seen.push([`${id} ${name}`, p, state]); } });
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...hands(), part, clocks: new WeakMap(), now: 0, passed: 0 }), tick = () => { f.making = null; sim.step(); }, look = () => { seen.length = 0; draw(scene, -1); return seen.map(([what, p]) => [what, p]); }, worked = () => -seen[0]![2];
  // built and working in full all the while: under 1 the shader would stop the drill
  expect(look()).toEqual([["mex body", 1]]);
  let last = worked();
  for (const p of [0, 0.5, 0.99]) { tick(); f.making = { def: "mex_2", progress: p }; expect(look()).toEqual([["mex body", 1 + p], ["mex_2 extra", p]]); expect(worked()).toBeGreaterThan(last); last = worked(); }
  // and it goes on from there when it is done
  tick(); f.def = DEFS.mex_2; expect(look()).toEqual([["mex_2 body", 1]]);
  expect(worked() - last).toBeCloseTo(0.1, 5);
  const g = model("mex").body, info = g.getAttribute("info"), move = g.getAttribute("move"), pumps = pieces(g, (i) => info.getW(i) === PUMP).map((c) => c.box), added = model("mex_2").extra!, how = added.getAttribute("info");
  expect(pumps.length).toBeGreaterThan(3); for (let i = 0; i < how.count; i++) if (how.getW(i)) throw new Error("what is added moves, and would jump when the upgrade is done");
  let far = 0; for (let i = 0; i < info.count; i++) if (info.getW(i) === PUMP) far = Math.max(far, move.getX(i));
  for (const c of pumps) { c.min.y -= far; c.max.y += far; }
  const t = new Triangle(), hit = pieces(added).filter(({ at }) => { for (let i = 0; i < at.length; i += 3) if (pumps.some((c) => c.intersectsTriangle(t.set(at[i]!, at[i + 1]!, at[i + 2]!)))) return true; return false; });
  expect([far > 2, hit.length]).toEqual([true, 0]);
});

test.each([["mex", "mex_2"], ["land_factory", "land_factory_2"], ["air_factory", "air_factory_2"]] as const)("under a building the wreck of an upgraded %s lies as low as that of an ordinary one, but not for a player who does not know of the building", (one, two) => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), b = sim.commander(0)!, at = one === "mex" ? sim.map.spots[0]! : sim.findPlacement(one, b.x + 90, b.z)!, cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), drawn: string[] = [];
  const put = (id: DefId, owner: number, done = 1) => { const u = sim.spawn(id, owner, at.x, at.z, done); sim.nav.setOccupied((u.cells = sim["footprint"](id, at.x, at.z)!), u.id); return u; };
  sim["kill"](put(two, 0), 1); sim.step(); sim.players[0]!.explored.fill(1);
  cam.w = 1440; cam.h = 860; cam.jump(at.x, at.z, 200);
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), routes: new Routes(sim), clocks: new WeakMap(), now: 0, passed: 0, ...hands(), part: (id: string, name: string) => (name === "turret" ? null : { put: (...a: number[]) => { if (a[4]! >= WRECKED) drawn.push(id); } }) });
  const look = (viewer: number) => { drawn.length = 0; draw(scene, viewer); return drawn.join(); }, both = () => [look(0), look(ALL)], low = [one, one], tall = [two, two];
  expect(both()).toEqual(tall);
  const m = put(one, 0, 0.1); expect(both()).toEqual(low);
  m.progress = 1; expect(both()).toEqual(low);
  m.making = { def: two, progress: 0.5 }; expect(both()).toEqual(low);
  m.making = null; m.def = DEFS[two]; expect(both()).toEqual(low);
  m.dead = true; sim.nav.setOccupied(m.cells!, 0); expect(both()).toEqual(tall);
  const foe = put(one, 1); sim.players[0]!.visible.fill(0); expect(both()).toEqual([two, one]);
  sim.players[0]!.ghosts.set(foe.id, { id: foe.id, def: foe.def, owner: 1, x: foe.x, z: foe.z }); expect(both()).toEqual(low); // seen once, and remembered
  expect([...sim.wrecks.values()].map((w) => w.def.id)).toEqual([two]);
});

test("the cranes of a land factory go clear of every unit that is made under them", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), b = sim.commander(0)!, at = sim.findPlacement("land_factory", b.x + 90, b.z)!, f = sim.spawn("land_factory", 0, at.x, at.z, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles();
  cam.w = 1440; cam.h = 860; cam.jump(f.x, f.z, 200);
  const put: [DefId, "body" | "turret", Matrix4][] = [], scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...hands(), part: (id: DefId, name: "body") => (name === "turret" as string && !model(id).turret ? null : { put: (m: Matrix4) => { if (id !== "commander") put.push([id, name, m.clone()]); } }) });
  const hit = new Set<string>(), thin = new Set<string>();
  for (const level of ["land_factory", "land_factory_2"] as const) {
    f.def = DEFS[level];
    const g = model(level).body, info = g.getAttribute("info"), move = g.getAttribute("move"), cranes = pieces(g, (i) => info.getW(i) >= SWAY && move.getY(i) === 6).map((c) => c.box); // two, of five pieces each, that go 6 to each side
    expect([level, cranes.length]).toEqual([level, 10]);
    for (const c of cranes) { c.min.z -= 6; c.max.z += 6; }
    for (const id of f.def.build!.options) {
      if (DEFS[id].from) continue;
      put.length = 0; f.making = { def: id, progress: 0.5 }; draw(scene, -1);
      const floor = put[0]![2].clone().invert(), t = new Triangle();
      expect(put.map(([d, name]) => `${d} ${name}`)).toEqual([`${level} body`, `${id} body`, ...(model(id).turret ? [`${id} turret`] : [])]);
      for (const [, name, m] of put.slice(1)) for (const { box, at } of pieces(model(id)[name]!)) {
        const into = box.max.x - box.min.x < 0.5 ? thin : hit;
        for (const p of at) p.applyMatrix4(m).applyMatrix4(floor);
        for (let i = 0; i < at.length; i += 3) if (cranes.some((c) => c.intersectsTriangle(t.set(at[i]!, at[i + 1]!, at[i + 2]!)))) { into.add(`${level}: ${id} ${name}`); break; }
      }
    }
  }
  expect([...hit]).toEqual(["land_factory: artillery turret"]); // its raised barrel has always gone through the low crane
  // what is thinner than half a unit is let through: the aerials of these do go through a crane, and nothing bends them
  expect([...thin]).toEqual(["land_factory: tank turret", "land_factory: artillery turret", "land_factory_2: heavy_tank turret"]);
});

test("the beams of a factory play over what an upgrade adds, where it is being built, and over a unit on the floor", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), b = sim.commander(0)!, at = sim.findPlacement("land_factory", b.x + 90, b.z)!, f = sim.spawn("land_factory", 0, at.x, at.z, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), beams: number[][] = [];
  cam.w = 1440; cam.h = 860; cam.jump(f.x, f.z, 200);
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...hands(), beams: { begin: () => { beams.length = 0; }, end: () => {}, flash: () => {}, put: (...a: number[]) => beams.push(a) } });
  const g = model("land_factory_2").extra!, all = pieces(g), low = Math.min(...all.map((p) => p.box.min.y)), top = Math.max(...all.map((p) => p.box.max.y)), sides = new Set<string>();
  for (const pr of [0, 0.01, 0.05, 0.3, 0.5, 0.7, 0.97, 0.9999]) for (let i = 0; i < 40; i++) {
    f.making = { def: "land_factory_2", progress: pr }; draw(scene, -1);
    expect(beams.length).toBe(2);
    for (const [, , , x, y, z] of beams as [number, number, number, number, number, number][]) {
      const p = new Vector3(x - f.x, y - f.y, z - f.z), h = low + (top - low) * pr;
      expect([pr, Math.abs(p.y - h) < 0.3, all.some((q) => q.box.distanceToPoint(p) < 0.01)]).toEqual([pr, true, true]);
      if (pr === 0.3 || pr === 0.5) sides.add(`${pr} ${p.x > 0 ? "right" : "left"} ${p.z > 20 ? "gate" : p.z < -20 ? "storey" : "roof"}`);
    }
  }
  expect([...sides].sort()).toEqual(["0.3 left gate", "0.3 left roof", "0.3 right gate", "0.3 right roof", "0.5 left gate", "0.5 left storey", "0.5 right gate", "0.5 right storey"]); // first the houses on the roofs, then the storey
  f.making = { def: "tank", progress: 0.5 }; draw(scene, -1);
  for (const [, , , x, y, z] of beams as [number, number, number, number, number, number][]) expect([Math.abs(x - f.x) < DEFS.tank.radius, Math.abs(z - f.z - 6) < DEFS.tank.radius, y - f.y]).toEqual([true, true, 6 + DEFS.tank.height / 2]);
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
