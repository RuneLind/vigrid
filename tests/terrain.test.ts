import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { growth, KINDS, type Kind } from "../src/render/plants.ts";
import { Terrain } from "../src/render/terrain.ts";
import { WORLD } from "../src/sim/defs.ts";
import { heightAt } from "../src/sim/map.ts";
import { Nav } from "../src/sim/nav.ts";
import { Sim } from "../src/sim/sim.ts";

const ALL = { x0: 0, x1: WORLD, z0: 0, z1: WORLD };
type View = typeof ALL;
/** Something that grows or lies on the land. up: where its top points */
interface Thing { kind: Kind; x: number; y: number; z: number; up: THREE.Vector3 }

/** The land of a match, and what is drawn on it. */
function land(seed = 7) {
  const s = new Sim(seed, [{ name: "a" }, { name: "b" }]), t = new Terrain(s.map), stands = t.woods.group.children as THREE.InstancedMesh[];
  /** @param passed seconds of the match since the last time */
  const look = (view: View = ALL, dist = 300, passed = 0): Thing[] => {
    t.update(0, s.nav, dist, view, passed);
    if (!t.woods.group.visible) return [];
    return stands.flatMap((m) => { const kind = KINDS.find((k) => growth(k) === m.geometry)!, e = m.instanceMatrix.array; return Array.from({ length: m.visible ? m.count : 0 }, (_, i) => ({ kind, x: e[i * 16 + 12]!, y: e[i * 16 + 13]!, z: e[i * 16 + 14]!, up: new THREE.Vector3(e[i * 16 + 4], e[i * 16 + 5], e[i * 16 + 6]).normalize() })); });
  };
  return { s, t, look };
}
const near = (o: { x: number; z: number }, v: View, sun: number, lee = sun) => o.x > v.x0 - sun && o.x < v.x1 + lee && o.z > v.z0 - sun && o.z < v.z1 + lee;
const TREES: Kind[] = ["spruce", "tall", "young", "pine", "birch", "dead"];

describe("what grows and lies on the land", () => {
  test("stands on the ground, everywhere but where the match starts and on the metal", () => {
    for (const seed of [7, 42]) {
      const { s, look } = land(seed), all = look(), count = (kinds: Kind[]) => all.filter((o) => kinds.includes(o.kind)).length;
      expect([seed, count(TREES) > 1500, count(["bush"]) > 300, count(["rock", "slab", "crag"]) > 800, count(["ore"]) === s.map.spots.length]).toEqual([seed, true, true, true, true]);
      for (const o of all) { const h = heightAt(s.map, o.x, o.z) + 1e-3; expect([o.kind, o.y <= h, o.y > h - 1.7]).toEqual([o.kind, true, true]); }
      const trees = all.filter((o) => TREES.includes(o.kind)), closest = (to: readonly { x: number; z: number }[]) => Math.min(...trees.flatMap((o) => to.map((p) => Math.hypot(o.x - p.x, o.z - p.z))));
      expect([closest(s.map.starts) >= 150, closest(s.map.spots) >= 36]).toEqual([true, true]);
      expect(trees.every((o) => o.up.y > 0.999)).toBe(true); // trees grow upwards on a slope too
    }
  });

  test("is drawn where the camera looks, with room for shadows that fall into the picture, and not at all from far away", () => {
    const { look } = land(), all = look();
    for (const [x, z] of [[300, 300], [1024, 1024], [1700, 420], [60, 1990]] as const) {
      const view = { x0: x - 150, x1: x + 150, z0: z - 100, z1: z + 100 }, drawn = look(view);
      expect(drawn.filter((o) => near(o, view, 45, 12)).length).toBe(all.filter((o) => near(o, view, 45, 12)).length); // the sun stands at -x, -z
      expect(drawn.every((o) => near(o, view, 85, 52))).toBe(true);
    }
    expect([look(ALL, 1499).length, look(ALL, 1501).length, look().length]).toEqual([all.length, 0, all.length]);
  });

  test("is simpler the farther away the camera is", () => {
    const { t, look } = land(), cost = (dist: number) => { look(ALL, dist); return t.woods.group.children.reduce((n, m) => n + (m as THREE.InstancedMesh).count * (m as THREE.InstancedMesh).geometry.drawRange.count, 0); }, [near, mid, far] = [150, 400, 900].map(cost) as [number, number, number];
    expect([mid < near * 0.7, far < mid * 0.7]).toEqual([true, true]);
  });

  test("a tree that made way for a building does not grow back when the building falls, but the metal under a mine shows again", () => {
    const { s, look } = land(), all = look(), tree = all.find((o) => TREES.includes(o.kind))!, ore = all.find((o) => o.kind === "ore")!, [a, b] = [Nav.cell(tree.x, tree.z), Nav.cell(ore.x, ore.z)], left = all.filter((o) => Nav.cell(o.x, o.z) !== a), at = (l: Thing[]) => l.map((o) => [o.kind, o.x, o.z]);
    s.nav.setOccupied([a, b], 99); expect(at(look())).toEqual(at(left.filter((o) => Nav.cell(o.x, o.z) !== b)));
    s.nav.setOccupied([a, b], 0); const now = look();
    expect([now.some((o) => o.kind === "ore" && o.x === ore.x && o.z === ore.z), now.some((o) => Nav.cell(o.x, o.z) === a)]).toEqual([true, false]);
    expect(now.filter((o) => TREES.includes(o.kind)).length).toBe(left.filter((o) => TREES.includes(o.kind) && Nav.cell(o.x, o.z) !== b).length);
  });

  test("a tree that is driven down falls the way it was pushed, as fast as the match goes, and stays where its root is", () => {
    const { t, look } = land(), all = look(), tree = all.find((o) => TREES.includes(o.kind) && all.every((p) => p === o || Math.hypot(p.x - o.x, p.z - o.z) > 8))!, same = () => look().find((o) => o.kind === tree.kind && o.x === tree.x && o.z === tree.z)!;
    t.woods.fell(tree.x - 1, tree.z, 2, 1, 0);
    expect(same().up.y).toBeGreaterThan(0.999); // it has only just been hit
    look(ALL, 300, 0.4); const leans = same().up; expect([leans.x > 0.05, leans.y > 0.7]).toEqual([true, true]);
    look(ALL, 300, 0); expect(same().up.toArray()).toEqual(leans.toArray()); // the match stands still
    look(ALL, 300, 1); const lies = same(); expect([lies.up.x > 0.97, Math.abs(lies.up.z) < 0.1, Math.abs(lies.y - tree.y) < 1]).toEqual([true, true, true]);
    look(ALL, 300, 5); expect(same().up.toArray()).toEqual(lies.up.toArray());
    t.woods.fell(tree.x + 1, tree.z, 2, -1, 0); look(ALL, 300, 2); expect(same().up.toArray()).toEqual(lies.up.toArray()); // it cannot fall twice
    expect(look().length).toBe(all.length);
  });

  test("an explosion pushes the trees around it over, away from it, and no others", () => {
    const { t, look } = land(), all = look(), wood = all.filter((o) => TREES.includes(o.kind)), mid = wood.map((o) => ({ o, n: wood.filter((p) => Math.hypot(p.x - o.x, p.z - o.z) < 30).length })).sort((a, b) => b.n - a.n)[0]!.o, key = (o: Thing) => `${o.kind} ${o.x} ${o.z}`, was = new Map(all.map((o) => [key(o), o]));
    t.woods.fell(mid.x + 1, mid.z + 1, 30); look(ALL, 300, 2);
    let down = 0;
    for (const o of look()) {
      const ax = o.x - mid.x - 1, az = o.z - mid.z - 1, d = Math.hypot(ax, az), upright = was.get(key(o))!.up;
      if (!TREES.includes(o.kind) && o.kind !== "bush" || d > 30) expect(o.up.toArray()).toEqual(upright.toArray());
      else { down++; expect((o.up.x * ax + o.up.z * az) / d).toBeGreaterThan(0.9); }
    }
    expect(down).toBeGreaterThan(8);
  });
});

