import { expect, test } from "bun:test";
import { StrategicCamera } from "../src/render/camera.ts";
import { Particles } from "../src/render/fx.ts";
import { WRECKED } from "../src/render/material.ts";
import { Scene3D } from "../src/render/scene.ts";
import { Traces } from "../src/render/traces.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";
import { sameLuck } from "./luck.ts";

sameLuck();

/** Stands in for all that needs a graphics card: whatever is asked of it, it answers with itself, with no elements and as the number 0. */
const nothing: object = new Proxy(() => {}, { get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? () => [].values() : nothing), set: () => true, apply: () => nothing });

test("a wreck that the player does not see now does not glow in the picture either, also when the view changes between two ticks", () => {
  const sim = new Sim(7, [{ name: "a" }, { name: "b" }]), tank = sim.spawn("tank", 1, 1024, 1024, 1), cam = new StrategicCamera((x, z) => sim.height(x, z)), fx = new Particles();
  (sim as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(tank, 1e6, 0); sim.step();
  sim.players[0]!.explored.fill(1); sim.players[0]!.visible.fill(0);
  cam.w = 1440; cam.h = 860; cam.jump(tank.x, tank.z, 200);
  let glow = NaN;
  const real = { sim, cam, fx, traces: new Traces(sim, fx), parts: new Map(), time: 0, shake: 0, part: () => ({ put: (...a: number[]) => { glow = a[4]! - WRECKED; } }) };
  const scene = new Proxy(Object.assign(Object.create(Scene3D.prototype) as object, real), { get: (o, k) => (k in o ? o[k as never] : nothing) }) as unknown as Scene3D;
  const look = (viewer: number) => { glow = NaN; scene.render(1, 0.1, { viewer, selected: new Set(), hover: -1, place: null, line: null, showOrders: false, next: [] }); return glow; };
  const both = look(-1); expect([both > 0.9, both <= 1]).toEqual([true, true]); // one who watches both sides
  expect([look(0), look(-1)]).toEqual([0, both]);
  sim.players[0]!.visible.fill(1); expect(look(0)).toBe(both);
});
