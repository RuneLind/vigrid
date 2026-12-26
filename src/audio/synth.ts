import { Rng } from "../sim/rng.ts";
import type { SoundId } from "./mix.ts";

/** Every sound is computed here, so the repo holds no recordings. No browser needed: a recipe is a function of time. */
export const RATE = 44100;
const TAU = Math.PI * 2;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** Glides from a to b, fast at first; k is how fast per second. */
export const glide = (a: number, b: number, t: number, k: number) => b + (a - b) * Math.exp(-t * k);
/** Rises in `a` seconds, then dies out; at `d` seconds after the peak a third is left. */
export const hit = (t: number, a: number, d: number) => (t < 0 ? 0 : t < a ? t / a : Math.exp(-(t - a) / d));

/** Sine, or a saw or square softened by leaving out what lies above the hearing range. */
export class Osc {
  private p = 0;
  constructor(private shape: "sine" | "saw" | "square" = "sine", start = 0) { this.p = start; }
  at(f: number): number {
    const dt = f / RATE;
    this.p += dt;
    if (this.p >= 1) this.p -= Math.floor(this.p);
    if (this.shape === "sine") return Math.sin(this.p * TAU);
    const step = (p: number) => { if (p < dt) { p /= dt; return p + p - p * p - 1; } if (p > 1 - dt) { p = (p - 1) / dt; return p * p + p + p + 1; } return 0; };
    if (this.shape === "saw") return 2 * this.p - 1 - step(this.p);
    return (this.p < 0.5 ? 1 : -1) + step(this.p) - step((this.p + 0.5) % 1);
  }
}

/** One filter with three outputs. The cutoff may move freely. */
export class Filter {
  private a = 0; private b = 0;
  low = 0; band = 0; high = 0;
  /** @param q 0.7 is neutral; higher rings at the cutoff */
  run(x: number, f: number, q = 0.7): this {
    const g = Math.tan((Math.PI * clamp(f, 10, RATE * 0.45)) / RATE), k = 1 / q, h = 1 / (1 + g * (g + k));
    const v3 = x - this.b, v1 = h * this.a + g * h * v3, v2 = this.b + g * h * this.a + g * g * h * v3;
    this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b;
    this.low = v2; this.band = v1 * k; this.high = x - k * v1 - v2;
    return this;
  }
}

type Tone = (t: number) => number;
interface Recipe {
  /** seconds */
  len: number;
  /** how many different takes, so a salvo is not one sound played many times */
  takes: number;
  /** seconds of silence-to-full at the very end */
  fade?: number;
  /** repeats without a seam */
  loop?: boolean;
  make(r: Rng): Tone;
}
const noise = (r: Rng) => r.next() * 2 - 1;

