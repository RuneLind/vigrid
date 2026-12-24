import { expect, test } from "bun:test";
import * as THREE from "three";
import { StrategicCamera } from "../src/render/camera.ts";
import { ICON_WRECK, Sprites } from "../src/render/icons.ts";
import { Lines, Rings } from "../src/render/signs.ts";
import { DEF_IDS, DEFS } from "../src/sim/defs.ts";

test("rings and lines show what was put this frame, no more than there is room for, and nothing when there is nothing", () => {
  const rings = new Rings(3, new StrategicCamera(() => 0)), lines = new Lines(3), c = new THREE.Color("#62c466"), g = lines.mesh.geometry as THREE.InstancedBufferGeometry;
  const frame = (n: number) => {
    rings.begin(); lines.begin();
    for (let i = 0; i < n; i++) { rings.put(10 * i, 2, 5, 4 + i, c); lines.put(i, 1, 2, i + 1, 3, 4, 0xff0000); }
    rings.end(); lines.end();
    return [rings.mesh.count, rings.mesh.visible, g.instanceCount, lines.mesh.visible];
  };
  expect([frame(2), frame(5), frame(0), frame(1)]).toEqual([[2, true, 2, true], [3, true, 3, true], [0, false, 0, false], [1, true, 1, true]]);
  frame(2);
  const m = new THREE.Matrix4(), at = new THREE.Vector3(), size = new THREE.Vector3();
  rings.mesh.getMatrixAt(1, m); m.decompose(at, new THREE.Quaternion(), size);
  expect([at.toArray(), size.y]).toEqual([[10, 3, 5], 5]); // a little above the ground, and the height carries the radius of the ring
  const [a, b, col] = ["aA", "aB", "aC"].map((k) => g.getAttribute(k)) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  expect([[a.getX(1), a.getY(1), a.getZ(1)], [b.getX(1), b.getY(1), b.getZ(1)], [col.getX(1), col.getY(1), col.getZ(1)]]).toEqual([[1, 1, 2], [2, 3, 4], [1, 0, 0]]);
});

test("the square that a ring is drawn on has room for its line and dark rim, and is no larger than that", () => {
  const land = 60, cam = new StrategicCamera(() => land), rings = new Rings(1, cam), c = new THREE.Color(), m = new THREE.Matrix4(), radii = [...new Set(Object.values(DEFS).map((d) => d.radius * 1.35 + 1))];
  rings.mesh.geometry.computeBoundingBox();
  const edge = rings.mesh.geometry.boundingBox!.max.x, wrong: string[] = [];
  // how many radii of the ring the shader takes it to be from the middle of the square to its edge
  const out = new Function("instanceMatrix", `return ${edge}${/vP = position\.xz([^;]*);/.exec((rings.mesh.material as THREE.ShaderMaterial).vertexShader)![1]}`) as (m: { x: number; y: number }[]) => number;
  for (const [w, h] of [[1440, 860], [900, 420], [390, 300]] as const) for (const dist of [75, 160, 330, 620, 860]) {
    cam.w = w; cam.h = h; cam.jump(1024, 1024, dist);
    for (const [sx, sy] of [[0.5, 0.5], [0.5, 0.02], [0.03, 0.05], [0.97, 0.95]] as const) for (const r of radii) {
      const { x, z } = cam.pick(sx * w, sy * h), at = (dx: number, dz: number) => cam.project(x + dx, land + 1, z + dz);
      rings.begin(); rings.put(x, land, z, r, c); rings.end(); rings.mesh.getMatrixAt(0, m);
      const half = m.elements[0]! * edge, ring = half / out([{ x: m.elements[0]!, y: 0 }, { x: 0, y: m.elements[5]! }]); // on the ground
      // from the ring to the edge of the square in CSS pixels: up, down, left and right. The rim goes 4 out
      const room = Math.min(at(0, -r).y - at(0, -half).y, at(0, half).y - at(0, r).y, at(-r, 0).x - at(-half, 0).x, at(half, 0).x - at(r, 0).x);
      if (Math.abs(ring - r) > 1e-3 || room < 3.9 || room > 4.5) wrong.push(`radius ${r} drawn as ${ring.toFixed(2)} with ${room.toFixed(2)} pixels, distance ${dist}, window ${w}x${h}, at ${sx},${sy}`);
    }
  }
  expect(wrong.slice(0, 5)).toEqual([]);
});

test("the sheet of symbols has a place for each of them, the wreck last, and level 2 looks like level 1 with something more", () => {
  const at: number[][] = [], drawn: number[] = [];
  let sheet = { width: 0, height: 0 }, deep = 0, strokes = 0;
  const c = new Proxy({} as Record<string, unknown>, { set: () => true, get: (_, k) => (...a: number[]) => {
    if (k === "save") { if (!deep++) { at.push([]); strokes = 0; } } else if (k === "restore") { if (!--deep) drawn.push(strokes); }
    else if (k === "translate" && deep === 1) at.at(-1)!.push(...a); else if (k === "fill" || k === "stroke") strokes++;
  } });
  Object.assign(globalThis, { document: { createElement: () => (sheet = { width: 0, height: 0, getContext: () => c } as never) } });
  try { new Sprites("icons", 1); } finally { delete (globalThis as Record<string, unknown>).document; }
  expect([at.length, ICON_WRECK]).toEqual([DEF_IDS.length + 3, DEF_IDS.length + 2]);
  expect(new Set(at.map((p) => p.slice(0, 2).join())).size).toBe(at.length);
  for (const [x, y] of at) expect([x! > 0, x! < sheet.width, y! > 0, y! < sheet.height]).toEqual([true, true, true, true]);
  expect(drawn[DEF_IDS.indexOf("land_factory_2")]!).toBeGreaterThan(drawn[DEF_IDS.indexOf("land_factory")]!);
});
