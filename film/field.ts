import { voice } from "../src/audio/mix.ts";
import { Filter, Osc, RATE, RECIPES, glide, hit, render } from "../src/audio/synth.ts";
import { Gait } from "../src/render/legs.ts";
import { units } from "../src/render/units.ts";
import { TICK } from "../src/sim/defs.ts";
import { Rng } from "../src/sim/rng.ts";
import { rate, type Shot } from "./shots.ts";
import { Take } from "./take.ts";
import { Tape, put } from "./tape.ts";

/** Something that is heard once. at: seconds of the shot. far: 0 right here, 1 far away */
interface Heard { y: Float32Array; at: number; gain: number; pan: number; rate: number; far: number }
type Vec = { x: number; y: number; z: number };

const FPS = 60;
/** Seconds of the match that are heard before a shot begins, so that it does not begin in silence. */
const LEAD = 1.4, TAIL = 0.45;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
/** How loud something is by its distance. The game has a camera high above. This one is in the middle of it, so what is near counts for more */
const near = (d: number) => 1 / (1 + (d / 120) ** 1.5);

const made = new Map<string, Float32Array>();
const keep = (id: string, f: () => Float32Array) => { let y = made.get(id); if (!y) made.set(id, (y = f())); return y; };
/** a sound from a function of time, with its peak at 1 */
export function shape(seconds: number, f: (t: number) => number): Float32Array {
  const n = Math.round(seconds * RATE), y = new Float32Array(n), out = Math.min(n, Math.round(0.03 * RATE)); let peak = 1e-6;
  for (let i = 0; i < n; i++) { y[i] = f(i / RATE); peak = Math.max(peak, Math.abs(y[i]!)); }
  for (let i = 0; i < n; i++) y[i]! *= (i > n - out ? (n - i) / out : 1) / peak;
  return y;
}
const noise = (r: Rng) => r.next() * 2 - 1;

/** A foot as large as a car comes down: a blow in the ground, the load on the joints, and gravel. */
const step = (take: number) => keep(`step${take}`, () => {
  const r = new Rng(91 + take), s = new Osc(), s2 = new Osc(), deep = new Filter(), grit = new Filter(), a = new Osc("saw"), b = new Osc("saw", 0.3), joint = new Filter(), v = r.range(0.94, 1.07);
  return shape(1.5, (t) => Math.tanh((s.at(glide(74, 31, t, 13) * v) * hit(t, 0.004, 0.3) * 1.5 + s2.at(glide(150, 66, t, 22) * v) * hit(t, 0.002, 0.09) + deep.run(noise(r), glide(900, 120, t, 18)).low * hit(t, 0.002, 0.11) * 2.6) * 1.2)
    + grit.run(noise(r), 1900, 0.8).band * hit(t - 0.02, 0.01, 0.12) * 0.22 + joint.run(a.at(92 * v) + b.at(137 * v), 700, 3).band * hit(t - 0.06, 0.05, 0.16) * 0.16);
});

/** What goes on all the time. Each has a loudness for every frame, left and right, and how much higher or lower it sounds. */
class Bed {
  l: Float32Array; r: Float32Array; pitch: Float32Array;
  constructor(n: number) { this.l = new Float32Array(n); this.r = new Float32Array(n); this.pitch = new Float32Array(n).fill(1); }
  /** power is added, so many at once are louder than one, but not by their number */
  add(f: number, gain: number, pan: number): void { const a = ((clamp(pan, -1, 1) + 1) * Math.PI) / 4; this.l[f]! += (Math.cos(a) * gain) ** 2; this.r[f]! += (Math.sin(a) * gain) ** 2; }
  play(to: Tape, most: number, f: (t: number, pitch: number) => [number, number]): void {
    const n = this.l.length, smooth = (v: Float32Array) => { let s = v[0] ?? 0; const a = v.map((x) => (s += (x - s) * 0.12)); s = a[n - 1] ?? 0; for (let i = n - 1; i >= 0; i--) a[i] = s += (a[i]! - s) * 0.12; return a; }, l = smooth(this.l), r = smooth(this.r), p = smooth(this.pitch);
    if (Math.max(...l, ...r) < 1e-6) return;
    for (let i = 0; i < to.n; i++) { const x = Math.min(n - 1.001, (i / RATE) * FPS), j = x | 0, k = x - j, at = (v: Float32Array) => v[j]! + (v[j + 1]! - v[j]!) * k, [a, b] = f(i / RATE, at(p)); to.l[i]! += a * Math.min(most, Math.sqrt(at(l)) * 1.4); to.r[i]! += b * Math.min(most, Math.sqrt(at(r)) * 1.4); }
  }
}

