import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { StrategicCamera } from "../src/render/camera.ts";
import type { Kind } from "../src/render/plants.ts";
import { Terrain, shared } from "../src/render/terrain.ts";
import { SIZES, type SizeName } from "../src/sim/defs.ts";
import { heightAt } from "../src/sim/map.ts";
import { Nav } from "../src/sim/nav.ts";
import { Sim } from "../src/sim/sim.ts";
import { things, type Thing } from "./measure.ts";

/** The seeds in most of these tests were chosen on the normal map: where a wood or a slope is, is another matter on a large one. */
const WORLD = SIZES.normal.world;
const ALL = { x0: 0, x1: WORLD, z0: 0, z1: WORLD };
type View = typeof ALL;

/** The land of a match, and what is drawn on it. */
function land(seed = 7, size?: SizeName) {
  const s = new Sim(seed, [{ name: "a" }, { name: "b" }], size), t = new Terrain(s.map);
  /** @param passed seconds of the match since the last time */
  const look = (view: View = ALL, dist = 300, passed = 0): Thing[] => {
    t.update(0, s.nav, dist, view, passed);
    return things(t);
  };
  return { s, t, look };
}
const near = (o: { x: number; z: number }, v: View, sun: number, lee = sun) => o.x > v.x0 - sun && o.x < v.x1 + lee && o.z > v.z0 - sun && o.z < v.z1 + lee;
const TREES: Kind[] = ["spruce", "tall", "young", "pine", "birch", "dead"];

test("the fog leaves out what any of the sides on show sees, has seen or has on its radar", () => {
  const { s, t } = land(), [a, b] = s.players as [typeof s.players[0], typeof s.players[0]], goal = (t as unknown as { fogGoal: Uint8Array }).fogGoal;
  for (const p of [a, b]) for (const k of ["visible", "explored", "radar"] as const) p[k].fill(0);
  a.visible[5] = a.explored[5] = a.explored[6] = 1; b.visible[7] = b.explored[7] = b.radar[8] = 1;
  const fog = (...sides: (typeof a)[]) => { t.setFog(sides); return [shared.uFogOn.value, ...[5, 6, 7, 8, 9].map((i) => [...goal.subarray(i * 4, i * 4 + 3)].map((v) => (v ? 1 : 0)).join(""))]; };
  expect(fog(a, b)).toEqual([1, "110", "010", "110", "001", "000"]);
  expect(fog(a)).toEqual([1, "110", "010", "000", "000", "000"]); // nothing of the other side is left
  expect(fog()[0]).toBe(0);
});

