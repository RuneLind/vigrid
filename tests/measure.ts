import type { V3 } from "../src/render/kit.ts";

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
