import { RATE } from "../src/audio/synth.ts";
import { Rng } from "../src/sim/rng.ts";

export { RATE };
export const dB = (v: number) => 10 ** (v / 20);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Sound for both ears, as long as the film. */
export class Tape {
  readonly l: Float32Array; readonly r: Float32Array;
  constructor(readonly n: number) { this.l = new Float32Array(n); this.r = new Float32Array(n); }
  static of(seconds: number): Tape { return new Tape(Math.ceil(seconds * RATE)); }
  /** @param at seconds */
  add(o: Tape, gain = 1, at = 0): this {
    const from = Math.round(at * RATE);
    for (let i = Math.max(0, -from); i < o.n && from + i < this.n; i++) { this.l[from + i]! += o.l[i]! * gain; this.r[from + i]! += o.r[i]! * gain; }
    return this;
  }
  gain(f: (t: number) => number): this { let g = f(0); for (let i = 0; i < this.n; i++) { if (i % 32 === 0) g = f(i / RATE); this.l[i]! *= g; this.r[i]! *= g; } return this; }
  /** how loud it is on average between two times, in dB below the loudest there can be */
  loud(from = 0, to = this.n / RATE): number { const a = Math.max(0, Math.round(from * RATE)), b = Math.min(this.n, Math.round(to * RATE)); let sum = 0; for (let i = a; i < b; i++) sum += this.l[i]! ** 2 + this.r[i]! ** 2; return 10 * Math.log10(sum / Math.max(1, b - a) / 2 + 1e-12); }
  /** as a file that ffmpeg reads */
  wav(): Uint8Array {
    const b = new ArrayBuffer(44 + this.n * 8), v = new DataView(b), text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
    text(0, "RIFF"); v.setUint32(4, 36 + this.n * 8, true); text(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 2, true); v.setUint32(24, RATE, true); v.setUint32(28, RATE * 8, true); v.setUint16(32, 8, true); v.setUint16(34, 32, true); text(36, "data"); v.setUint32(40, this.n * 8, true);
    const f = new Float32Array(this.n * 2); for (let i = 0; i < this.n; i++) { f[i * 2] = this.l[i]!; f[i * 2 + 1] = this.r[i]!; }
    new Uint8Array(b, 44).set(new Uint8Array(f.buffer)); return new Uint8Array(b);
  }
  static read(b: Uint8Array): Tape { const f = new Float32Array(b.slice(44).buffer), t = new Tape(f.length / 2); for (let i = 0; i < t.n; i++) { t.l[i] = f[i * 2]!; t.r[i] = f[i * 2 + 1]!; } return t; }
}

export interface Put { /** seconds */ at: number; gain: number; /** -1 left, 1 right */ pan?: number; /** speed, so pitch */ rate?: number; /** what lies above this many Hz is lost on the way */ dull?: number; /** how much of it goes to the echo */ send?: number }
/** Plays a sound once. */
export function put(dry: Tape, y: Float32Array, { at, gain, pan = 0, rate = 1, dull = 20000, send = 0 }: Put, wet?: Tape): void {
  const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4, gl = Math.cos(a) * gain * 1.2, gr = Math.sin(a) * gain * 1.2, k = 1 - Math.exp((-2 * Math.PI * dull) / RATE), from = Math.round(at * RATE), n = Math.min(Math.floor((y.length - 1) / rate), dry.n - from);
  let s1 = 0, s2 = 0;
  for (let i = Math.max(0, -from); i < n; i++) {
    const p = i * rate, j = p | 0, f = p - j; s1 += (y[j]! + (y[j + 1]! - y[j]!) * f - s1) * k; s2 += (s1 - s2) * k;
    dry.l[from + i]! += s2 * gl; dry.r[from + i]! += s2 * gr;
    if (send && wet) { wet.l[from + i]! += s2 * gl * send; wet.r[from + i]! += s2 * gr * send; }
  }
}

/** Fourier transform in place. n is a power of two. */
function fft(re: Float64Array, im: Float64Array, back: boolean): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { const a = re[i]!, b = im[i]!; re[i] = re[j]!; im[i] = im[j]!; re[j] = a; im[j] = b; } }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1, a = ((back ? 2 : -2) * Math.PI) / len, cs = new Float64Array(h), sn = new Float64Array(h);
    for (let k = 0; k < h; k++) { cs[k] = Math.cos(a * k); sn[k] = Math.sin(a * k); }
    for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) {
      const p = i + k, q = p + h, x = re[q]! * cs[k]! - im[q]! * sn[k]!, y = re[q]! * sn[k]! + im[q]! * cs[k]!;
      re[q] = re[p]! - x; im[q] = im[p]! - y; re[p]! += x; im[p]! += y;
    }
  }
  if (back) for (let i = 0; i < n; i++) { re[i]! /= n; im[i]! /= n; }
}

