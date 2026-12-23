import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import * as THREE from "three";
import { Beams, Particles } from "../src/render/fx.ts";

/** What an explosion at this height makes, over land at height 10. Shape 2 is a glow that lies on the ground. */
const made = (y: number, big: number) => { const fx = new Particles(), out: { y: number; shape: number; size: number }[] = [], a = fx.mesh.geometry.getAttribute("aPos"), d = fx.mesh.geometry.getAttribute("aSiz"); fx.update(1); fx.boom(50, y, 50, big, 10); for (let i = 0; i < a.count; i++) if (a.getW(i) === 1) out.push({ y: a.getY(i), shape: d.getW(i), size: d.getX(i) }); return out; };

test("an explosion lights up the ground under it, and only when it is near enough", () => {
  for (const big of [0.5, 1.2, 2.4, 7]) {
    const low = made(14, big).filter((p) => p.shape === 2);
    expect([big, low.map((p) => p.y)]).toEqual([big, [11]]); // on the ground, not where it went off
    expect(low[0]!.size).toBeCloseTo(27 * big, 3);
    expect([big, made(10 + 26 * big, big).filter((p) => p.shape === 2).length, made(10 + 28 * big, big).filter((p) => p.shape === 2).length]).toEqual([big, 1, 0]); // as far up as the glow is wide
    expect(made(10 + 60 * big, big).length).toBe(made(14, big).length - 1); // the rest of it is the same up there
  }
});

test("beams, shock rings and the glow on the ground show from above", () => {
  // the camera sees the back of these quads, and the graphics card leaves out backs unless told otherwise
  for (const { mesh } of [new Beams(), new Particles()]) expect((mesh.material as THREE.Material).side).toBe(THREE.DoubleSide);
});

test("explosions leave each other alone, also in a battle of 600 units at the highest speed", () => {
  const fx = new Particles(), [born, life] = ["aPos", "aVel"].map((k) => fx.mesh.geometry.getAttribute(k) as THREE.InstancedBufferAttribute) as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute], set = born.setXYZW.bind(born), ends: number[] = [];
  let time = 0, cut = 0, most = 0;
  born.setXYZW = (i, ...v) => { if (born.getW(i) >= 0 && born.getW(i) + life.getW(i) > time) cut++; return set(i, ...v); };
  for (let i = 0; i < 9 * 60; i++) {
    time += 1 / 60; fx.update(time);
    if (i % 60 === 0) fx.boom(0, 0, 0, 7, 0); // smoke that lives on for seconds
    for (let k = 0; k < 12; k++) fx.boom(0, 0, 0, 1.2, 0);
    if (i % 60 === 59) { let n = 0; for (let k = 0; k < born.count; k++) if (born.getW(k) + life.getW(k) > time) n++; most = Math.max(most, n); }
  }
  expect(cut).toBe(0);
  expect(most).toBeGreaterThan(14000); // measured in the game: 14,800 at 4x
});

test("the shaders keep to what GLSL defines: smoothstep goes from a lower to a higher edge", () => {
  const wrong: string[] = [], dir = new URL("../src/render/", import.meta.url).pathname;
  let seen = 0;
  for (const f of readdirSync(dir)) for (const [all, a, b] of readFileSync(dir + f, "utf8").matchAll(/smoothstep\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,/g)) { seen++; if (+a! >= +b!) wrong.push(`${f}: ${all}`); }
  expect(seen).toBeGreaterThan(20);
  expect(wrong).toEqual([]);
});
