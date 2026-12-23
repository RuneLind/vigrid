import { expect, test } from "bun:test";
import { Color, Euler, Matrix4, MeshBasicMaterial, Object3D, Quaternion, Scene, Vector3, type InstancedMesh, type WebGLRenderer } from "three";
import { StrategicCamera } from "../src/render/camera.ts";
import { Particles } from "../src/render/fx.ts";
import { WRECKED } from "../src/render/material.ts";
import { model } from "../src/render/models.ts";
import { Batch, Scene3D } from "../src/render/scene.ts";
import { Traces } from "../src/render/traces.ts";
import { Sim, angleDiff, type Unit } from "../src/sim/sim.ts";
import { sameLuck } from "./luck.ts";

sameLuck();

/** Stands in for all that needs a graphics card: whatever is asked of it, it answers with itself, with no elements and as the number 0. */
const nothing: object = new Proxy(() => {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? () => [].values() : nothing), set: () => true, apply: () => nothing });

/** The scene without a graphics card. `real` are the parts of it that do their work. */
const staged = (real: object) => new Proxy(Object.assign(Object.create(Scene3D.prototype) as object, { parts: new Map(), time: 0, shake: 0 }, real), { get: (o, k) => (k in o ? o[k as never] : nothing) }) as unknown as Scene3D;
const draw = (scene: Scene3D, viewer: number) => scene.render(1, 0.1, { viewer, selected: new Set(), hover: -1, place: null, line: null, showOrders: false, next: [] });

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

test("a builder's beams come out of its tool once it has turned to its work, and never go through its own body", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), u = sim.commander(0)!, cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles(), beams: number[][] = [];
  const site = sim.findPlacement("silo", u.x - 50, u.z)!, way = Math.atan2(site.x - u.x, site.z - u.z), off = () => Math.abs(angleDiff(u.turret, way));
  u.heading = u.pheading = u.turret = u.pturret = way + Math.PI;
  sim.issue(0, { c: "order", units: [u.id], order: { t: "build", def: "silo", ...site } });
  cam.w = 1440; cam.h = 860; cam.jump(u.x, u.z, 200);
  const math = { o: new Object3D(), m2: new Matrix4(), m3: new Matrix4(), q: new Quaternion(), q2: new Quaternion(), up: new Vector3(), v: new Vector3(), tip: new Vector3(), e: new Euler() };
  const scene = staged({ sim, cam, fx, traces: new Traces(sim, fx), ...math, beams: { begin: () => { beams.length = 0; }, end: () => {}, flash: () => {}, put: (...a: number[]) => beams.push(a) }, part: (id: Unit["def"]["id"], name: string) => (name === "turret" && !model(id).turret ? null : { put: () => {} }) });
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