test("steep land throws a shadow. What is too flat for that is not drawn for it from the usual angle, nor what is far away from a low one", () => {
  for (const seed of [7, 12]) {
    const { s, t } = land(seed), cam = new StrategicCamera((x, z) => s.height(x, z), s.map.size), { at, steep, across } = t["relief"] as unknown as { at: { mesh: THREE.Mesh<THREE.InstancedBufferGeometry>; list: THREE.InstancedBufferAttribute }[]; steep: Float32Array; across: number };
    cam.w = 1440; cam.h = 860;
    /** the squares that are drawn: how steep each is, how far away, and whether it can throw a shadow */
    const squares = () => { const view = cam.bounds(60); t.update(0, s.nav, cam.dist, view); return at.flatMap(({ mesh, list }) => Array.from({ length: mesh.visible ? mesh.geometry.instanceCount : 0 }, (_, i) => { const x = list.getX(i), z = list.getY(i); return { steep: steep[(z / 64) * across + x / 64]!, far: view.free?.far(x + 32, s.height(x + 32, z + 32), z + 32) ?? 0, casts: mesh.castShadow }; })); };
    for (const dist of [100, 300, 700]) {
      cam.jump(1024, 1024, dist); const all = squares(), cliffs = all.filter((q) => q.steep > 0.74), flat = all.filter((q) => q.steep <= 0.74);
      expect([seed, dist, cliffs.filter((q) => !q.casts).length, flat.filter((q) => q.casts).length]).toEqual([seed, dist, 0, 0]);
    }
    cam.jump(1024, 1400, 300); cam.orbit(0, -1000); for (let i = 0; i < 200; i++) cam.update(1 / 60);
    const all = squares(), near = all.filter((q) => q.steep > 0.74 && q.far < 900), far = all.filter((q) => q.far > 1300);
    expect([near.length > 10, near.filter((q) => !q.casts).length, far.length > 10, far.filter((q) => q.casts).length]).toEqual([true, 0, true, 0]);
  }
});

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

  test("goes to the graphics card again only when something has changed", () => {
    const { s, t, look } = land(), sent = () => (t.woods.group.children as THREE.InstancedMesh[]).reduce((n, m) => n + m.instanceMatrix.version, 0), tree = look().find((o) => TREES.includes(o.kind))!;
    const after = (f: () => void) => { const n = sent(); f(); return sent() > n; }, still = () => { for (let i = 0; i < 5; i++) look(ALL, 300, 0.1); };
    expect([after(still), after(() => look({ ...ALL, x0: 500 }))]).toEqual([false, true]);
    look(); expect([after(still), after(() => { s.nav.setOccupied([s.nav.cell(tree.x, tree.z)], 99); look(); }), after(still)]).toEqual([false, true, false]);
    const other = look().find((o) => TREES.includes(o.kind))!; expect([after(() => { t.woods.fell(other.x, other.z, 1, 1, 0); look(ALL, 300, 0.1); }), after(() => look(ALL, 300, 5)), after(still)]).toEqual([true, true, false]);
  });

  test("is simpler the farther away the camera is", () => {
    const { t, look } = land(), cost = (dist: number) => { look(ALL, dist); return t.woods.group.children.reduce((n, m) => n + (m as THREE.InstancedMesh).count * (m as THREE.InstancedMesh).geometry.drawRange.count, 0); }, [near, mid, far] = [150, 400, 900].map(cost) as [number, number, number];
    expect([mid < near * 0.7, far < mid * 0.7]).toEqual([true, true]);
  });

  test("a tree that made way for a building does not grow back when the building falls, but the metal under a mine shows again", () => {
    const { s, t, look } = land(), all = look(), tree = all.find((o) => TREES.includes(o.kind))!, ore = all.find((o) => o.kind === "ore")!, [a, b] = [s.nav.cell(tree.x, tree.z), s.nav.cell(ore.x, ore.z)], left = all.filter((o) => s.nav.cell(o.x, o.z) !== a), at = (l: Thing[]) => l.map((o) => [o.kind, o.x, o.z]);
    s.nav.setOccupied([a, b], 99); expect(at(look())).toEqual(at(left.filter((o) => s.nav.cell(o.x, o.z) !== b)));
    s.nav.setOccupied([a, b], 0); const now = look();
    expect([now.some((o) => o.kind === "ore" && o.x === ore.x && o.z === ore.z), now.some((o) => s.nav.cell(o.x, o.z) === a)]).toEqual([true, false]);
    expect(now.filter((o) => TREES.includes(o.kind)).length).toBe(left.filter((o) => TREES.includes(o.kind) && s.nav.cell(o.x, o.z) !== b).length);
    const other = new Nav(s.map.blocked), c = s.nav.cell(ore.x, ore.z); other.occupied[c] = 5; other.version = s.nav.version; // somebody else looks, who knows of a mine there
    t.update(0, other, 300, ALL); expect(things(t).some((o) => o.kind === "ore" && o.x === ore.x && o.z === ore.z)).toBe(false);
  });

  test("a tree that is driven down falls the way it was pushed, as fast as the match goes, and stays where its root is", () => {
    const { s, t, look } = land(), all = look(), level = (o: Thing) => Array.from({ length: 36 }, (_, i) => heightAt(s.map, o.x + Math.sin(i) * (i % 3 + 1) * 8, o.z + Math.cos(i) * (i % 3 + 1) * 8) - o.y).every((d) => Math.abs(d) < 1.2);
    const tree = all.find((o) => TREES.includes(o.kind) && level(o) && all.every((p) => p === o || Math.hypot(p.x - o.x, p.z - o.z) > 8))!, same = () => look().find((o) => o.kind === tree.kind && o.x === tree.x && o.z === tree.z)!;
    t.woods.fell(tree.x - 1, tree.z, 2, 1, 0);
    expect(same().up.y).toBeGreaterThan(0.999); // it has only just been hit
    look(ALL, 300, 0.4); const leans = same().up; expect([leans.x > 0.05, leans.y > 0.7]).toEqual([true, true]);
    look(ALL, 300, 0); expect(same().up.toArray()).toEqual(leans.toArray()); // the match stands still
    look(ALL, 300, 1); const lies = same(); expect([lies.up.x > 0.97, Math.abs(lies.up.z) < 0.1, Math.abs(lies.y - tree.y) < 1]).toEqual([true, true, true]);
    look(ALL, 300, 5); expect(same().up.toArray()).toEqual(lies.up.toArray());
    t.woods.fell(tree.x + 1, tree.z, 2, -1, 0); look(ALL, 300, 2); expect(same().up.toArray()).toEqual(lies.up.toArray()); // it cannot fall twice
    expect(look().length).toBe(all.length);
  });

  test("a felled tree comes to lie on the ground, on a slope and at the edge of a cliff too, and mostly the way it was pushed", () => {
    for (const seed of [7, 3]) {
      const { s, t, look } = land(seed), wood = look().filter((o) => TREES.includes(o.kind)), pushed = new Map(wood.map((o, i) => [`${o.x} ${o.z}`, i * 2.4]));
      for (const o of wood) { const a = pushed.get(`${o.x} ${o.z}`)!; t.woods.fell(o.x - Math.sin(a), o.z - Math.cos(a), 1.01, Math.sin(a), Math.cos(a)); }
      const lie = look(ALL, 300, 2).filter((o) => TREES.includes(o.kind)), over = (o: Thing, part: number) => { const d = o.tall * part, x = o.x + o.up.x * d, z = o.z + o.up.z * d; return o.y + o.up.y * d - heightAt(s.map, x, z); };
      const least = (parts: number[]) => Math.min(...lie.flatMap((o) => parts.map((part) => over(o, part)))), hangs = lie.map((o) => over(o, 0.8)), turned = lie.map((o) => { const a = pushed.get(`${o.x} ${o.z}`)!; return (o.up.x * Math.sin(a) + o.up.z * Math.cos(a)) / Math.hypot(o.up.x, o.up.z); });
      const share = (l: number[], f: (v: number) => boolean) => l.filter(f).length / l.length;
      const out = lie.filter((o) => [o.x + o.up.x * o.tall * 0.8, o.z + o.up.z * o.tall * 0.8].some((v) => v < 0 || v > WORLD)).length; // over the edge of the map
      expect([seed, out, lie.length === wood.length, share(hangs, (v) => v > 4) < 0.005, Math.max(...hangs) < 7, share(turned, (v) => v > 0.99) > 0.9]).toEqual([seed, 0, true, true, true, true]);
      expect([least([0.45, 0.5, 0.6, 0.7, 0.8, 0.9, 1]) > 0.5, least([0.2, 0.3, 0.4]) > -1.5]).toEqual([true, true]); // its branches keep it off the ground. A bump close to the root may reach into it
    }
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
  test.each(["normal", "large"] as const)("is drawn once everywhere in the picture, with room for the shadows of mountains, finest where it is steep, on a %s map", (size) => {
    const { s, t } = land(7, size), { world } = s.map.size, squares = t.group.children[0]!.children as THREE.Mesh<THREE.InstancedBufferGeometry>[], SIDE = 64;
    for (const [dist, half, finest] of [[90, 60, 0], [300, 200, 1], [700, 480, 2], [2200, 1400, 3]] as const) {
      let level = 0;
      for (const [x, z] of [[world / 2, world / 2], [200, world - 248]] as const) {
      const view = { x0: x - half, x1: x + half, z0: z - half, z1: z + half }, seen = new Map<string, number>();
      t.update(0, s.nav, dist, view);
      squares.forEach((m, q) => { const at = m.geometry.getAttribute("aAt"); for (let i = 0; i < m.geometry.instanceCount; i++) { const k = `${at.getX(i)} ${at.getY(i)}`; expect(seen.has(k)).toBe(false); seen.set(k, q); } });
      for (let j = 0; j < world / SIDE; j++) for (let i = 0; i < world / SIDE; i++) if ((i + 1) * SIDE > view.x0 - 100 && i * SIDE < view.x1 && (j + 1) * SIDE > view.z0 - 100 && j * SIDE < view.z1) expect(seen.has(`${i * SIDE} ${j * SIDE}`)).toBe(true);
      const cost = squares.reduce((n, m) => n + (m.geometry.instanceCount * m.geometry.index!.count) / 3, 0); expect([dist, cost < 650_000]).toEqual([dist, true]);
      const steep = (k: string) => { const [a, b] = k.split(" ").map(Number) as [number, number]; let most = 0; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) most = Math.max(most, Math.abs(s.height(a + i * 8 + 8, b + j * 8) - s.height(a + i * 8, b + j * 8)) / 8); return most; }, flat: number[] = [];
      for (const [k, q] of seen) if (steep(k) > 0.8) expect([k, q]).toEqual([k, finest]); else if (steep(k) < 0.2) flat.push(q);
        level += flat.length;
        if (finest < 3 && flat.length) expect(flat.some((q) => q > finest)).toBe(true);
      }
      expect(level).toBeGreaterThan(0);
    }
  });

  test("is worn once around each building, and stays so", () => {
    const { t } = land(), made: number[][] = [];
    (t as unknown as { soil: { wear(x: number, z: number, r: number): void } }).soil.wear = (...a) => { made.push(a); };
    for (let i = 0; i < 3; i++) { t.wear(5, 100, 200, 16); t.wear(6, 300, 200, 8); }
    expect(made.map(([x, z]) => [x, z])).toEqual([[100, 200], [300, 200]]);
    expect(made.every(([, , r], i) => r! > [16, 8][i]!)).toBe(true); // out past its walls
  });

  test("is as it was before the match for another who looks at it, and what that one sees leaves its marks anew", () => {
    const { s, t, look } = land(), was = look(), spruce = was.filter((o) => o.kind === "spruce"), [a, b] = [spruce[0]!, spruce.at(-1)!], made: number[] = [];
    const soil = (t as unknown as { soil: { wear(x: number, z: number, r: number): void } }).soil, wear = soil.wear.bind(soil); soil.wear = (...v) => { made.push(v[0]); wear(...v); };
    s.nav.setOccupied([s.nav.cell(a.x, a.z)], 9); t.wear(9, a.x, a.z, 16); t.woods.fell(b.x, b.z, 6);
    look(ALL, 300, 1); const then = look(ALL, 300, 1);
    expect([then.length < was.length, then.some((o) => o.x === b.x && o.z === b.z && o.up.y < 0.6)]).toEqual([true, true]);
    s.nav.setOccupied([s.nav.cell(a.x, a.z)], 0); t.forget();
    expect(look(ALL, 300, 5)).toEqual(was);
    t.woods.fell(b.x, b.z, 6); t.wear(9, a.x, a.z, 16); look(ALL, 300, 1);
    expect([look(ALL, 300, 1).some((o) => o.x === b.x && o.z === b.z && o.up.y < 0.6), made]).toEqual([true, [a.x, a.x]]);
  });
});
