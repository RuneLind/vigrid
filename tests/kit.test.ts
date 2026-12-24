import { describe, expect, test } from "bun:test";
import { Kit, type Level, type Opt } from "../src/render/kit.ts";
import { measure } from "./measure.ts";

const LEVELS: Level[] = [0, 1, 2, 3], WHITE = "#ffffff";

describe("a body from the kit", () => {
  const ring = (r: number, n = 8): [number, number][] => Array.from({ length: n }, (_, i) => [Math.sin((i / n) * 6.2832) * r, -Math.cos((i / n) * 6.2832) * r]);
  /** what is made, how much room it should take up, and how much less it may be as its round sides are cut from flat pieces */
  const all: [string, (k: Kit, o: Opt) => Kit, number, number][] = [
    ["box", (k, o) => k.box(4, 3, 5, 1, 2, 3, WHITE, o), 60, 0.94],
    ["box that gets narrower", (k, o) => k.box(4, 3, 5, 1, 2, 3, WHITE, { taper: 0.5, ...o }), 35, 0.94],
    ["prism", (k, o) => k.prism([[-3, 0], [3, 0], [4, 2], [-2, 3]], 2, 1, 0, 0, WHITE, o), 31, 0.94],
    ["prism, the other way round", (k, o) => k.prism([[-2, 3], [4, 2], [3, 0], [-3, 0]], 2, 1, 0, 0, WHITE, o), 31, 0.94],
    ["plate", (k, o) => k.plate(ring(3), 2, 0, 1, 0, WHITE, o), 50.9, 0.94],
    ["plate, the other way round", (k, o) => k.plate(ring(3).reverse(), 2, 0, 1, 0, WHITE, o), 50.9, 0.94],
    ["slab", (k, o) => k.slab([[0, 0, -2], [6, 1, -1], [6, 1, 1], [0, 0, 3]], [0, 0.5, 0], WHITE, o), 10.5, 0.9],
    ["cylinder", (k, o) => k.cyl(2, 2, 5, 0, 1, 0, WHITE, o), 62.8, 0.72],
    ["tube", (k, o) => k.tube(2, 5, 0, 1, 0, WHITE, o), 62.8, 0.72],
    ["axle", (k, o) => k.axle(2, 5, 0, 1, 0, WHITE, o), 62.8, 0.72],
    ["ball", (k, o) => k.ball(3, 0, 1, 0, WHITE, o), 113.1, 0.6],
    ["ring", (k, o) => k.ring(4, 0.8, 0, 1, 0, WHITE, o), 50.5, 0.55],
    ["pipe", (k, o) => k.pipe([[0, 0, 0], [0, 6, 0], [6, 6, 0]], 0.8, WHITE, { lod: 0, ...o }), 23.6, 0.55],
    ["fuselage", (k, o) => k.loft([-4, 0, 4].map((z) => ({ z, at: ring(2) })), 0, 1, 0, WHITE, o), 90.5, 0.99],
  ];

  test("is closed, faces outwards and is as large as it was asked for, in all four versions, turned or mirrored", () => {
    const ways: [string, (k: Kit, f: (k: Kit) => void) => void, number][] = [
      ["as it is", (k, f) => f(k), 1], ["turned", (k, f) => void k.at(3, 1, -2, f, { rx: 0.4, ry: 2, rz: -0.7 }), 1], ["on both sides", (k, f) => void k.both(f), 2],
      ["five times around", (k, f) => void k.around(5, f), 5], ["half as large", (k, f) => void k.at(0, 0, 0, f, { scale: 0.5 }), 1 / 8],
    ];
    for (const q of LEVELS) for (const [name, f, room, least] of all) for (const [way, put, times] of ways) for (const o of [{}, { bevel: 0 }, { rx: 0.3, rz: 1 }] as Opt[]) {
      const k = new Kit(q, 2.4); put(k, (k) => f(k, o));
      const m = measure(k), full = m.room / (room * times);
      expect([q, name, way, o, m.wrong, m.gap < 0.012, full < 1.004, full > least]).toEqual([q, name, way, o, 0, true, true, true]);
    }
  });

  test("costs less in a simpler version, and what is small is left out of it", () => {
    for (const [name, f] of all.slice(0, -1)) { // a fuselage is made from as many pieces as it is given
      const n = LEVELS.map((q) => { const k = new Kit(q, 1.2); f(k, {}); return k.idx.length / 3; });
      expect([name, n[0]! <= n[1]! && n[1]! <= n[2]! && n[2]! < n[3]!]).toEqual([name, true]);
    }
    const parts = (q: Level) => { const k = new Kit(q); k.box(4, 4, 4, 0, 0, 0, WHITE).box(2, 1, 1, 0, 3, 0, WHITE, { lod: 1 }).box(0.8, 0.8, 0.8, 0, 4, 0, WHITE, { lod: 2 }).box(0.4, 0.4, 0.4, 0, 5, 0, WHITE); return k.bodies.length; };
    expect(LEVELS.map(parts)).toEqual([2, 3, 3, 4]); // the last box is too small for the version next to the full one, and the ones below that draw what is marked for them
  });

  test("has the same paint in every version, whatever was left out before it", () => {
    const own = (q: Level) => { const k = new Kit(q); k.box(4, 4, 4, 0, 0, 0, WHITE).box(1, 1, 1, 0, 3, 0, WHITE, { lod: 2 }).box(3, 3, 3, 9, 0, 0, WHITE); return k.info[k.info.length - 2]! >> 4; };
    expect(new Set(LEVELS.map(own)).size).toBe(1);
  });
});