describe("the land", () => {
  test("is drawn once everywhere in the picture, with room for the shadows of mountains, finest where it is steep", () => {
    const { s, t } = land(), squares = t.group.children[0]!.children as THREE.Mesh<THREE.InstancedBufferGeometry>[], SIDE = 64;
    for (const [dist, half, finest] of [[90, 60, 0], [300, 200, 1], [700, 480, 2], [2200, 1400, 3]] as const) for (const [x, z] of [[1024, 1024], [200, 1800]] as const) {
      const view = { x0: x - half, x1: x + half, z0: z - half, z1: z + half }, seen = new Map<string, number>();
      t.update(0, s.nav, dist, view);
      squares.forEach((m, q) => { const at = m.geometry.getAttribute("aAt"); for (let i = 0; i < m.geometry.instanceCount; i++) { const k = `${at.getX(i)} ${at.getY(i)}`; expect(seen.has(k)).toBe(false); seen.set(k, q); } });
      for (let j = 0; j < WORLD / SIDE; j++) for (let i = 0; i < WORLD / SIDE; i++) if ((i + 1) * SIDE > view.x0 - 100 && i * SIDE < view.x1 && (j + 1) * SIDE > view.z0 - 100 && j * SIDE < view.z1) expect(seen.has(`${i * SIDE} ${j * SIDE}`)).toBe(true);
      const cost = squares.reduce((n, m) => n + (m.geometry.instanceCount * m.geometry.index!.count) / 3, 0); expect([dist, cost < 650_000]).toEqual([dist, true]);
      const steep = (k: string) => { const [a, b] = k.split(" ").map(Number) as [number, number]; let most = 0; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) most = Math.max(most, Math.abs(s.height(a + i * 8 + 8, b + j * 8) - s.height(a + i * 8, b + j * 8)) / 8); return most; }, flat: number[] = [];
      for (const [k, q] of seen) if (steep(k) > 0.8) expect([k, q]).toEqual([k, finest]); else if (steep(k) < 0.2) flat.push(q);
      if (finest < 3) expect(flat.some((q) => q > finest)).toBe(true);
    }
  });

  test("is worn once around each building, and stays so", () => {
    const { t } = land(), made: number[][] = [];
    (t as unknown as { soil: { wear(x: number, z: number, r: number): void } }).soil.wear = (...a) => { made.push(a); };
    for (let i = 0; i < 3; i++) { t.wear(5, 100, 200, 16); t.wear(6, 300, 200, 8); }
    expect(made.map(([x, z]) => [x, z])).toEqual([[100, 200], [300, 200]]);
    expect(made.every(([, , r], i) => r! > [16, 8][i]!)).toBe(true); // out past its walls
  });
});
