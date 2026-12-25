import { CELL, HSTEP, SIZES, USUAL, type Size, type SizeName } from "./defs.ts";
import { Rng, makeNoise } from "./rng.ts";

export const SEA = 0;

export interface MetalSpot { id: string; x: number; z: number }

export interface GameMap {
  seed: number;
  size: Size;
  /** `size.grid` + 1 along each edge */
  heights: Float32Array;
  /** 1 = ground units cannot enter (water or cliff) */
  blocked: Uint8Array;
  water: Uint8Array;
  spots: MetalSpot[];
  starts: { x: number; z: number }[];
}

const smooth = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function heightAt(m: Pick<GameMap, "size" | "heights">, x: number, z: number): number {
  const { grid } = m.size, fx = Math.min(grid - 0.001, Math.max(0, x / HSTEP));
  const fz = Math.min(grid - 0.001, Math.max(0, z / HSTEP));
  const xi = fx | 0, zi = fz | 0, u = fx - xi, v = fz - zi, W = grid + 1;
  const h = m.heights, i = zi * W + xi;
  return mix(mix(h[i]!, h[i + 1]!, u), mix(h[i + W]!, h[i + W + 1]!, u), v);
}

/**
 * Point-symmetric map (rotate 180 degrees and it is the same), so neither side
 * has the better ground. Retries with a gentler terrain until both starts and
 * every metal spot are on one connected piece of land.
 */
export function generateMap(seed: number, size: SizeName = USUAL): GameMap {
  for (let attempt = 0; attempt < 12; attempt++) {
    const m = tryMap(seed, SIZES[size], attempt);
    if (m) return m;
  }
  throw new Error(`no playable map for seed ${seed}`);
}

