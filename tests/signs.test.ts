import { expect, test } from "bun:test";
import * as THREE from "three";
import { Lines, Rings } from "../src/render/signs.ts";

test("rings and lines show what was put this frame, no more than there is room for, and nothing when there is nothing", () => {
  const rings = new Rings(3), lines = new Lines(3), c = new THREE.Color("#62c466"), g = lines.mesh.geometry as THREE.InstancedBufferGeometry;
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
  expect([at.toArray(), size.x]).toEqual([[10, 3, 5], 5]); // a little above the ground
  const [a, b, col] = ["aA", "aB", "aC"].map((k) => g.getAttribute(k)) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  expect([[a.getX(1), a.getY(1), a.getZ(1)], [b.getX(1), b.getY(1), b.getZ(1)], [col.getX(1), col.getY(1), col.getZ(1)]]).toEqual([[1, 1, 2], [2, 3, 4], [1, 0, 0]]);
});