/** The thump, the crack and the rumble that every gun and explosion here is made of. */
function bang(r: Rng, o: { sub: [from: number, to: number, fall: number, last: number]; body: [from: number, to: number, fall: number, last: number]; crack: number; push: number; rumble?: number; rumbleLast?: number }): Tone {
  const s = new Osc(), body = new Filter(), crack = new Filter(), deep = new Filter(), v = r.range(0.92, 1.09);
  let slow = 0, wobble = 0;
  return (t) => {
    const n = noise(r);
    if (r.next() < 0.0009) wobble = r.next();
    slow += (wobble - slow) * 0.0011;
    const sub = s.at(glide(o.sub[0], o.sub[1], t, o.sub[2]) * v) * hit(t, 0.002, o.sub[3]);
    const mid = body.run(n, glide(o.body[0], o.body[1], t, o.body[2]) * v, 0.8).low * hit(t, 0.001, o.body[3]) * 2.4;
    const top = crack.run(n, 2600).high * hit(t, 0.0003, 0.012) * o.crack;
    const roll = o.rumble ? deep.run(n, glide(420, 90, t, 1.6)).low * hit(t, 0.05, o.rumbleLast ?? 0.5) * (0.35 + slow * 1.3) * o.rumble * 5 : 0;
    return Math.tanh((sub * 1.2 + mid + top) * o.push + roll);
  };
}
/** Small bright pieces falling: stones, sparks or metal. */
function debris(r: Rng, from: number, to: number, count: number, pitch: [number, number], ring: number): Tone {
  const bits = Array.from({ length: count }, () => {
    const at = from + (to - from) * r.next() ** 1.4, f = pitch[0] * (pitch[1] / pitch[0]) ** r.next();
    return { at, f, g: r.range(0.25, 1) * (1 - ((at - from) / (to - from)) * 0.6), o: new Osc(), o2: new Osc(), c: new Filter() };
  });
  return (t) => {
    let y = 0;
    for (const b of bits) {
      const s = t - b.at;
      if (s < 0 || s > ring * 7) continue;
      y += b.g * (hit(s, 0.0006, ring) * (b.o.at(b.f) * 0.5 + b.o2.at(b.f * 2.76) * 0.3) + b.c.run(noise(r), b.f * 1.6, 3).band * hit(s, 0.0004, ring * 0.5) * 0.8);
    }
    return y;
  };
}
/** A clear tone with a little metal in it, for messages to the player. */
function bell(f: number, at: number, last: number, bright = 1): Tone {
  const m = new Osc(), low = new Osc(), high = new Osc();
  let p = 0;
  return (t) => {
    const s = t - at;
    if (s < 0) return 0;
    p += f / RATE;
    return hit(s, 0.004, last) * (Math.sin(p * TAU + m.at(f * 3.005) * 0.7 * bright * hit(s, 0.001, last * 0.25)) * 0.8 + low.at(f / 2) * 0.22) + high.at(f * 2) * hit(s, 0.003, last * 0.35) * 0.12 * bright;
  };
}
const mix = (...v: Tone[]): Tone => (t) => { let y = 0; for (const f of v) y += f(t); return y; };
const scale = (v: Tone, k: number): Tone => (t) => v(t) * k;

/** Keyed to D, so sounds that fall together do not clash. */
const D4 = 293.66, A4 = 440, D5 = 587.33, E5 = 659.26, FS5 = 739.99, A5 = 880, D6 = 1174.66;