/** What the camera of a shot hears. Each is from `LEAD` before the shot until `TAIL` after it. */
export function field(shot: Shot, seed = 1): { tape: Tape; send: Tape; from: number } {
  const take = new Take(shot), { sim } = take.stage, r = new Rng(seed * 977 + 3), all: Heard[] = [], gait = new Gait(sim), frames = Math.round((LEAD + shot.len + TAIL) * FPS), pick = (id: keyof typeof RECIPES) => { const n = r.int(RECIPES[id].takes); return keep(`${id}${n}`, () => render(id, n)); };
  const ground = new Bed(frames), tracks = new Bed(frames), jets = new Bed(frames), shop = new Bed(frames), dist = new Map<number, number>();
  const speed = (t: number) => rate(shot, clamp(t, 0, shot.len - 0.01)); let now = shot.from - LEAD * speed(0);
  const quiet = () => { sim.fx.length = 0; };
  if (now > 0) take.go(now, quiet); else take.now = now;
  for (let f = 0; f < frames; f++) {
    const t = f / FPS - LEAD, v = speed(t), cam = take.at(clamp(t, 0, shot.len), Math.max(now, 0)), eye: Vec = cam.game ? { x: cam.game.x, y: take.eye.land(cam.game.x, cam.game.z) + cam.game.dist, z: cam.game.z } : cam.eye, to = cam.game ? { x: cam.game.x, y: 0, z: cam.game.z - 1 } : cam.to;
    const L = Math.hypot(to.x - eye.x, to.z - eye.z) || 1, right = { x: -(to.z - eye.z) / L, z: (to.x - eye.x) / L };
    const from = (p: { x: number; y: number; z: number }) => { const x = p.x - eye.x, y = p.y - eye.y, z = p.z - eye.z, d = Math.hypot(x, y, z); return { d, pan: ((x * right.x + z * right.z) / (d + 25)) * 0.85 }; };
    if (now > 0) take.go(now, () => {
      const cues: Heard[] = [];
      for (const fx of sim.fx) {
        const w = voice(fx); if (!w || fx.k === "done") continue;
        const { d, pan } = from(fx.k === "beam" ? { x: fx.x0, y: fx.y0, z: fx.z0 } : fx), gain = w.gain * near(d);
        // the slower the match goes, the lower it sounds
        if (gain > 0.02) cues.push({ y: pick(w.id), at: t, gain, pan, rate: w.rate * r.range(0.94, 1.06) * v ** 0.45, far: clamp((d - 70) / 900, 0, 1) });
      }
      // the loudest are heard one by one, right when they are seen. The rest are a few that stand for all of them, spread until the next tick
      cues.sort((a, b) => b.gain - a.gain).slice(0, 5).forEach((c, i) => all.push({ ...c, at: t + (i ? r.range(0, 0.07) : 0) / v }));
      const rest = cues.slice(5), some = Math.min(4, rest.length); for (let i = 0; i < some; i++) { const mine = rest.filter((_, k) => k % some === i); all.push({ ...mine[0]!, gain: Math.min(mine[0]!.gain * 2, Math.sqrt(mine.reduce((s, c) => s + c.gain ** 2, 0))), at: t + r.range(0, 0.1) / v }); }
      quiet();
      for (const u of sim.units) if (!u.dead) { const { legs } = units[u.def.id] ?? {}; if (!legs) continue; for (const s of gait.tick(u, legs)) { const { d, pan } = from({ x: s.x, y: u.y, z: s.z }), big = u.def.radius / 20; if (d < 700) all.push({ y: step(r.int(4)), at: t, gain: 1.15 * big ** 0.7 * near(d * 0.7), pan, rate: (0.75 + 0.25 / big) * v ** 0.4, far: clamp((d - 70) / 700, 0, 1) }); } }
    });
    let jet = 0, tone = 0;
    for (const u of sim.units) {
      if (u.dead) continue; const go = Math.hypot(u.x - u.px, u.z - u.pz) / TICK; if (go < 3 && !u.making) continue;
      const { d, pan } = from(u), g = near(d * 1.2);
      if (u.making) { shop.add(f, g, pan); continue; }
      if (d > 900) continue;
      if (u.def.cls === "ground") { if (units[u.def.id]?.legs) continue; const heavy = clamp(u.def.radius / 7, 0.5, 1.4); ground.add(f, g * heavy * 0.8, pan); tracks.add(f, near(d * 2.4) * Math.min(1, go / 40), pan); }
      else if (u.def.cls === "air") { const l = Math.hypot(u.x - eye.x, u.z - eye.z) || 1, away = (((u.x - u.px) * (u.x - eye.x) + (u.z - u.pz) * (u.z - eye.z)) / l / TICK) * (1 - Math.min(1, 12 / l)), k = g * g; jets.add(f, g * clamp(u.def.radius / 8, 0.7, 1.6), pan); jet += k; tone += k * (420 / (420 + away)); }
    }
    jets.pitch[f] = (jet ? tone / jet : 1) * v ** 0.4; ground.pitch[f] = tracks.pitch[f] = v ** 0.4;
    now += v / FPS;
  }
  const from = LEAD, tape = Tape.of(frames / FPS), send = Tape.of(frames / FPS);
  for (const h of all) put(tape, h.y, { at: h.at + LEAD, gain: h.gain * 0.5, pan: h.pan, rate: h.rate, dull: 17000 * 0.055 ** h.far, send: 0.1 + h.far * 0.5 }, send);
  // engines: many of them, none quite in time with the next, and links of iron that run over wheels
  { const o = [31, 33.7, 41.2, 27.6].map((f, i) => ({ f, a: new Osc("saw", i * 0.23), pan: (i - 1.5) * 0.3 })), fl = new Filter(), fr = new Filter(), nl = new Filter(), nr = new Filter(), wob = new Osc(), wob2 = new Osc();
    ground.play(tape, 0.55, (_, p) => { let l = 0, q = 0; for (const e of o) { const y = e.a.at(e.f * p); l += y * (0.5 - e.pan); q += y * (0.5 + e.pan); } const w = 0.8 + 0.2 * wob.at(7.3) * wob2.at(1.7); return [(fl.run(l, 330 * p, 0.8).low * 0.34 + nl.run(noise(r), 130 * p).low * 1.1) * w * 0.55, (fr.run(q, 330 * p, 0.8).low * 0.34 + nr.run(noise(r), 130 * p).low * 1.1) * w * 0.55]; }); }
  { const a = new Filter(), b = new Filter(), beat = new Osc(), beat2 = new Osc("sine", 0.4); tracks.play(tape, 0.3, (_, p) => { const k = Math.max(0, beat.at(15.5 * p)) ** 2 + Math.max(0, beat2.at(18.1 * p)) ** 2; return [a.run(noise(r), 1500 * p, 1.4).band * k * 0.5, b.run(noise(r), 1750 * p, 1.4).band * k * 0.5]; }); }
  { const a = new Filter(), b = new Filter(), c = new Filter(), d = new Filter(), w1 = new Osc("saw"), w2 = new Osc("saw", 0.4), h = new Filter(); jets.play(tape, 0.8, (_, p) => { const whine = h.run(w1.at(740 * p) + w2.at(747 * p), 1500 * p, 2).band * 0.045, x = noise(r), y = noise(r); return [a.run(x, 640 * p, 0.6).band * 0.75 + c.run(y, 170 * p).low * 0.9 + whine, b.run(y, 700 * p, 0.6).band * 0.75 + d.run(x, 170 * p).low * 0.9 + whine]; }); }
  { const y = keep("work", () => render("work")); let i = 0; shop.play(tape, 0.5, () => { const v = y[i++ % y.length]! * 0.55; return [v, v]; }); }
  // before the cut and after the end nothing is heard but the echo
  const cut = (t: number) => clamp((t - LEAD + 0.02) / 0.02, 0, 1) * clamp((LEAD + shot.len + TAIL - t) / TAIL, 0, 1) ** 1.5; tape.gain(cut); send.gain(cut);
  return { tape, send, from };
}