function tryMap(seed: number, size: Size, attempt: number): GameMap | null {
  const { world, cols, grid } = size;
  const { fbm, noise } = makeNoise(seed * 7919 + attempt * 104729 + 1);
  const rng = new Rng(seed * 31337 + attempt * 271 + 5);
  const gentle = attempt / 12;
  const W = grid + 1;
  const mirrored = rng.next() < 0.5;
  const off = 300 + rng.range(-20, 40);
  const a = mirrored ? { x: world - off, z: off } : { x: off, z: off };
  const starts = [a, { x: world - a.x, z: world - a.z }];

  const raw = (x: number, z: number) => {
    const f = fbm(x / 430 + 3, z / 430 + 5, 4);
    return f;
  };
  const shape = (x: number, z: number) => {
    // average with the rotated sample for symmetry, then stretch the contrast back
    let f = (raw(x, z) + raw(world - x, world - z)) / 2;
    f = (f - 0.5) * 2.5 + 0.55;
    const edge = Math.min(x, z, world - x, world - z);
    f += (1 - smooth(0, 110, edge)) * 0.35; // mountains around the rim
    const level = f * 3; // 0 lake, 1 lowland, 2 plateau, 3 peak
    const k = Math.floor(level), t = level - k;
    const terraced = k + smooth(0.38, 0.62, t);
    const rampN = (noise(x / 150 + 40, z / 150 + 60) + noise((world - x) / 150 + 40, (world - z) / 150 + 60)) / 2;
    const ramp = Math.min(1, smooth(0.42, 0.6, rampN) + gentle);
    const lv = mix(terraced, level, ramp);
    const detail = (noise(x / 38, z / 38) + noise((world - x) / 38, (world - z) / 38) - 1) * 3;
    return (lv - 0.62) * 46 * (1 - gentle * 0.35) + detail;
  };

  const heights = new Float32Array(W * W);
  for (let j = 0; j < W; j++)
    for (let i = 0; i < W; i++) heights[j * W + i] = shape(i * HSTEP, j * HSTEP);

  const flatten = (cx: number, cz: number, inner: number, outer: number, minH: number) => {
    const target = Math.max(minH, heightAt({ size, heights }, cx, cz));
    const i0 = Math.max(0, Math.floor((cx - outer) / HSTEP)), i1 = Math.min(grid, Math.ceil((cx + outer) / HSTEP));
    const j0 = Math.max(0, Math.floor((cz - outer) / HSTEP)), j1 = Math.min(grid, Math.ceil((cz + outer) / HSTEP));
    for (let j = j0; j <= j1; j++)
      for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i * HSTEP - cx, j * HSTEP - cz);
        const k = 1 - smooth(inner, outer, d);
        if (k > 0) heights[j * W + i] = mix(heights[j * W + i]!, target, k);
      }
  };
  for (const s of starts) flatten(s.x, s.z, 170, 330, 14);

  // metal: three next to each start, the rest in mirrored pairs
  const pts: { x: number; z: number }[] = [];
  const snap = (v: number) => Math.round(v / CELL) * CELL;
  const addPair = (x: number, z: number) => {
    x = snap(x); z = snap(z);
    pts.push({ x, z }, { x: world - x, z: world - z });
  };
  const base = rng.range(0, Math.PI * 2);
  for (let k = 0; k < 3; k++) {
    const ang = base + (k * Math.PI * 2) / 3 + rng.range(-0.3, 0.3);
    addPair(starts[0]!.x + Math.cos(ang) * 112, starts[0]!.z + Math.sin(ang) * 112);
  }
  for (let tries = 0; tries < size.tries && pts.length < size.spots; tries++) {
    const x = rng.range(130, world - 130), z = rng.range(130, world - 130);
    if (heightAt({ size, heights }, x, z) < 6) continue;
    if (Math.hypot(x - world / 2, z - world / 2) < 90) continue;
    if (pts.some((p) => Math.hypot(p.x - x, p.z - z) < 175)) continue;
    addPair(x, z);
  }
  for (const p of pts.slice(6)) flatten(p.x, p.z, 26, 62, 6);

  const { blocked, water } = passability(size, heights);
  const reach = flood(cols, blocked, starts[0]!);
  const cellOf = (p: { x: number; z: number }) => Math.floor(p.z / CELL) * cols + Math.floor(p.x / CELL);
  if (!reach[cellOf(starts[1]!)]) return null;
  const ok = (p: { x: number; z: number }) => {
    const c = Math.floor(p.x / CELL), r = Math.floor(p.z / CELL);
    for (let dz = -2; dz <= 1; dz++) for (let dx = -2; dx <= 1; dx++) if (!reach[(r + dz) * cols + c + dx]) return false;
    return true;
  };
  const good: { x: number; z: number }[] = [];
  for (let i = 0; i < pts.length; i += 2) if (ok(pts[i]!) && ok(pts[i + 1]!)) good.push(pts[i]!, pts[i + 1]!);
  if (good.length < 18 || !pts.slice(0, 6).every((p) => good.includes(p))) return null;
  let open = 0;
  for (const v of reach) open += v;
  if (open < cols * cols * 0.42) return null;

  return { seed, size, heights, blocked, water, starts, spots: good.map((p, i) => ({ id: `m${i + 1}`, ...p })) };
}

function passability(size: Size, heights: Float32Array) {
  const { cols } = size;
  const blocked = new Uint8Array(cols * cols), water = new Uint8Array(cols * cols);
  const H = { size, heights };
  for (let r = 0; r < cols; r++)
    for (let c = 0; c < cols; c++) {
      const x = c * CELL, z = r * CELL;
      let lo = Infinity, hi = -Infinity;
      for (let dz = 0; dz <= 2; dz++)
        for (let dx = 0; dx <= 2; dx++) {
          const h = heightAt(H, x + dx * HSTEP, z + dz * HSTEP);
          lo = Math.min(lo, h); hi = Math.max(hi, h);
        }
      const i = r * cols + c;
      if (lo < SEA - 1.5) water[i] = 1;
      if (water[i] || hi - lo > 13.5 || r === 0 || c === 0 || r === cols - 1 || c === cols - 1) blocked[i] = 1;
    }
  return { blocked, water };
}

function flood(cols: number, blocked: Uint8Array, from: { x: number; z: number }): Uint8Array {
  const seen = new Uint8Array(cols * cols);
  const start = Math.floor(from.z / CELL) * cols + Math.floor(from.x / CELL);
  const q = [start];
  seen[start] = 1;
  while (q.length) {
    const i = q.pop()!;
    for (const d of [1, -1, cols, -cols]) {
      const n = i + d;
      if (n < 0 || n >= seen.length || seen[n] || blocked[n]) continue;
      seen[n] = 1;
      q.push(n);
    }
  }
  return seen;
}