export const RECIPES: Record<SoundId | "work", Recipe> = {
  // a light laser: a hard spark that falls in pitch in a twentieth of a second
  zap: { len: 0.24, takes: 5, make: (r) => {
    const a = new Osc("saw"), b = new Osc("saw", 0.4), f = new Filter(), n = new Filter(), s = new Osc(), v = r.range(0.86, 1.16), w = r.range(1.006, 1.014);
    return (t) => {
      const p = glide(2300, 260, t, 34) * v;
      const beam = f.run(a.at(p) + b.at(p * w), glide(7500, 700, t, 26), 1.6).low * hit(t, 0.0012, 0.034);
      return Math.tanh(beam * 1.1 + n.run(noise(r), glide(6000, 1800, t, 30), 1.2).band * hit(t, 0.0004, 0.022) * 1.1 + s.at(glide(320, 90, t, 40)) * hit(t, 0.001, 0.035) * 0.7);
    };
  } },
  // the lance of a giant: a tearing beam over a deep thump
  lance: { len: 1.1, takes: 3, make: (r) => {
    const a = new Osc("saw"), b = new Osc("saw", 0.3), ring = new Osc(), f = new Filter(), n = new Filter(), v = r.range(0.94, 1.07), thump = bang(r, { sub: [130, 38, 16, 0.24], body: [2600, 180, 18, 0.07], crack: 1.1, push: 1.3 });
    return (t) => {
      const p = glide(420, 74, t, 9) * v, tear = f.run((a.at(p) + b.at(p * 1.013)) * (0.6 + 0.4 * ring.at(47 * v)), glide(5200, 420, t, 5), 1.3).low * hit(t, 0.002, 0.2);
      return Math.tanh(thump(t) * 0.8 + tear * 0.9 + n.run(noise(r), glide(5200, 2100, t, 4), 2).band * hit(t, 0.01, 0.17) * 0.55 * (0.6 + 0.4 * ring.at(61)));
    };
  } },
  cannon: { len: 0.7, takes: 5, make: (r) => bang(r, { sub: [175, 46, 30, 0.11], body: [4200, 210, 26, 0.055], crack: 1.5, push: 1.5, rumble: 0.22, rumbleLast: 0.17 }) },
  howitzer: { len: 1.4, takes: 4, make: (r) => mix(bang(r, { sub: [120, 32, 17, 0.24], body: [2600, 130, 15, 0.1], crack: 1.1, push: 1.6, rumble: 0.5, rumbleLast: 0.36 }), scale(debris(r, 0.16, 0.24, 2, [700, 1300], 0.02), 0.09)) },
  // hiss that opens as the rocket leaves, then thins out
  rocket: { len: 0.85, takes: 4, make: (r) => {
    const f = new Filter(), g = new Filter(), v = r.range(0.88, 1.14), pop = bang(r, { sub: [210, 80, 40, 0.04], body: [2500, 400, 30, 0.03], crack: 0.7, push: 1 });
    let rough = 0;
    return (t) => {
      const n = noise(r);
      rough += (r.next() - rough) * 0.02;
      return Math.tanh(pop(t) * 0.55 + f.run(n, (600 + 2300 * hit(t, 0.09, 0.3)) * v, 1.3).band * hit(t, 0.05, 0.19) * (0.7 + rough * 0.8) * 1.7 + g.run(n, 300 * v).low * hit(t, 0.03, 0.14) * 1.5);
    };
  } },
  // bombs let go: a latch, then the fall
  bombs: { len: 0.95, takes: 3, make: (r) => {
    const s = new Osc(), v = r.range(0.9, 1.1), f = new Filter(), latch = debris(r, 0, 0.07, 3, [500, 1100], 0.014);
    return (t) => latch(t) * 0.4 + s.at(glide(1500, 520, t, 1.5) * v) * hit(t, 0.12, 0.3) * 0.3 + f.run(noise(r), glide(1900, 700, t, 1.6), 1.5).band * hit(t, 0.1, 0.28) * 0.5;
  } },
  // the commander's great shot: it draws breath, then lets go
  overcharge: { len: 2.1, takes: 2, make: (r) => {
    const up = new Osc("saw"), f = new Filter(), a = new Osc("saw"), b = new Osc("saw", 0.5), g = new Filter(), sizzle = new Filter(), am = new Osc(), blast = bang(r, { sub: [140, 27, 9, 0.5], body: [6500, 140, 9, 0.16], crack: 1.8, push: 1.9, rumble: 0.7, rumbleLast: 0.6 });
    return (t) => {
      const s = t - 0.09, c = t < 0.09 ? f.run(up.at(180 + 1900 * (t / 0.09) ** 2), 3500, 2).low * (t / 0.09) * 0.4 : 0;
      if (s < 0) return c;
      const p = glide(300, 49, s, 6);
      return Math.tanh(blast(s) + g.run(a.at(p) + b.at(p * 1.01), glide(4500, 260, s, 3.4), 1.2).low * hit(s, 0.002, 0.36) * 0.7 + sizzle.run(noise(r), glide(6200, 1700, s, 2), 1.8).band * hit(s, 0.02, 0.38) * 0.35 * (0.55 + 0.45 * am.at(33)));
    };
  } },
  hit: { len: 0.42, takes: 6, make: (r) => mix(bang(r, { sub: [190, 72, 38, 0.05], body: [3000, 260, 24, 0.045], crack: 0.7, push: 1.1 }), scale(debris(r, 0.02, 0.2, 4, [1100, 3600], 0.007), 0.16)) },
  blast: { len: 1.5, takes: 5, make: (r) => mix(bang(r, { sub: [125, 34, 13, 0.2], body: [4600, 150, 10, 0.12], crack: 1.2, push: 1.7, rumble: 0.6, rumbleLast: 0.36 }), scale(debris(r, 0.06, 0.8, 11, [700, 3200], 0.012), 0.17)) },
  // a building comes down: two bangs close together, then metal and stone settling
  collapse: { len: 3, takes: 3, make: (r) => {
    const one = bang(r, { sub: [110, 28, 8, 0.36], body: [4200, 120, 7, 0.17], crack: 1.3, push: 1.7, rumble: 1, rumbleLast: 0.8 }), two = bang(r, { sub: [95, 30, 9, 0.24], body: [2400, 130, 8, 0.13], crack: 0.5, push: 1.2 });
    const late = r.range(0.13, 0.2), metal = debris(r, 0.12, 1.7, 14, [180, 900], 0.05), stone = debris(r, 0.2, 2.1, 30, [500, 2600], 0.011);
    return (t) => one(t) + (t > late ? two(t - late) * 0.6 : 0) + metal(t) * 0.13 + stone(t) * 0.15;
  } },
  // a commander's reactor: a flash, a long fall in pitch, and a second wave rolling over
  doom: { len: 6, takes: 1, fade: 1.2, make: (r) => {
    const one = bang(r, { sub: [90, 20, 2.6, 1.2], body: [9000, 90, 3.2, 0.42], crack: 2, push: 2.1, rumble: 1.4, rumbleLast: 1.9 }), two = bang(r, { sub: [70, 22, 3, 1], body: [1700, 80, 2.4, 0.6], crack: 0, push: 1.6, rumble: 1.2, rumbleLast: 1.6 });
    const a = new Osc("saw"), f = new Filter(), stone = debris(r, 0.6, 4, 46, [260, 2200], 0.018);
    return (t) => Math.tanh(one(t) + f.run(a.at(glide(520, 31, t, 2.4)), glide(3000, 120, t, 2)).low * hit(t, 0.01, 0.7) * 0.6) + (t > 0.42 ? two(t - 0.42) * 0.8 : 0) + stone(t) * 0.13;
  } },

  built: { len: 1.1, takes: 1, make: (r) => mix(scale(bang(r, { sub: [120, 62, 30, 0.07], body: [900, 200, 30, 0.04], crack: 0.2, push: 1 }), 0.5), scale(bell(D5, 0.05, 0.22), 0.6), scale(bell(A5, 0.17, 0.3), 0.6)) },
  ready: { len: 0.5, takes: 1, make: () => mix(scale(bell(A4, 0, 0.07, 0.6), 0.7), scale(bell(D5, 0.075, 0.13, 0.6), 0.75)) },
  select: { len: 0.09, takes: 3, make: (r) => { const s = new Osc(), n = new Filter(), v = r.range(0.97, 1.03); return (t) => s.at(D6 * v) * hit(t, 0.0015, 0.013) * 0.7 + n.run(noise(r), 3200, 1.5).band * hit(t, 0.0004, 0.004) * 0.6; } },
  order: { len: 0.22, takes: 2, make: (r) => { const v = r.range(0.985, 1.015); return mix(scale(bell(D5 * v, 0, 0.026, 0.5), 0.7), scale(bell(A5 * v, 0.055, 0.04, 0.5), 0.75)); } },
  refused: { len: 0.32, takes: 1, make: () => { const a = new Osc("square"), f = new Filter(); return (t) => f.run(a.at(t < 0.11 ? 185 : 147), 850).low * (hit(t, 0.004, 0.05) * (t < 0.11 ? 1 : 0) + hit(t - 0.11, 0.004, 0.06)) * 0.8; } },
  place: { len: 0.3, takes: 2, make: (r) => mix(bang(r, { sub: [165, 70, 32, 0.06], body: [1500, 240, 30, 0.03], crack: 0.35, push: 1 }), scale(debris(r, 0.008, 0.02, 1, [900, 1200], 0.018), 0.22)) },
  // the commander is hit: impossible to miss, over in a second and a half
  alarm: { len: 1.5, takes: 1, make: () => {
    const a = new Osc("saw"), b = new Osc("saw", 0.5), f = new Filter();
    return (t) => { const i = Math.floor(t / 0.21), s = t - i * 0.21, on = i < 6 ? Math.min(1, s / 0.006) * clamp((0.19 - s) / 0.02, 0, 1) : 0, p = i % 2 ? D5 : A5 * 0.89; return f.run((a.at(p) + b.at(p * 1.007)) * 0.5, 2400, 0.9).low * on; };
  } },
  warning: { len: 0.75, takes: 1, make: () => mix(scale(bell(FS5, 0, 0.09), 0.75), scale(bell(FS5, 0.16, 0.09), 0.6), scale(bell(D5, 0.32, 0.13), 0.7)) },
  won: { len: 3.6, takes: 1, fade: 0.8, make: () => horns([[D4, 0, 3.4], [A4, 0.18, 3.2], [D5, 0.36, 3], [FS5, 0.72, 2.6], [A5, 0.98, 2.4]]) },
  lost: { len: 4, takes: 1, fade: 0.9, make: () => horns([[A4, 0, 0.7], [D4 * 1.1892, 0.6, 0.8], [D4, 1.3, 2.4], [D4 / 2, 1.3, 2.5], [A4 / 2, 1.3, 2.4]]) },

  // welding and small motors, two seconds that repeat
  work: { len: 2, takes: 1, loop: true, make: (r) => {
    // whole numbers of turns in two seconds, and no sparks at the ends, so the end meets the beginning
    const a = new Osc("saw"), b = new Osc("saw", 0.5), c = new Osc(), low = new Filter(), spark = new Filter();
    return (t) => {
      const u = t % 2, gate = 0.5 + 0.5 * Math.sin(TAU * 1.5 * u), fizz = Math.max(0, Math.sin(TAU * 2.5 * u) * Math.sin(TAU * 7 * u)) ** 2;
      return low.run((a.at(73.5) + b.at(110)) * 0.5, 340 + 260 * gate).low * 0.5 + c.at(441) * 0.05 * gate + spark.run(noise(r), 4300, 1.4).band * fizz * 0.5;
    };
  } },
};

