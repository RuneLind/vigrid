import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import * as THREE from "three";
import { WOODED } from "../src/render/beyond.ts";
import { ICON_FROM, ICON_FULL } from "../src/render/camera.ts";
import { Beams, Particles } from "../src/render/fx.ts";
import { RIM } from "../src/render/signs.ts";
import { sameLuck } from "./luck.ts";

sameLuck();

/** The shapes of particles, see `aSiz` in `fx.ts`. */
const GLOW = 2, DUST = 3, FLASH = 5, SPIT = 7, CLOD = 8;
type Made = { y: number; /** how far from the middle of the explosion */ out: number; way: number[]; shape: number; size: number; end: number; /** how bright it is */ light: number; /** it burns, or shines */ fire: boolean; /** seconds until it is there */ later: number };
/** All that comes of something that happens at second 1. */
const from = (f: (fx: Particles) => void): Made[] => {
  const fx = new Particles(), [a, b, c, d] = ["aPos", "aVel", "aCol", "aSiz"].map((k) => fx.mesh.geometry.getAttribute(k)) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute], out: Made[] = [];
  fx.update(1); f(fx);
  for (let i = 0; i < a.count; i++) if (a.getW(i) >= 1) out.push({ y: a.getY(i), out: Math.hypot(a.getX(i) - 50, a.getZ(i) - 50), way: [b.getX(i), b.getY(i), b.getZ(i)], shape: d.getW(i), size: d.getX(i), end: d.getY(i), light: c.getX(i) + c.getY(i) + c.getZ(i), fire: c.getW(i) === 1, later: a.getW(i) - 1 });
  return out;
};
/** What an explosion at this height makes, over land at height 10. */
const made = (y: number, big: number, ground = 10) => from((fx) => fx.boom(50, y, 50, big, ground));

test("an explosion lights up the ground under it, and only when it is near enough", () => {
  for (const big of [0.5, 1.2, 2.4, 7]) {
    const low = made(14, big).filter((p) => p.shape === GLOW);
    expect([big, low.map((p) => p.y)]).toEqual([big, [11]]); // on the ground, not where it went off
    expect(low[0]!.size).toBeCloseTo(27 * big, 3); expect(low[0]!.end).toBeCloseTo(36 * big, 3);
    expect([big, made(10 + 26 * big, big).filter((p) => p.shape === GLOW).length, made(10 + 28 * big, big).filter((p) => p.shape === GLOW).length]).toEqual([big, 1, 0]); // as far up as the glow is wide
    const fire = (y: number) => made(y, big).filter((p) => p.fire && p.shape !== GLOW).length;
    expect(fire(10 + 60 * big)).toBe(fire(14)); // it burns the same up there
  }
});

test("an explosion throws up earth, or water where it hits a lake, and nothing when it is high in the air", () => {
  const clods = (y: number, big: number, ground = 10) => made(y, big, ground).filter((p) => p.shape === CLOD), mean = (l: Made[]) => l.reduce((s, p) => s + p.light, 0) / l.length;
  for (const big of [0.5, 1.2, 2.4]) {
    const land = clods(12, big), lake = clods(0, big, -4);
    expect([big, land.length > 8, lake.length > 8, clods(10 + 5 + big * 4 + 1, big).length]).toEqual([big, true, true, 0]);
    expect([big, land.every((p) => p.y > 10 && p.y < 12 && p.way[1]! > 0), lake.every((p) => p.y >= 0 && p.y < 1)]).toEqual([big, true, true]); // from the ground, and from the face of the lake, not its bed
    expect(mean(lake) / mean(land)).toBeGreaterThan(4);
  }
  expect(clods(12, 2.4).length).toBeGreaterThan(clods(12, 0.5).length * 2);
});

test("a great explosion throws its earth up from all over the place, a moment after its flash, and not out of one point in front of it", () => {
  for (const [big, great] of [[1.2, false], [3, true], [7, true]] as const) {
    const all = made(12, big).filter((p) => !p.fire && p.out < 40 && (p.shape === CLOD || (p.shape === 0 && p.y === 10.5))), near = all.filter((p) => p.out < 4).length / all.length;
    expect([big, all.length > 12, all.some((p) => p.later === 0), near > 0.5]).toEqual([big, true, !great, !great]);
    if (great) { expect(Math.max(...all.map((p) => p.later))).toBeLessThan(0.4); expect(all.filter((p) => p.shape === CLOD && p.later < 0.1).length).toBeGreaterThan(5); } // the first of it while the flash is still there
  }
});

test("something large goes off again and again, and throws out burning pieces with smoke behind them", () => {
  const later = (big: number) => made(12, big).filter((p) => p.shape === FLASH && p.later > 0.05), trail = (big: number) => made(12, big).filter((p) => !p.fire && p.later > 0.05);
  expect([later(1.2).length, later(3).length > 3, later(3).every((p) => p.later < 0.7)]).toEqual([0, true, true]);
  expect([trail(0.8).length, trail(1.2).length > 5, trail(3).length > trail(1.2).length]).toEqual([0, true, true]);
  expect(made(100, 3).filter((p) => !p.fire && p.later > 0.05).every((p) => p.y > 10)).toBe(true); // none of it below the ground
});

test("a gun spits fire the way it shoots, a large one also to the sides and dust off the ground. A beam only makes light", () => {
  const way: [number, number, number] = [0.6, 0, 0.8], shot = (big: number, up: number, how: [([number, number, number] | undefined)?, boolean?] = [way]) => from((fx) => fx.muzzle(0, 10 + up, 0, big, 10, ...how)), of = (l: Made[], shape: number) => l.filter((p) => p.shape === shape);
  const small = of(shot(0.4, 5), SPIT), large = of(shot(1, 5), SPIT), round = (p: Made) => p.way.map((v) => Math.round(v * 100) / 100);
  expect([small.map(round), large.length, round(large[0]!)]).toEqual([[way], 3, way]);
  for (const p of large.slice(1)) expect(Math.abs(p.way[0]! * way[0] + p.way[2]! * way[2])).toBeLessThan(0.5); // to the side, a little forwards
  expect(large[1]!.way[0]! * large[2]!.way[0]!).toBeLessThan(0); // one each way
  const low = (l: Made[]) => l.filter((p) => p.shape === DUST && p.y < 11.5).length;
  expect([low(shot(1, 5)) > 3, low(shot(1, 20)), low(shot(0.4, 5))]).toEqual([true, 0, 0]);
  expect([of(shot(1, 5), GLOW).length, of(shot(1, 40), GLOW).length]).toEqual([1, 0]);
  expect(shot(1, 5, [way, true]).map((p) => p.shape).sort()).toEqual([GLOW, FLASH]); // a beam
  expect(shot(1, 40, [undefined]).map((p) => p.shape)).toEqual([FLASH]); // a bomb that is dropped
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
      const make = new Function("px", "size", "BARE", "min", "max", `const share = min(1, size), aa = px, small = size, w = .013 + size, wide = .012 + size, soft = .09 + .41*share, fine = share, d1 = share, rag = share - .5, vC = { x: 0, y: size }, ICON_FROM = ${ICON_FROM}, ICON_FULL = ${ICON_FULL}, RIM = ${RIM}, WOODED = ${WOODED}; return [${edges.map((e) => e.replace(/\$\{(.*?)\}/g, "+($1)")).join(", ")}];`) as (...a: unknown[]) => [number, number];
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
