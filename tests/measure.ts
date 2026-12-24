import * as THREE from "three";
import type { V3 } from "../src/render/kit.ts";
import { KINDS, growth, type Kind } from "../src/render/plants.ts";
import type { Terrain } from "../src/render/terrain.ts";

/** Something that grows or lies on the land. x, y, z: its root. up: where its top points. tall: how far that is from the root */
export interface Thing { kind: Kind; x: number; y: number; z: number; up: THREE.Vector3; tall: number }
/** What is drawn of all that now. */
export function things(t: Terrain): Thing[] {
  if (!t.woods.group.visible) return [];
  return (t.woods.group.children as THREE.InstancedMesh[]).flatMap((m) => {
    const kind = KINDS.find((k) => growth(k) === m.geometry)!, e = m.instanceMatrix.array, p = m.geometry.getAttribute("position");
    let top = 0; for (let i = 0; i < p.count; i++) top = Math.max(top, p.getY(i));
    return Array.from({ length: m.visible ? m.count : 0 }, (_, i) => { const up = new THREE.Vector3(e[i * 16 + 4], e[i * 16 + 5], e[i * 16 + 6]), tall = top * up.length(); return { kind, x: e[i * 16 + 12]!, y: e[i * 16 + 13]!, z: e[i * 16 + 14]!, up: up.normalize(), tall }; });
  });
}

/** How many triangles have corners that differ in the third number of this. The shaders take it to be the same all over a triangle. */
export function mixed(g: THREE.BufferGeometry, name: string): number {
  const a = g.getAttribute(name), i = g.index!.array; let n = 0;
  for (let t = 0; t < i.length; t += 3) if (new Set([a.getZ(i[t]!), a.getZ(i[t + 1]!), a.getZ(i[t + 2]!)]).size > 1) n++;
  return n;
}

/** What a kit or a plant is made of: how much room it takes up, how large its surface is, how much of that is missing, and how many triangles face another way than the light on them says. */
export function measure(k: { pos: number[]; nor: number[]; idx: number[] }): { room: number; area: number; gap: number; wrong: number } {
  const { pos: p, nor: n, idx } = k, sum = [0, 0, 0];
  let room = 0, area = 0, wrong = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t]! * 3, idx[t + 1]! * 3, idx[t + 2]! * 3], u = [0, 1, 2].map((i) => p[b + i]! - p[a + i]!) as V3, v = [0, 1, 2].map((i) => p[c + i]! - p[a + i]!) as V3;
    const out: V3 = [(u[1] * v[2] - u[2] * v[1]) / 2, (u[2] * v[0] - u[0] * v[2]) / 2, (u[0] * v[1] - u[1] * v[0]) / 2], size = Math.hypot(...out);
    area += size; out.forEach((v, i) => { sum[i]! += v; room += (p[a + i]! * v) / 3; });
    if (size > 0.01 && out.reduce((s, v, i) => s + v * (n[a + i]! + n[b + i]! + n[c + i]!), 0) <= 0) wrong++;
  }
  return { room, area, gap: Math.hypot(...sum) / area, wrong };
}