export interface Room { /** seconds until a thousandth is left */ long: number; /** seconds before the first of it comes back */ wait: number; /** how fast it gets dull: 0 not at all */ dull: number; /** the highest of it, in Hz */ top: number }
/** The echo of a place: noise that dies out, and gets duller as it does. As loud as what goes in. */
export function echo(t: Tape, o: Room, seed = 5): Tape {
  const long = Math.round(o.long * RATE), r = new Rng(seed), out = new Tape(t.n), size = 2 ** Math.ceil(Math.log2(long * 2)), step = size - long;
  for (const [from, to] of [[t.l, out.l], [t.r, out.r]] as const) {
    const re = new Float64Array(size), im = new Float64Array(size); let low = 0, sum = 0;
    for (let i = Math.round(o.wait * RATE); i < long; i++) { const s = i / RATE, k = 1 - Math.exp((-2 * Math.PI * o.top * Math.exp(-s * o.dull)) / RATE); low += (r.next() * 2 - 1 - low) * k; const v = (low * Math.exp((-6.9 * s) / o.long)) / Math.sqrt(k); re[i] = v; sum += v * v; }
    for (let i = 0; i < long; i++) re[i]! /= Math.sqrt(sum);
    fft(re, im, false);
    const a = new Float64Array(size), b = new Float64Array(size);
    for (let at = 0; at < t.n; at += step) {
      a.fill(0); b.fill(0); for (let i = 0; i < step && at + i < t.n; i++) a[i] = from[at + i]!;
      fft(a, b, false); for (let i = 0; i < size; i++) { const x = a[i]! * re[i]! - b[i]! * im[i]!; b[i] = a[i]! * im[i]! + b[i]! * re[i]!; a[i] = x; }
      fft(a, b, true); for (let i = 0; i < size && at + i < t.n; i++) to[at + i]! += a[i]!;
    }
  }
  return out;
}

/** Lifts what lies above a frequency by so many dB. */
export function bright(t: Tape, from: number, by: number): Tape {
  const k = 1 - Math.exp((-2 * Math.PI * from) / RATE), g = dB(by) - 1;
  for (const y of [t.l, t.r]) { let s = 0; for (let i = 0; i < t.n; i++) { const x = y[i]!; s += (x - s) * k; y[i] = x + (x - s) * g; } }
  return t;
}

/** Follows how loud a sound is, sixteen samples at a time, in dB. */
function level(t: Tape): Float32Array { const out = new Float32Array(Math.ceil(t.n / 16)); for (let b = 0; b < out.length; b++) { let p = 1e-6; for (let i = b * 16; i < Math.min(t.n, b * 16 + 16); i++) p = Math.max(p, Math.abs(t.l[i]!), Math.abs(t.r[i]!)); out[b] = 20 * Math.log10(p); } return out; }
/** Makes what is louder than `over` dB softer: of `ratio` dB more, one is left. key: listens to this one instead */
export function squeeze(t: Tape, o: { over: number; ratio: number; attack: number; release: number; key?: Tape; most?: number }): Tape {
  const lv = level(o.key ?? t), a = 1 - Math.exp(-16 / RATE / o.attack), r = 1 - Math.exp(-16 / RATE / o.release); let g = 0, was = 1;
  for (let b = 0; b < lv.length && b * 16 < t.n; b++) {
    const want = Math.min(o.most ?? 60, Math.max(0, lv[b]! - o.over) * (1 - 1 / o.ratio)); g += (want - g) * (want > g ? a : r);
    const now = dB(-g); for (let i = 0; i < 16 && b * 16 + i < t.n; i++) { const k = was + ((now - was) * i) / 16; t.l[b * 16 + i]! *= k; t.r[b * 16 + i]! *= k; } was = now;
  }
  return t;
}
/** Nothing gets louder than `top`. It sees a peak coming, so it bends nothing. */
export function limit(t: Tape, top: number, release = 0.12): Tape {
  const lv = level(t), n = lv.length, W = 8, need = new Float32Array(n), r = 1 - Math.exp(-16 / RATE / release), max = 20 * Math.log10(top); let g = 0;
  for (let b = 0; b < n; b++) { let m = 0; for (let k = 0; k <= W && b + k < n; k++) m = Math.max(m, lv[b + k]! - max); g = m > g ? m : g + (m - g) * r; need[b] = g; }
  let was = 1;
  for (let b = 0; b < n; b++) { let s = 0; for (let k = 0; k < W; k++) s += need[Math.max(0, b - k)]!; const now = dB(-s / W); for (let i = 0; i < 16 && b * 16 + i < t.n; i++) { const k = was + ((now - was) * i) / 16; t.l[b * 16 + i] = clamp(t.l[b * 16 + i]! * k, -top, top); t.r[b * 16 + i] = clamp(t.r[b * 16 + i]! * k, -top, top); } was = now; }
  return t;
}
