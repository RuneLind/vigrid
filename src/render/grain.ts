import * as THREE from "three";
import { Rng } from "../sim/rng.ts";

const SIZE = 512;

/** Smooth noise from 0 to 1 that repeats every `px` by `py` cells, so that the picture has no seams. */
export function noise(rng: Rng, px: number, py: number): (u: number, v: number) => number {
  const g = Float32Array.from({ length: px * py }, () => rng.range(0, 1)), s = (t: number) => t * t * (3 - 2 * t);
  return (u, v) => {
    const x = u * px, y = v * py, i = Math.floor(x), j = Math.floor(y), fx = s(x - i), fy = s(y - j), a = i % px, b = (i + 1) % px, c = (j % py) * px, d = ((j + 1) % py) * px;
    return (g[c + a]! * (1 - fx) + g[c + b]! * fx) * (1 - fy) + (g[d + a]! * (1 - fx) + g[d + b]! * fx) * fy;
  };
}

/** How near the closest of some points is, one point somewhere in each of `n` by `n` cells: 1 at a point, 0 far from all. Repeats like `noise`. */
function dots(rng: Rng, n: number): (u: number, v: number) => number {
  const p = Float32Array.from({ length: n * n * 2 }, () => rng.range(0, 1));
  return (u, v) => {
    const x = u * n, y = v * n, i = Math.floor(x), j = Math.floor(y);
    let best = 1;
    for (let b = j - 1; b <= j + 1; b++) for (let a = i - 1; a <= i + 1; a++) { const k = (((b + n) % n) * n + ((a + n) % n)) * 2, dx = a + p[k]! - x, dy = b + p[k + 1]! - y; best = Math.min(best, dx * dx + dy * dy); }
    return 1 - Math.sqrt(best);
  };
}

/** Red is the height of the surface, green and blue its slope each way, alpha a stain of its own. */
function picture(at: (u: number, v: number) => [height: number, stain: number], steep: number, N = SIZE): THREE.DataTexture {
  const h = new Float32Array(N * N), out = new Uint8Array(N * N * 4), byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) { const [a, b] = at(i / N, j / N); h[k] = a; out[k * 4] = byte(a); out[k * 4 + 3] = byte(b); }
  for (let j = 0, k = 0; j < N; j++) for (let i = 0; i < N; i++, k++) {
    out[k * 4 + 1] = byte(0.5 + (h[j * N + ((i + 1) % N)]! - h[j * N + ((i + N - 1) % N)]!) * steep);
    out[k * 4 + 2] = byte(0.5 + (h[((j + 1) % N) * N + i]! - h[((j + N - 1) % N) * N + i]!) * steep);
  }
  return texture(out, N);
}
/** A picture from its dots, for surfaces: it blurs evenly with distance. */
export function texture(dots: Uint8Array<ArrayBuffer>, N: number, wrap: THREE.Wrapping = THREE.RepeatWrapping): THREE.DataTexture {
  const t = new THREE.DataTexture(dots, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = wrap;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

type Grain = Record<"soil" | "rock" | "puff" | "ripple", THREE.DataTexture>;
let made: Grain | undefined;

/** Close-up surface of soil, rock and water, and the billows of smoke. Made once. As pictures they blur evenly with distance, which noise in a shader does not. */
export function grain(): Grain {
  if (made) return made;
  const r = new Rng(4711), a = [8, 19, 41, 83, 167].map((n) => noise(r, n, n)), s = [5, 11, 29].map((n) => noise(r, n, n));
  const bed = noise(r, 3, 22), thin = noise(r, 5, 61), wave = noise(r, 4, 3), rough = [23, 71, 151].map((n) => noise(r, n, n)), split = noise(r, 17, 4), here = noise(r, 9, 7);
  const puffs = [5, 11, 23, 47].map((n) => dots(r, n)), waves = Array.from({ length: 26 }, (_, i) => { const k = 2 + i * 0.55, a = 0.7 + (r.range(0, 1) - 0.5) * 2.4; return { x: Math.round(Math.cos(a) * k), y: Math.round(Math.sin(a) * k), at: r.range(0, 6.28), up: 1 / (1.5 + k) }; });
  return (made = {
    soil: picture((u, v) => [a.reduce((t, f, i) => t + f(u, v) * [0.3, 0.26, 0.2, 0.14, 0.1][i]!, 0), s[0]!(u, v) * 0.45 + s[1]!(u, v) * 0.33 + s[2]!(u, v) * 0.22], 2.6),
    // beds of rock lying on each other, slightly bent, with cracks across
    rock: picture((u, v) => {
      const y = (v + (wave(u, v) - 0.5) * 0.06 + 1) % 1, crack = Math.max(0, 1 - Math.abs(split(u, v) - 0.5) * 16) * Math.max(0, Math.min(1, here(u, v) * 4 - 2.2)), step = bed(u, y);
      return [0.12 + step * 0.42 + thin(u, y) * 0.16 + rough.reduce((t, f, i) => t + f(u, v) * [0.12, 0.09, 0.07][i]!, 0) - crack * 0.14, Math.min(1, crack * 0.55 + Math.max(0, 0.42 - step))];
    }, 2.2),
    // round lumps with sharp folds between them, and smaller lumps on those
    puff: picture((u, v) => [Math.max(0, Math.min(1, puffs.reduce((t, f, i) => t + f(u, v) * [0.62, 0.36, 0.2, 0.12][i]!, 0) - 0.18)), puffs[1]!(u, v)], 1.9, 256),
    // many waves on top of each other, with crests that are sharper than the hollows
    ripple: picture((u, v) => { const h = waves.reduce((t, w) => t + (1 - Math.abs(Math.sin((u * w.x + v * w.y) * Math.PI + w.at))) * w.up, 0); return [h / 1.9, h / 1.9]; }, 3, 256),
  });
}
