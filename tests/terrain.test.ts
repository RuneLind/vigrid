import { expect, test } from "bun:test";
import * as THREE from "three";
import { Terrain } from "../src/render/terrain.ts";
import { WORLD } from "../src/sim/defs.ts";
import { Nav } from "../src/sim/nav.ts";
import { Sim } from "../src/sim/sim.ts";

const ALL = { x0: 0, x1: WORLD, z0: 0, z1: WORLD };
/** The land of a match, and where the trees and rocks stand that are drawn. */
function land() {
  const s = new Sim(7, [{ name: "a" }, { name: "b" }]), t = new Terrain(s.map), decor = (t.group.children.filter((c) => c instanceof THREE.InstancedMesh) as THREE.InstancedMesh[]).slice(0, 2);
  const at = () => decor.map((m) => Array.from({ length: m.count }, (_, i) => ({ x: m.instanceMatrix.array[i * 16 + 12]!, z: m.instanceMatrix.array[i * 16 + 14]! })));
  return { s, look: (view: typeof ALL) => { t.update(0, s.nav, true, view); return at(); } };
}

test("trees and rocks are drawn where the camera looks, with room for shadows that fall into the picture", () => {
  const { look } = land(), all = look(ALL), near = (o: { x: number; z: number }, v: typeof ALL, by: number) => o.x > v.x0 - by && o.x < v.x1 + by && o.z > v.z0 - by && o.z < v.z1 + by;
  expect(all.map((l) => l.length > 200)).toEqual([true, true]);
  for (const [x, z] of [[300, 300], [1024, 1024], [1700, 420], [60, 1990]] as const) {
    const view = { x0: x - 150, x1: x + 150, z0: z - 100, z1: z + 100 }, drawn = look(view);
    drawn.forEach((l, k) => {
      expect(l.filter((o) => near(o, view, 90)).length).toBe(all[k]!.filter((o) => near(o, view, 90)).length);
      expect(l.every((o) => near(o, view, 131))).toBe(true);
    });
  }
  expect(look(ALL)).toEqual(all);
});

test("a tree that made way for a building does not grow back when the building falls", () => {
  const { s, look } = land(), [trees] = look(ALL) as [{ x: number; z: number }[]], cell = Nav.cell(trees[0]!.x, trees[0]!.z), left = trees.filter((o) => Nav.cell(o.x, o.z) !== cell);
  s.nav.setOccupied([cell], 99); expect(look(ALL)[0]).toEqual(left);
  s.nav.setOccupied([cell], 0); expect(look(ALL)[0]).toEqual(left);
});
