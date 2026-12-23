import { expect, test } from "bun:test";
import { growth, KINDS, type Kind } from "../src/render/plants.ts";
import { measure, mixed } from "./measure.ts";

/** A plant or a stone in one of its versions, the simplest first. */
function look(kind: Kind, q: number) {
  const g = growth(kind), { start, count } = (g.userData.lod as { start: number; count: number }[])[q]!, [pos, nor] = ["position", "normal"].map((k) => Array.from(g.getAttribute(k).array)) as [number[], number[]], idx = Array.from(g.index!.array.slice(start, start + count));
  let low = Infinity, top = -Infinity, wide = 0;
  for (const i of idx) { low = Math.min(low, pos[i * 3 + 1]!); top = Math.max(top, pos[i * 3 + 1]!); wide = Math.max(wide, Math.hypot(pos[i * 3]!, pos[i * 3 + 2]!)); }
  return { triangles: count / 3, low, top, wide, ...measure({ pos, nor, idx }) };
}

test("every plant and stone has all that its colours, light and wind need, and is made only once", () => {
  for (const kind of KINDS) {
    const g = growth(kind), n = g.getAttribute("position").count, normal = g.getAttribute("normal");
    expect([kind, ...["position", "normal", "color", "leaf"].map((k) => { const a = g.getAttribute(k); return [a.itemSize, a.count === n]; })]).toEqual([kind, [3, true], [3, true], [4, true], [4, true]]);
    for (let i = 0; i < n; i++) expect(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1)).toBeLessThan(0.02);
    expect([kind, g.getAttribute("position").array.every(Number.isFinite), Math.max(...g.index!.array) < n, growth(kind) === g, mixed(g, "leaf")]).toEqual([kind, true, true, true, 0]);
  }
});

test("the simpler versions cost less, look as large, and go as far into the ground, so that none stands in the air on a slope", () => {
  for (const kind of KINDS) {
    const [low, mid, full] = [0, 1, 2].map((q) => look(kind, q)) as [ReturnType<typeof look>, ReturnType<typeof look>, ReturnType<typeof look>];
    expect([kind, low.triangles <= mid.triangles, mid.triangles <= full.triangles, low.triangles <= (kind === "ore" ? 1000 : 250)]).toEqual([kind, true, true, true]); // there are thousands of them in the picture from far away
    for (const v of [low, mid]) expect([kind, Math.abs(v.top / full.top - 1) < 0.3, Math.abs(v.wide / full.wide - 1) < 0.35, v.low < -0.15]).toEqual([kind, true, true, true]);
    expect([kind, full.low < -0.15]).toEqual([kind, true]);
  }
});

test("stones are closed, and lit from outside", () => {
  for (const kind of ["rock", "slab", "crag", "stone"] as const) for (const q of [0, 1, 2]) {
    const { gap, wrong, room } = look(kind, q);
    expect([kind, q, gap < 1e-3, wrong, room / look(kind, 2).room > 0.7]).toEqual([kind, q, true, 0, true]);
  }
});
