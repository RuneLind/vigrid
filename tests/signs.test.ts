import { expect, test } from "bun:test";
import * as THREE from "three";
import { StrategicCamera } from "../src/render/camera.ts";
import { Lines, Rings } from "../src/render/signs.ts";
import { DEFS } from "../src/sim/defs.ts";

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

test("a ring is not cut off by the square it is drawn on, however small it is on the screen", () => {
  const cam = new StrategicCamera(() => 0), rings = new Rings(1, cam), c = new THREE.Color(), m = new THREE.Matrix4(), size = new THREE.Vector3(), radii = [...new Set(Object.values(DEFS).map((d) => d.radius * 1.35 + 1))];
  rings.mesh.geometry.computeBoundingBox();
  let least = Infinity, where = "";
  for (const [w, h] of [[1440, 860], [900, 420], [390, 300]] as const) for (const dist of [75, 160, 330, 620, 860]) {
    cam.w = w; cam.h = h; cam.jump(1024, 1024, dist);
    for (const [sx, sy] of [[0.5, 0.5], [0.5, 0.02], [0.03, 0.05], [0.97, 0.95]] as const) for (const r of radii) {
      const { x, z } = cam.pick(sx * w, sy * h), at = (dx: number, dz: number) => cam.project(x + dx, 1, z + dz);
      rings.begin(); rings.put(x, 0, z, r, c); rings.end();
      rings.mesh.getMatrixAt(0, m); m.decompose(new THREE.Vector3(), new THREE.Quaternion(), size);
      const half = size.x * rings.mesh.geometry.boundingBox!.max.x; // of the square, on the ground
      // from the ring to the edge of the square in CSS pixels: up, down, left and right. The dark rim goes 4 out
      const room = Math.min(at(0, -r).y - at(0, -half).y, at(0, half).y - at(0, r).y, at(-r, 0).x - at(-half, 0).x, at(half, 0).x - at(r, 0).x);
      if (room < least) { least = room; where = `${room.toFixed(1)} pixels round radius ${r}, distance ${dist}, window ${w}x${h}, at ${sx},${sy}`; }
    }
  }
  expect([where, least > 3.9]).toEqual([where, true]);
});
