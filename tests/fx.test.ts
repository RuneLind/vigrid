import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import * as THREE from "three";
import { ICON_FROM, ICON_FULL } from "../src/render/camera.ts";
import { Beams, Particles } from "../src/render/fx.ts";
import { RIM } from "../src/render/signs.ts";
import { sameLuck } from "./luck.ts";

sameLuck();

/** What an explosion at this height makes, over land at height 10. Shape 2 is a glow that lies on the ground. */
const made = (y: number, big: number) => { const fx = new Particles(), out: { y: number; shape: number; size: number; end: number }[] = [], a = fx.mesh.geometry.getAttribute("aPos"), d = fx.mesh.geometry.getAttribute("aSiz"); fx.update(1); fx.boom(50, y, 50, big, 10); for (let i = 0; i < a.count; i++) if (a.getW(i) === 1) out.push({ y: a.getY(i), shape: d.getW(i), size: d.getX(i), end: d.getY(i) }); return out; };

test("an explosion lights up the ground under it, and only when it is near enough", () => {
  for (const big of [0.5, 1.2, 2.4, 7]) {
    const low = made(14, big).filter((p) => p.shape === 2);
    expect([big, low.map((p) => p.y)]).toEqual([big, [11]]); // on the ground, not where it went off
    expect(low[0]!.size).toBeCloseTo(27 * big, 3); expect(low[0]!.end).toBeCloseTo(36 * big, 3);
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

describe("the shaders keep to what GLSL defines", () => {
  const dir = new URL("../src/render/", import.meta.url).pathname, files = readdirSync(dir).map((f) => [f, readFileSync(dir + f, "utf8")] as const);

  test("smoothstep goes from a lower to a higher edge, whatever the sizes", () => {
    const wrong: string[] = [];
    let seen = 0;
    for (const [f, text] of files) for (const m of text.matchAll(/smoothstep\(/g)) {
      const edges: string[] = [];
      for (let i = m.index + m[0].length, from = i, deep = 0; edges.length < 2; i++) { const c = text[i]; if (c === "(" || c === "{") deep++; else if (c === ")" || c === "}") deep--; else if (c === "," && !deep) { edges.push(text.slice(from, i)); from = i + 1; } }
      // work both out for small and large values of everything they are made of; one that is not listed here fails
      const make = new Function("px", "size", "BARE", "min", "max", `const aa = px, w = size, small = size, pr = { x: size && 1, y: 0 }, vC = { x: 0, y: size }, ICON_FROM = ${ICON_FROM}, ICON_FULL = ${ICON_FULL}, RIM = ${RIM}; return [${edges.map((e) => e.replace(/\$\{(.*?)\}/g, "+($1)")).join(", ")}];`) as (...a: unknown[]) => [number, number];
      seen++;
      for (const px of [1e-4, 0.05, 3]) for (const size of [0, 0.5, 60]) { const [a, b] = make(px, size, 9, Math.min, Math.max); if (!(+a < +b)) { wrong.push(`${f}: ${m[0]}${edges}`); break; } }
    }
    expect(seen).toBeGreaterThan(50);
    expect([...new Set(wrong)]).toEqual([]);
  });

  test("the width of a pixel is never taken for nothing where an edge is made from it", () => {
    const widths = files.flatMap(([f, text]) => [...text.matchAll(/\b(px|aa) = (?:max\([^;]*?|[^;,]*)(?:fwidth|dFdx)[^;]*;/g)].map((m) => ({ f, name: m[1], text: m[0], used: new RegExp(`smoothstep\\((?:[^;]*[+-] ?)?${m[1]}\\b`).test(text) })));
    expect(widths.length).toBeGreaterThan(3);
    for (const w of widths) if (w.used) expect(w.text).toContain("max(1e-4, ");
  });
});

test("more in one frame than there is room for is left out, and the rest still reaches the graphics card", () => {
  const fx = new Particles(), born = fx.mesh.geometry.getAttribute("aPos") as THREE.InstancedBufferAttribute, card = (born.array as Float32Array).slice();
  for (let i = 1; i < 6; i++) {
    for (let k = 0; k < (i % 2 ? 60000 : 100); k++) fx.add(i, k, 0, 0, 0, 0, 0.01, 1, 1, 0, 0, 0, 0, 1);
    fx.update(i);
    for (const r of born.updateRanges) card.set((born.array as Float32Array).subarray(r.start, r.start + r.count), r.start);
    expect(Buffer.compare(Buffer.from(card.buffer), Buffer.from((born.array as Float32Array).buffer))).toBe(0);
  }
});
