/** mulberry32: small seeded generator, so a seed always gives the same map and match. */
export class Rng {
  constructor(private s: number) {
    this.s = s >>> 0;
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) >>> 0;
    let t = this.s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next();
  }
  int(n: number): number {
    return Math.floor(this.next() * n);
  }
}

/** Lattice value noise in 0..1. */
export function makeNoise(seed: number) {
  const rng = new Rng(seed);
  const P = new Float32Array(65536);
  for (let i = 0; i < P.length; i++) P[i] = rng.next();
  const at = (x: number, y: number) => P[((x & 255) | ((y & 255) << 8)) & 65535]!;
  const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const u = fade(x - xi), v = fade(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x: number, y: number, oct: number) => {
    let s = 0, amp = 0.5, tot = 0;
    for (let o = 0; o < oct; o++) {
      s += amp * noise(x, y);
      tot += amp;
      amp *= 0.5;
      x = x * 2 + 17.3;
      y = y * 2 + 9.1;
    }
    return s / tot;
  };
  return { noise, fbm };
}