/** Wind over open land, as strong as `force` says for each second. */
export function wind(seconds: number, force: (t: number) => number): Tape {
  const t = Tape.of(seconds), r = new Rng(12); let g = 0, l = 400, h = 400;
  const a = [new Filter(), new Filter()], b = [new Filter(), new Filter()], gust = (s: number, k: number) => 0.5 + 0.5 * Math.sin(s * 0.83 + k) * Math.sin(s * 0.31 + k * 2.1);
  for (let i = 0; i < t.n; i++) { const s = i / RATE; if (i % 64 === 0) { g = force(s); l = 260 + 420 * gust(s, 0); h = 260 + 420 * gust(s, 1.3); } if (g < 1e-4) continue; t.l[i] = (a[0]!.run(noise(r), l, 1.6).band * (0.5 + gust(s, 0)) + b[0]!.run(noise(r), 110).low * 0.9) * g; t.r[i] = (a[1]!.run(noise(r), h, 1.6).band * (0.5 + gust(s, 1.3)) + b[1]!.run(noise(r), 110).low * 0.9) * g; }
  return t;
}
/** Fire: a low roar, and wood that cracks. */
export function fire(seconds: number, force: (t: number) => number): Tape {
  const t = Tape.of(seconds), r = new Rng(31), low = [new Filter(), new Filter()], tick = [new Filter(), new Filter()], left = [0, 0], loud = [0, 0]; let g = 0, flick = 0;
  for (let i = 0; i < t.n; i++) { if (i % 64 === 0) { g = force(i / RATE); flick += (r.next() - flick) * 0.02; } if (g < 1e-4) continue; for (const c of [0, 1]) { if (r.next() < 0.00022) { left[c] = 1; loud[c] = r.next() ** 3; } left[c]! *= 0.9965; (c ? t.r : t.l)[i] = (low[c]!.run(noise(r), 240).low * (0.5 + flick) * 0.8 + tick[c]!.run(noise(r), 2600, 1.2).band * left[c]! * loud[c]! * 1.8) * g; } }
  return t;
}
/** Air that is pushed aside: something large goes by at `at`, seen from `from` to `to`. */
export function whoosh(long: number, peak: number, up: boolean, seed = 3): Float32Array {
  const r = new Rng(seed), a = new Filter(), b = new Filter(); return shape(long, (t) => { const k = t / long, e = t < peak ? (t / peak) ** 2.2 : Math.exp(-(t - peak) / (long - peak) * 4), f = up ? 180 * 16 ** k : 2900 * 0.07 ** k; return (a.run(noise(r), f, 1.3).band + b.run(noise(r), f * 0.4, 0.8).low * 0.7) * e; });
}
