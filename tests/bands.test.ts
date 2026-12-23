import { expect, test } from "bun:test";
import type { BufferGeometry, Mesh } from "three";
import { Bands } from "../src/render/bands.ts";
import type { Leg } from "../src/render/routes.ts";
import { WORLD } from "../src/sim/defs.ts";

test("draws every route the planner can give, each as long as the map is wide", () => {
  const b = new Bands(() => 0), n = WORLD / 8, legs = Array.from({ length: 160 }, (_, i): Leg => ({ pts: Array.from({ length: n * 2 }, (_, k) => (k % 2 ? i * 12 : k * 4)), t: "move", next: false, ok: true, lift: 0 }));
  b.begin(0, 4, 1, true);
  for (const l of legs) b.put(l, 0xffffff);
  b.end();
  const g = (b.group.children[0] as Mesh).geometry as BufferGeometry;
  expect(g.drawRange.count).toBe(legs.length * (n - 1) * 6);
  expect(Math.max(...(g.index!.array as Uint32Array).subarray(0, g.drawRange.count))).toBeLessThan(g.getAttribute("position").count);
});
