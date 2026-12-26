import { Filter, Osc, RATE, glide, hit } from "../src/audio/synth.ts";
import { Rng } from "../src/sim/rng.ts";
import { shape, whoosh } from "./field.ts";
import { BEAT, SHOTS, rate } from "./shots.ts";
import { Tape, echo, put } from "./tape.ts";

/*
 * The music, in D minor like the sounds of the game, with a beat every 0.6 seconds. Waves and noise, no recordings.
 * All times are in beats from the start of the film. The parts begin where shots do, so they move along when a cut is moved.
 */
const starts = new Map<string, number>(); { let t = 0; for (const s of SHOTS) { starts.set(s.name, Math.round(t / BEAT)); t += s.len; } }
export const END = Math.round(SHOTS.reduce((t, s) => t + s.len, 0) / BEAT);
const at = (shot: string): number => { const b = starts.get(shot); if (b === undefined) throw new Error(`No shot is called ${shot}`); return b; };
/** The beat at which a shot shows a time of the match. */
export function moment(shot: string, time: number): number { const s = SHOTS.find((x) => x.name === shot)!; let now = s.from, t = 0; while (now < time && t < s.len) { now += rate(s, t) / 240; t += 1 / 240; } return at(shot) + t / BEAT; }

const noise = (r: Rng) => r.next() * 2 - 1, clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const hz = (n: number) => 440 * 2 ** ((n - 69) / 12);
const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const note = (s: string): number => { const m = /^([A-G])([#b]?)(\d)$/.exec(s); if (!m) throw new Error(`${s} is not a note`); return STEPS[m[1]!]! + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + (Number(m[3]) + 1) * 12; };
/** "D4 1.5  A4 .5  - 1": notes and rests, each with its beats */
const tune = (s: string): { n: number | null; len: number }[] => { const w = s.replace(/\|/g, " ").trim().split(/\s+/), out = []; for (let i = 0; i < w.length; i += 2) out.push({ n: w[i] === "-" ? null : note(w[i]!), len: Number(w[i + 1]) }); return out; };

/** Many who play the same thing. a, r: seconds to begin and to stop. cut: how bright it is, in Hz, when soft, and how much more when loud. track: and with the height of the note */
interface Players { n: number; cents: number; wide: number; a: number; r: number; /** dies away within this time instead of being held */ d?: number; cut: number; open: number; track: number; q?: number; /** how far the pitch moves, in cents */ vib?: number; drive?: number; send: number; gain: number; vowel?: boolean; scoop?: number }
const CELLO: Players = { n: 6, cents: 13, wide: 0.75, a: 0.006, r: 0.05, d: 0.13, cut: 700, open: 3400, track: 2, q: 0.8, drive: 1.4, send: 0.32, gain: 0.8 };
const VIOLIN: Players = { ...CELLO, n: 7, d: 0.1, cut: 1200, open: 5200, track: 2.2, wide: 0.9, gain: 0.55, send: 0.4 };
const STRINGS: Players = { n: 9, cents: 12, wide: 0.95, a: 0.5, r: 0.7, cut: 700, open: 1900, track: 1.6, vib: 14, send: 0.55, gain: 0.5 };
const HORN: Players = { n: 4, cents: 6, wide: 0.45, a: 0.055, r: 0.16, cut: 240, open: 2700, track: 1.5, vib: 5, drive: 1.3, send: 0.5, gain: 0.9, scoop: 35 };
const SOLO: Players = { ...HORN, n: 2, cents: 3, a: 0.09, r: 0.3, wide: 0.2, cut: 260, open: 1500, vib: 7, send: 0.95, gain: 1.5 };
const TRUMPET: Players = { n: 4, cents: 7, wide: 0.55, a: 0.035, r: 0.1, cut: 700, open: 5200, track: 2, vib: 7, drive: 1.5, send: 0.42, gain: 0.5, scoop: 25 };
const LOW: Players = { n: 5, cents: 8, wide: 0.5, a: 0.03, r: 0.14, cut: 180, open: 2300, track: 2.2, q: 0.9, drive: 2.6, send: 0.3, gain: 0.95, scoop: 40 };
const CHOIR: Players = { n: 10, cents: 17, wide: 1, a: 0.32, r: 0.6, cut: 9000, open: 0, track: 0, vib: 24, send: 0.85, gain: 1, vowel: true };
const DRONE: Players = { n: 5, cents: 7, wide: 0.6, a: 3.2, r: 3, cut: 150, open: 260, track: 1.4, vib: 4, send: 0.4, gain: 0.9 };
/** The vowel of a choir: which parts of the voice ring, how wide and how loud. */
const AAH = [[690, 7, 1], [1150, 9, 0.55], [2650, 14, 0.24], [3500, 16, 0.1]] as const;

/** One group of players, with what goes to the hall. */
export class Part {
  readonly dry = Tape.of(END * BEAT + 1); readonly wet = Tape.of(END * BEAT + 1);
  private r: Rng;
  /** @param on false: nothing is played. For who wants only some of the groups */
  constructor(seed: number, private on = true) { this.r = new Rng(seed); }
  /** @param beat when. vel: 0 to 1, how loud and how bright. swell: gets louder from this share of it */
  play(p: Players, beat: number, n: number, len: number, vel: number, o: { swell?: number; fade?: number; pan?: number } = {}): void {
    if (!this.on) return;
    const { r } = this, from = Math.max(0, Math.round((beat * BEAT + r.range(-0.004, 0.006)) * RATE)), secs = len * BEAT, count = Math.round((secs + p.r) * RATE), f0 = hz(n), k = 1 / (Math.sqrt(p.n) * 0.577), { l: dl, r: dr } = this.dry, { l: wl, r: wr } = this.wet;
    const v = Array.from({ length: p.n }, (_, i) => ({ p: r.next(), f: (f0 * 2 ** (((i / Math.max(1, p.n - 1)) * 2 - 1) * (p.cents / 1200) + r.range(-1, 1) / 1200)) / RATE, w: r.range(4.6, 6.1) * Math.PI * 2, s: r.next() * 6.28, late: r.next() * Math.min(0.02, p.a * 0.3), inc: 0, l: 0, r: 0 }));
    for (const [i, x] of v.entries()) { const a = ((clamp((o.pan ?? 0) + ((((i * 7) % p.n) / Math.max(1, p.n - 1)) * 2 - 1) * p.wide, -1, 1) + 1) * Math.PI) / 4; x.l = Math.cos(a) * k; x.r = Math.sin(a) * k; }
    const form = p.vowel ? AAH.map(([f, q, g]) => ({ f, q, g, a: new Filter(), b: new Filter() })) : null, drive = p.drive ?? 0, qk = 1 / (p.q ?? 0.7);
    let a1 = 0, b1 = 0, a2 = 0, b2 = 0, g = 0.1, h = 1, e = 0;
    for (let i = 0; i < count && from + i < dl.length; i++) {
      const t = i / RATE;
      if (i % 24 === 0) {
        e = t < p.a ? t / p.a : 1; if (p.d) e *= Math.exp(-Math.max(0, t - p.a) / p.d); if (t > secs) e *= Math.max(0, 1 - (t - secs) / p.r) ** 1.6; if (o.swell !== undefined) e *= o.swell + (1 - o.swell) * Math.min(1, t / secs) ** 1.6; if (o.fade !== undefined) e *= 1 - (1 - o.fade) * Math.min(1, t / secs);
        const fc = Math.min(15000, p.cut + f0 * p.track * (0.5 + 0.5 * vel) + p.open * vel ** 1.5 * e ** 0.7); g = Math.tan((Math.PI * fc) / RATE); h = 1 / (1 + g * (g + qk));
        for (const x of v) x.inc = x.f * 2 ** (((p.vib ?? 0) * Math.sin(x.w * t + x.s) * Math.min(1, t / 0.6) - (p.scoop ?? 0) * Math.exp(-t / 0.03)) / 1200);
      }
      let l = 0, q = 0;
      for (const x of v) { let ph = x.p + x.inc; if (ph >= 1) ph -= 1; x.p = ph; let y = 2 * ph - 1; if (ph < x.inc) { const z = ph / x.inc; y -= z + z - z * z - 1; } else if (ph > 1 - x.inc) { const z = (ph - 1) / x.inc; y -= z * z + z + z + 1; } l += y * x.l; q += y * x.r; }
      if (form) { let fl = 0, fr = 0; for (const m of form) { fl += m.a.run(l, m.f, m.q).band * m.g; fr += m.b.run(q, m.f, m.q).band * m.g; } l = fl * 1.9; q = fr * 1.9; }
      else {
        let v3 = l - b1, v1 = h * a1 + g * h * v3, v2 = b1 + g * h * a1 + g * g * h * v3; a1 = 2 * v1 - a1; b1 = 2 * v2 - b1; l = v2;
        v3 = q - b2; v1 = h * a2 + g * h * v3; v2 = b2 + g * h * a2 + g * g * h * v3; a2 = 2 * v1 - a2; b2 = 2 * v2 - b2; q = v2;
      }
      if (drive) { const z = drive * (0.4 + vel); l = Math.tanh(l * z) / z ** 0.6; q = Math.tanh(q * z) / z ** 0.6; }
      const m = e * vel * p.gain * 0.2; l *= m; q *= m;
      dl[from + i]! += l; dr[from + i]! += q; wl[from + i]! += l * p.send; wr[from + i]! += q * p.send;
    }
  }
  line(p: Players, beat: number, s: string, vel: number | ((beat: number) => number), up = 0, short = 0.94): void { let b = beat; for (const { n, len } of tune(s)) { if (n !== null) this.play(p, b, n + up, len * short, typeof vel === "number" ? vel : vel(b)); b += len; } }
  chord(p: Players, beat: number, notes: string, len: number, vel: number, o: { swell?: number; fade?: number } = {}): void { for (const n of notes.split(" ")) this.play(p, beat, note(n), len, vel, o); }
  hit(y: Float32Array | Float32Array[], beat: number, gain: number, o: { pan?: number; rate?: number; send?: number } = {}): void { if (!this.on) return; const one = Array.isArray(y) ? y[this.r.int(y.length)]! : y; put(this.dry, one, { at: beat * BEAT, gain, pan: o.pan ?? 0, rate: (o.rate ?? 1) * this.r.range(0.985, 1.015), send: o.send ?? 0.35 }, this.wet); }
  /** Four signs to a beat: X hard, o firm, x soft. grow: how much louder it gets until the end */
  beats(y: Float32Array[], beat: number, s: string, gain: number, o: { grow?: number; pan?: number; rate?: number; send?: number; wide?: number } = {}): void {
    const w = s.replace(/\s/g, ""); [...w].forEach((c, i) => { const g = c === "X" ? 1 : c === "o" ? 0.62 : c === "x" ? 0.34 : 0; if (g) this.hit(y, beat + i / 4 + this.r.range(-0.006, 0.01), g * gain * (1 + ((o.grow ?? 1) - 1) * (i / w.length)) * this.r.range(0.92, 1.05), { ...o, pan: (o.pan ?? 0) + this.r.range(-1, 1) * (o.wide ?? 0) }); });
  }
}

const some = (n: number, f: (r: Rng) => Float32Array, seed: number) => Array.from({ length: n }, (_, i) => f(new Rng(seed + i * 71)));
/** A large drum that several beat together: skin, shell and stick. low: how deep it is */
const drum = (low: number, long: number, stick: number) => (r: Rng) => {
  const men = Array.from({ length: 3 }, () => ({ at: r.range(0, 0.014), v: r.range(0.96, 1.05), a: new Osc(), b: new Osc(), c: new Osc(), skin: new Filter(), tip: new Filter() }));
  return shape(long * 4.5, (t) => { let y = 0; for (const m of men) { const s = t - m.at; if (s < 0) continue; const f = (low + low * 1.05 * Math.exp(-s * 30)) * m.v; y += m.a.at(f) * hit(s, 0.002, long) + m.b.at(f * 1.59) * hit(s, 0.002, long * 0.32) * 0.55 + m.c.at(f * 2.3) * hit(s, 0.001, long * 0.17) * 0.35 + m.skin.run(noise(r), 420, 0.9).band * hit(s, 0.001, 0.035) * 2.1 + m.tip.run(noise(r), 2600).high * hit(s, 0.0004, 0.007) * stick; } return Math.tanh(y * 0.85); });
};
const TAIKO = some(5, drum(66, 0.34, 1.5), 11), TOM = some(4, drum(108, 0.2, 1.6), 401), STICK = some(4, (r) => { const a = new Filter(), o = new Osc(), v = r.range(0.94, 1.06); return shape(0.12, (t) => a.run(noise(r), 2300 * v, 2.4).band * hit(t, 0.0004, 0.012) + o.at(820 * v) * hit(t, 0.0004, 0.011) * 0.5); }, 77);
const SNARE = some(5, (r) => { const a = new Filter(), b = new Filter(), o = new Osc(), p = new Osc(), late = r.range(0.004, 0.012); return shape(0.42, (t) => { const n = noise(r); return a.run(n, 2100, 0.7).high * (hit(t, 0.0008, 0.06) + hit(t - late, 0.001, 0.07) * 0.7) * 0.55 + b.run(n, 900, 1).band * hit(t, 0.001, 0.045) * 0.8 + (o.at(188) + p.at(276) * 0.7) * hit(t, 0.0008, 0.05) * 0.8; }); }, 131);
/** The deepest: felt more than heard, with a knock in it for small loudspeakers. */
const BOOM = (() => { const r = new Rng(5), a = new Osc(), b = new Osc(), f = new Filter(), g = new Filter(); return shape(4.2, (t) => Math.tanh((a.at(glide(82, 32, t, 8)) * hit(t, 0.003, 0.95) * 1.3 + b.at(glide(170, 61, t, 16)) * hit(t, 0.002, 0.24) * 0.8 + f.run(noise(r), glide(1500, 90, t, 7)).low * hit(t, 0.002, 0.42) * 2.2) * 1.5) + g.run(noise(r), 3000).high * hit(t, 0.0005, 0.02) * 0.4); })();
const ANVIL = some(3, (r) => { const v = r.range(0.985, 1.02), o = [1, 1.51, 2.27, 2.74, 3.42, 4.55, 5.9].map((k, i) => ({ o: new Osc(), f: 1174.7 * k * v * r.range(0.997, 1.003), g: 1 / (1 + i * 0.5), d: 0.75 / (1 + i * 0.55) })), n = new Filter(), low = new Osc(); return shape(2.2, (t) => { let y = 0; for (const x of o) y += x.o.at(x.f) * x.g * hit(t, 0.0004, x.d); return y * 0.5 + n.run(noise(r), 4200).high * hit(t, 0.0003, 0.012) * 1.2 + low.at(196) * hit(t, 0.001, 0.06) * 0.8; }); }, 211);
const CRASH = (() => { const r = new Rng(9), a = new Filter(), b = new Filter(), o = [1, 1.34, 1.83, 2.41, 3.07].map((k) => ({ o: new Osc("square", r.next()), f: 412 * k })), c = new Filter(); return shape(3.6, (t) => { let m = 0; for (const x of o) m += x.o.at(x.f); return a.run(noise(r), 5200).high * (hit(t, 0.001, 0.1) * 0.8 + hit(t, 0.004, 0.95) * 0.5) + c.run(m, 6200).high * hit(t, 0.002, 0.7) * 0.16 + b.run(noise(r), 1800, 0.8).band * hit(t, 0.002, 0.25) * 0.3; }); })();
const SWELL = (() => { const y = Float32Array.from(CRASH.subarray(0, Math.round(2.4 * RATE))).reverse(), n = y.length; for (let i = 0; i < n; i++) y[i]! *= (i / n) ** 1.3; return y; })();
/** Climbs for four beats towards something, and stops right there. */
const RISE = (() => { const r = new Rng(17), a = new Filter(), b = new Osc("saw"), c = new Osc("saw", 0.4), f = new Filter(), L = 4 * BEAT; return shape(L, (t) => { const k = t / L; return (a.run(noise(r), 300 * 18 ** k, 1.5).band * 0.8 + f.run(b.at(146.8 * 2 ** k) + c.at(147.9 * 2 ** k), 500 + 5000 * k * k, 1.2).low * 0.28) * k ** 2.4 * (0.75 + 0.25 * Math.sin(t * Math.PI * 2 * (3 + 9 * k))); }); })();
/** Falls away under one's feet. */
const DROP = (() => { const a = new Osc(), b = new Osc(); return shape(3, (t) => Math.tanh((a.at(glide(98, 27, t, 1.5)) + b.at(glide(196, 54, t, 1.5)) * 0.25) * 1.4) * hit(t, 0.01, 0.95)); })();
const TICK = [1, 0.75].map((k) => { const r = new Rng(3), a = new Filter(), o = new Osc(); return shape(0.09, (t) => a.run(noise(r), 3400 * k, 5).band * hit(t, 0.0003, 0.006) * 1.4 + o.at(1760 * k) * hit(t, 0.0005, 0.008) * 0.5); });
/** One sign on the map: a clear short tone. */
const PING = (n: number) => { const o = new Osc(), m = new Osc(), f = hz(n); let p = 0; return shape(1.1, (t) => { p += f / RATE; return Math.sin(p * Math.PI * 2 + m.at(f * 2.001) * 0.9 * hit(t, 0.001, 0.06)) * hit(t, 0.002, 0.16) + o.at(f / 2) * hit(t, 0.003, 0.1) * 0.25; }); };

/** Chords: their bass, and what the strings run through. */
const CHORDS: Record<string, { low: string; run: string; hold: string; high: string }> = {
  Dm: { low: "D2", run: "D3 D3 A3 D3 F3 D3 A3 D3", hold: "D3 A3 D4 F4", high: "D5 A4 F4 A4 D5 A4 F5 A4" },
  Bb: { low: "Bb1", run: "Bb2 Bb2 F3 Bb2 D3 Bb2 F3 Bb2", hold: "Bb2 F3 D4 F4", high: "D5 Bb4 F4 Bb4 D5 Bb4 F5 Bb4" },
  F: { low: "F2", run: "F3 F3 C4 F3 A3 F3 C4 F3", hold: "F3 A3 C4 F4", high: "C5 A4 F4 A4 C5 A4 F5 A4" },
  C: { low: "C2", run: "C3 C3 G3 C3 E3 C3 G3 C3", hold: "C3 G3 C4 E4", high: "C5 G4 E4 G4 C5 G4 E5 G4" },
  Gm: { low: "G1", run: "G2 G2 D3 G2 Bb2 G2 D3 G2", hold: "G2 D3 Bb3 G4", high: "D5 Bb4 G4 Bb4 D5 Bb4 G5 Bb4" },
  A: { low: "A1", run: "A2 A2 E3 A2 C#3 A2 E3 A2", hold: "A2 E3 A3 C#4", high: "C#5 A4 E4 A4 C#5 A4 E5 A4" },
  D: { low: "D2", run: "D3 D3 A3 D3 F#3 D3 A3 D3", hold: "D3 A3 D4 F#4", high: "D5 A4 F#4 A4 D5 A4 F#5 A4" },
};

export const GROUPS = ["low", "strings", "violins", "brass", "voices", "drums", "colour"] as const;
export type Group = (typeof GROUPS)[number];
/** All of it, each group on a tape of its own. only: just these */
export function score(only: readonly Group[] = GROUPS): Record<Group, Part> {
  const parts = Object.fromEntries(GROUPS.map((g, i) => [g, new Part(i + 1, only.includes(g))])) as Record<Group, Part>, { low, strings, violins, brass, voices, drums, colour } = parts;
  const base = at("base"), forge = at("forge"), march = at("march"), woods = at("woods"), giant = at("giant"), wings = at("wings"), face = at("face"), guns = at("guns"), zoom = at("zoom"), top = at("top"), duel = at("duel"), down = at("down"), gate = at("gate"), plant = at("plant"), stand = at("stand"), jarl = at("jarl"), fall = at("fall"), after = at("after");
  /** Strings that run through a chord. rate: notes to a beat */
  const run = (from: number, len: number, chord: string, rate: number, vel: (k: number) => number, p = CELLO, high = false) => { const w = CHORDS[chord]![high ? "high" : "run"].split(" ").map(note); for (let i = 0; i < Math.round(len * rate); i++) (high ? violins : strings).play(p, from + i / rate, w[i % w.length]!, 0.8 / rate, vel(i / (len * rate)) * (i % rate === 0 ? 1.12 : i % 2 ? 0.8 : 0.92)); };
  /** A giant steps into the picture: all the low ones at once. */
  const braam = (beat: number, len: number, notes: string, vel = 1) => { brass.chord(LOW, beat, notes, len, vel, { fade: 0.35 }); drums.hit(BOOM, beat, 0.95 * vel, { send: 0.3 }); drums.hit(TAIKO, beat, 0.9 * vel); };

  // ---- the land: one long tone, and a horn far away
  low.play(DRONE, 0, note("D1"), guns - 1, 0.85); low.play(DRONE, 0.5, note("D2"), guns - 1.5, 0.6); low.play(DRONE, 2, note("A2"), base - 2, 0.4);
  strings.chord(STRINGS, 1.5, "D3 A3 E4", 5.6, 0.34, { swell: 0.2 }); strings.chord(STRINGS, 7, "D3 Bb3 F4", 4, 0.4); strings.chord(STRINGS, 11, "D3 G3 C4 E4", 4, 0.46, { swell: 0.7 });
  voices.chord(CHOIR, 7, "D4 F4", 4, 0.22, { swell: 0.4 }); voices.chord(CHOIR, 11, "E4 G4", 4.4, 0.32, { swell: 0.5 });
  brass.line(SOLO, 3, "D4 1.5 A4 .5 A4 2 | Bb4 1.5 A4 .5 F4 2 | G4 1.5 F4 .5 E4 2", 0.52, 0, 1);
  drums.hit(BOOM, 2.5, 0.5, { send: 0.8 }); colour.hit(SWELL, base - 4, 0.16);

  // ---- the army: a pulse that never stops, and a blow on every cut
  run(base, forge - base, "Dm", 2, (k) => 0.2 + k * 0.18); strings.chord(STRINGS, base, "D3 A3 D4 F4", forge - base, 0.42);
  run(forge, march - forge, "Dm", 2, (k) => 0.4 + k * 0.06); run(march, woods - march, "Dm", 2, (k) => 0.48 + k * 0.06); run(woods, giant - woods, "Bb", 2, (k) => 0.54 + k * 0.08); run(giant, wings - giant, "Gm", 4, (k) => 0.54 + k * 0.08); run(wings, face - wings, "C", 4, (k) => 0.6 + k * 0.1); run(face, guns - face - 1, "A", 4, (k) => 0.66 + k * 0.3);
  run(wings, face - wings, "C", 2, (k) => 0.32 + k * 0.2, VIOLIN, true); run(face, guns - face - 1, "A", 4, (k) => 0.4 + k * 0.45, VIOLIN, true);
  strings.chord(STRINGS, woods, "Bb2 F3 D4", giant - woods, 0.42); strings.chord(STRINGS, giant, "G2 D3 Bb3 G4", wings - giant, 0.5); strings.chord(STRINGS, wings, "C3 G3 E4 G4", face - wings, 0.58); strings.chord(STRINGS, face, "A2 E3 C#4 A4", guns - face - 1, 0.8, { swell: 0.5 });
  brass.line(HORN, march, "D3 1.5 A3 .5 A3 1 G3 1 F3 1", 0.5); brass.line(HORN, woods, "F3 1.5 D3 .5 Bb2 2", 0.55); brass.line(HORN, giant, "G3 1.5 D4 .5 D4 1 C4 1 Bb3 1", 0.66); brass.line(HORN, wings, "E4 1.5 C4 .5 G4 1 F4 1 E4 1", 0.72); brass.chord(HORN, face, "A3 C#4 E4", guns - face - 1, 0.95, { swell: 0.35 });
  for (const [b, n, l, v] of [[march, "D2 A2", 5, 0.4], [woods, "Bb1 F2", 4, 0.46], [wings, "C2 G2", 5, 0.6]] as const) brass.chord(LOW, b, n, l, v, { fade: 0.6 }); braam(giant, 4.6, "G1 G2 D3", 0.86); brass.chord(LOW, face, "A1 E2 A2", guns - face - 1, 0.95, { swell: 0.4 });
  voices.chord(CHOIR, wings, "C4 E4 G4", face - wings, 0.4); voices.chord(CHOIR, face, "C#4 E4 A4", guns - face - 1, 0.75, { swell: 0.35 });
  drums.hit(BOOM, base, 0.6); drums.beats(TAIKO, base + 3, "x... .... x... ....", 0.6);
  drums.beats(TAIKO, forge, "X... ..x. o... ..x.", 0.62); drums.beats(ANVIL, forge, ".... X... .... X...", 0.17, { pan: 0.35, send: 0.6 }); drums.beats(ANVIL, forge, "..x. .... ..x. .xx.", 0.12, { pan: -0.4, send: 0.6, rate: 1.19 });
  drums.beats(TAIKO, march, "X... ..x. o..x X... o.x.", 0.74); drums.beats(SNARE, march, "x..x x.xx x..x x.x. xxxx", 0.18, { grow: 1.25 }); drums.beats(ANVIL, march, ".... X... .... .... X...", 0.11, { pan: 0.35, send: 0.6 });
  drums.beats(TAIKO, woods, "X..x ..x. o..x X.x.", 0.8); drums.beats(SNARE, woods, "o..x x.xx o..x xxxx", 0.23, { grow: 1.25 });
  drums.beats(TAIKO, giant, ".... o..x X... o..x o.o.", 0.88); drums.beats(SNARE, giant, ".... o.xx o..x o.xx oxxx", 0.27, { grow: 1.2 });
  drums.beats(TAIKO, wings, "X..x o..x X..x o..x o.oo", 0.92); drums.beats(TOM, wings, "..x. ..xx ..x. ..xx xxoo", 0.42, { wide: 0.6 }); drums.beats(SNARE, wings, "o..x o.xx o..x o.xx oxox", 0.31, { grow: 1.2 }); drums.hit(BOOM, wings, 0.7);
  drums.beats(TAIKO, face, "X.x. o.x. X.o. oooo", 0.95, { grow: 1.1 }); drums.beats(TOM, face, "..xx .xxx oxxx oooo", 0.5, { grow: 1.4, wide: 0.6 }); drums.beats(SNARE, face, "xxxx xxxx oooo oXXX", 0.3, { grow: 1.9 }); drums.hit(BOOM, face, 0.75); colour.hit(RISE, face, 0.5); colour.hit(SWELL, face, 0.36);
  // the last beat before the first gun is empty

  // ---- the battle
  const war = ["Dm", "Bb", "F", "C", "Dm", "Bb", "Gm", "A"], A1 = "D4 1.5 A4 .5 A4 1 D5 1 | D5 1.5 C5 .5 Bb4 2 | A4 1.5 Bb4 .5 C5 1 A4 1 | G4 1.5 F4 .5 E4 1 C4 1", A2 = "D4 1.5 A4 .5 A4 1 D5 1 | F5 1.5 E5 .5 D5 2 | D5 1 Bb4 1 G4 1 D5 1 | C#5 2 E5 1 A4 1";
  const groove = (b: number, i: number, v: number) => {
    drums.beats(TAIKO, b, i % 2 ? "X..o ..X. o..o X.oo" : "X..o ..X. ..o. X.o.", 0.92 * v); drums.beats(TOM, b, i % 4 === 3 ? "..x. xx.x ..xx oooo" : "..x. ..xx ..x. ..xx", 0.5 * v, { wide: 0.7 });
    drums.beats(SNARE, b, i % 4 === 3 ? ".xx. X.xx .xx. XoXX" : ".xx. X.xx .xx. X.x.", 0.58 * v); drums.beats(STICK, b, "x.x. x.x. x.x. x.x.", 0.34 * v, { pan: 0.5, wide: 0.2 }); if (i % 2 === 0) drums.hit(BOOM, b, 0.8 * v);
  };
  war.forEach((c, i) => {
    const b = guns + i * 4, ch = CHORDS[c]!, second = i >= 4;
    run(b, 4, c, 4, () => 0.74); run(b, 4, c, 4, () => (second ? 0.66 : 0.46), VIOLIN, true); strings.chord(STRINGS, b, ch.hold, 4, 0.62);
    brass.line(LOW, b, `${ch.low} 1.5 ${ch.low} .5 ${ch.low} 1 ${ch.low} 1`, 0.8, 0, 0.82); brass.line(LOW, b, `${ch.low} 1.5 ${ch.low} .5 ${ch.low} 1 ${ch.low} 1`, 0.55, 12, 0.82);
    if (second) voices.chord(CHOIR, b, ch.hold.split(" ").slice(1).join(" "), 3.9, 0.62); groove(b, i, 1);
  });
  brass.line(HORN, guns, A1, 0.86); brass.line(HORN, guns, A1, 0.62, -12); brass.line(HORN, guns + 16, A2, 0.92); brass.line(TRUMPET, guns + 16, A2, 0.7); brass.line(HORN, guns + 16, A2, 0.62, -12);
  braam(guns, 3.6, "D1 D2 A2", 1); drums.hit(CRASH, guns, 0.7); drums.hit(CRASH, guns + 8, 0.36); drums.hit(CRASH, guns + 16, 0.6); drums.hit(CRASH, guns + 24, 0.36); colour.hit(SWELL, guns + 12, 0.2);
  // one last blow, and up to the map
  brass.chord(TRUMPET, zoom - 1, "D4 A4 D5", 0.7, 0.8); braam(zoom - 1, 0.9, "D1 D2 A2 D3", 0.95); drums.hit(CRASH, zoom - 1, 0.6);

  // ---- the map: hardly any music, and signs that are counted
  colour.hit(DROP, zoom + 0.3, 0.6, { send: 0.3 }); colour.hit(whoosh(2.8, 0.9, true), zoom + 0.6, 0.3, { send: 0.5 });
  strings.chord(STRINGS, zoom, "D3 A3 F4", 4, 0.3); strings.chord(STRINGS, zoom + 4, "Bb2 F3 D4 A4", 4, 0.36); strings.chord(STRINGS, zoom + 8, "A2 E3 C#4 A4", top - zoom - 8, 0.62, { swell: 0.35 });
  voices.chord(CHOIR, zoom + 2, "A4 D5", 5.5, 0.2, { swell: 0.4 }); low.play(DRONE, zoom - 1, note("D1"), 9, 0.7);
  const pings = ["D6", "A5", "F5", "A5", "D6", "A5", "E5", "A5"].map((n) => PING(note(n)));
  for (let i = 0; i < 18; i++) { const b = zoom + 1 + i / 2, v = Math.sin((Math.min(1, (i + 1) / 5) * Math.PI) / 2) * (i > 14 ? 0.6 : 1); drums.hit(TICK[i % 2]!, b, 0.1 * v, { pan: i % 2 ? 0.5 : -0.5, send: 0.4 }); if (i > 1) colour.hit(pings[i % 8]!, b, 0.075 * v * (i % 4 === 0 ? 1.3 : 1), { pan: Math.sin(i * 2.1) * 0.7, send: 0.9 }); }
  for (const b of [2, 2.5, 5, 5.5]) drums.hit(TAIKO, zoom + b, b % 1 ? 0.22 : 0.34, { rate: 0.82, send: 0.5 });
  colour.hit(whoosh(2.7, 2.3, false), zoom + 7.2, 0.4, { send: 0.4 }); colour.hit(RISE, top - 4, 0.44); drums.beats(SNARE, top - 4, "xxxx xxxx oooo oXXX", 0.22, { grow: 2 }); drums.beats(TOM, top - 2, "xxxx oooo", 0.45, { grow: 1.6, wide: 0.7 });

  // ---- two giants: slow and heavy
  groove(top, 0, 1); drums.hit(CRASH, top, 0.6); run(top, 3, "Dm", 4, () => 0.78); run(top, 3, "Dm", 4, () => 0.6, VIOLIN, true); brass.line(HORN, top, "D4 1.5 A4 .5 A4 1", 0.92); brass.line(HORN, top, "D4 1.5 A4 .5 A4 1", 0.65, -12); brass.chord(LOW, top, "D2 A2", 3, 0.8);
  const dies = moment("down", 7);
  braam(duel, 1.9, "D1 D2 A2", 1); braam(duel + 2, 1.9, "Bb1 Bb2 F3", 0.95); braam(down, Math.max(0.6, dies - down - 0.2), "C2 C3 G3", 0.95); run(duel, 2, "Dm", 4, () => 0.72); run(duel + 2, 2, "Bb", 4, () => 0.76); run(down, 1, "C", 4, () => 0.82);
  drums.beats(TAIKO, duel, "X... o... X... o.oo", 0.95); drums.beats(SNARE, duel, ".... X... .... X.xx", 0.34); voices.chord(CHOIR, duel, "D4 F4 A4", 1.95, 0.6); voices.chord(CHOIR, duel + 2, "D4 F4 Bb4", 1.95, 0.7); voices.chord(CHOIR, down, "E4 G4 C5", 1, 0.8);
  drums.hit(BOOM, dies, 1, { send: 0.6 }); drums.hit(CRASH, dies, 0.3, { send: 0.7 }); strings.chord(STRINGS, dies + 0.4, "G2 D3 Bb3 D4", gate - dies - 1.4, 0.5); voices.chord(CHOIR, dies + 0.4, "D4 G4 Bb4", gate - dies - 1.2, 0.5, { fade: 0.5 });
  drums.beats(TOM, gate - 1.5, "xxoo oo", 0.6, { grow: 1.5, wide: 0.7 }); drums.beats(SNARE, gate - 1.5, "xxxx oX", 0.32, { grow: 1.5 }); colour.hit(SWELL, gate - 4, 0.3);

  // ---- the siege: the same song, higher, and all of them
  const siege: [string, number, string][] = [["Dm", 4, "D5 1.5 A4 .5 D5 1 F5 1"], ["Bb", 4, "F5 1.5 E5 .5 D5 2"], ["F", 4, "C5 1.5 D5 .5 F5 1 A5 1"], ["C", 4, "G5 1.5 F5 .5 E5 1 C5 1"], ["Gm", 4, "D5 1.5 G5 .5 Bb5 1 G5 1"], ["A", jarl - gate - 20, "A5 1 E5 .5 A5 .5"]]; let b = gate;
  siege.forEach(([c, len, song], i) => {
    const ch = CHORDS[c]!; run(b, len, c, 4, () => 0.82); run(b, len, c, 4, () => 0.74, VIOLIN, true); strings.chord(STRINGS, b, ch.hold, len, 0.7); voices.chord(CHOIR, b, ch.hold.split(" ").slice(1).join(" "), len - 0.1, 0.78); voices.line(CHOIR, b, song, 0.5);
    brass.line(HORN, b, song, 0.95, -12); brass.line(TRUMPET, b, song, 0.82); brass.line(LOW, b, `${ch.low} 1 ${ch.low} .5 ${ch.low} .5${len > 2 ? ` ${ch.low} 1 ${ch.low} .5 ${ch.low} .5` : ""}`, 0.9, 0, 0.8); brass.line(LOW, b, `${ch.low} ${len}`, 0.6, 12);
    if (len === 4) { groove(b, i, 1.05); drums.beats(SNARE, b, "x.xx ..xx x.xx ..xx", 0.34); } else { drums.beats(TAIKO, b, "oooo XXXX", 1); drums.beats(SNARE, b, "oooo XXXX", 0.42, { grow: 1.3 }); drums.beats(TOM, b, "oooo XXXX", 0.55, { grow: 1.3 }); } b += len;
  });
  drums.hit(CRASH, gate, 0.7); drums.hit(CRASH, gate + 8, 0.5); drums.hit(CRASH, plant, 0.45); braam(stand, 2.6, "G1 G2 D3", 1); drums.hit(CRASH, stand, 0.6); colour.hit(SWELL, jarl - 4, 0.34);

  // ---- the last of them: everybody holds their breath
  drums.hit(BOOM, jarl, 0.75, { send: 0.9 }); strings.chord({ ...STRINGS, a: 0.05, r: 0.25, vib: 22, cut: 1600 }, jarl, "D5 A5", 3.4, 0.36, { swell: 0.35 }); low.play(DRONE, jarl - 2, note("D1"), 5.6, 0.8);
  for (const k of [1, 1.45, 2.2, 2.65]) drums.hit(TAIKO, jarl + k, k % 1 < 0.3 ? 0.5 : 0.36, { rate: 0.74, send: 0.6 }); colour.hit(SWELL, jarl - 0.2, 0.24);
  const end = moment("fall", 9.02);
  drums.hit(BOOM, end, 1, { send: 0.7 }); drums.hit(BOOM, end + 0.05, 0.7, { rate: 0.7, send: 0.6 }); drums.hit(TAIKO, end, 1); drums.hit(CRASH, end, 0.45, { send: 0.8 }); colour.hit(DROP, end, 0.55); brass.chord({ ...LOW, r: 1.6 }, end, "D1 D2 A2 D3", 2.6, 1, { fade: 0.15 });
  strings.chord({ ...STRINGS, a: 1.4 }, fall + 3.6, "Bb2 F3 D4 F4", 3, 0.56, { swell: 0.5 }); strings.chord(STRINGS, fall + 6.4, "C3 G3 E4 G4", after - fall - 6.6, 0.62, { fade: 0.6 }); voices.chord({ ...CHOIR, a: 1.2 }, fall + 3.6, "D4 F4 Bb4", 3, 0.6, { swell: 0.5 }); voices.chord(CHOIR, fall + 6.4, "E4 G4 C5", after - fall - 6.4, 0.66, { fade: 0.5 }); brass.line(HORN, fall + 6.4, "C4 1 E4 1 G4 2.4", 0.5);

  // ---- after it
  low.play({ ...DRONE, a: 1.6, r: 1.4 }, after - 0.5, note("D1"), END - after - 1.6, 0.85); low.play({ ...DRONE, a: 1.6, r: 1.4 }, after - 0.3, note("D2"), END - after - 1.8, 0.6);
  strings.chord(STRINGS, after + 0.4, "D3 A3 E4", 3, 0.32, { swell: 0.4 }); strings.chord(STRINGS, after + 3.3, "D3 A3 D4 F4", 3.4, 0.4); strings.chord(STRINGS, after + 6.6, "Bb2 F3 D4", 2, 0.42); strings.chord(STRINGS, after + 8.6, "C3 G3 E4", 2, 0.46);
  brass.line(SOLO, after + 3.3, "D4 1.2 A4 .4 A4 1.7 | Bb4 1.2 A4 .4 F4 .4 | G4 1 E4 1", 0.56, 0, 1);
  for (const k of [6, 7, 8]) drums.hit(TAIKO, after + k, 0.4, { rate: 0.8, send: 0.7 }); drums.hit(BOOM, after + 3.3, 0.5, { send: 0.8 });
  const last = after + 10.6, long = END - last - 1.4; strings.chord({ ...STRINGS, r: 1 }, last, "D3 A3 D4 F#4 A4", long, 0.56, { fade: 0.4 }); voices.chord({ ...CHOIR, r: 1 }, last, "D4 F#4 A4", long, 0.46, { fade: 0.3 }); brass.chord({ ...HORN, a: 0.12, r: 1 }, last, "D3 A3 F#4", long, 0.56, { fade: 0.3 }); drums.hit(BOOM, last, 0.6, { send: 0.8 }); colour.hit(SWELL, last - 4, 0.12);
  return parts;
}

/** A large hall. */
export const HALL = { long: 3, wait: 0.022, dull: 0.9, top: 7000 };
export const hall = (wet: Tape): Tape => echo(wet, HALL, 8);