function horns(notes: [f: number, at: number, len: number][]): Tone {
  const v = notes.map(([f, at, len]) => ({ f, at, len, a: new Osc("saw"), b: new Osc("saw", 0.37), c: new Osc("saw", 0.71), low: new Filter() }));
  return (t) => {
    let y = 0;
    for (const n of v) {
      const s = t - n.at;
      if (s < 0 || s > n.len) continue;
      const e = Math.min(1, s / 0.05) * Math.min(1, (n.len - s) / Math.min(0.6, n.len * 0.5));
      y += n.low.run((n.a.at(n.f) + n.b.at(n.f * 1.0045) + n.c.at(n.f * 0.9958)) / 3, n.f * (1.6 + 3.2 * hit(s, 0.09, 0.8))).low * e;
    }
    return y * 0.45;
  };
}

/** One take of a sound, as samples from -1 to 1. The same take always gives the same samples. */
export function render(id: SoundId | "work", take = 0): Float32Array<ArrayBuffer> {
  const d = RECIPES[id], n = Math.round(d.len * RATE), out = new Float32Array(n), r = new Rng([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) + take * 7919), f = d.make(r);
  // a loop is heard from its second round, when its filters have settled
  const lead = d.loop ? n : 0;
  let x1 = 0, y1 = 0, peak = 1e-6;
  const raw = (i: number) => { const x = f(i / RATE), y = x - x1 + 0.9985 * y1; x1 = x; y1 = y; return y; }; // the subtraction removes any constant offset
  for (let i = 0; i < lead; i++) raw(i);
  for (let i = 0; i < n; i++) out[i] = raw(lead + i);
  if (!d.loop) { const e = Math.round((d.fade ?? Math.min(0.06, d.len * 0.25)) * RATE); for (let i = 0; i < e; i++) out[n - 1 - i]! *= (i / e) ** 1.5; }
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  for (let i = 0; i < n; i++) out[i]! *= 0.95 / peak;
  return out;
}
