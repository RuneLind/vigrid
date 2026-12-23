import { Matrix4, Vector3 } from "three";
import { TICK } from "../sim/defs.ts";
import type { Sim, Unit } from "../sim/sim.ts";
import type { Legs } from "./units.ts";

/** A foot and the step it took last: from where, to where, when and how long a one. `was` is where that step was going when the match last moved on. */
interface Foot { from: Spot; was: Spot; to: Spot; start: number; dur: number; stride: number }
interface Spot { x: number; z: number; h: number }
interface Walk { feet: Foot[]; /** the feet that are in the air: 0, 1, or -1 for none */ air: number; x: number; z: number; h: number; now: number; /** how fast it turns, evened out, or a foot in the air would jump aside when a turn begins */ spin: number; /** how far it bends its knees and leans forward, now and when the match last moved on */ low: number; lowWas: number; tip: number; tipWas: number }

const turn = (from: number, to: number) => { let d = (to - from) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; };
const mix = (a: Spot, b: Spot, k: number): Spot => ({ x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, h: a.h + turn(a.h, b.h) * k });
const smooth = (t: number) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k); };
/** Feet that move together. Of four legs those across from each other. */
const group = (i: number, n: number) => (n === 4 ? (i === 1 || i === 2 ? 1 : 0) : i % 2);

export type Part = "thigh" | "shin" | "foot";

/**
 * How units on legs walk. A foot that is down stays where it is while the body moves over it; then it is
 * lifted and set down as far ahead as it had fallen behind. The match only knows where the body is, ten times a
 * second, so steps are planned when it moves on and shown in between.
 */
export class Gait {
  private all = new Map<number, Walk>();
  private m = new Matrix4(); private a = new Vector3(); private b = new Vector3(); private c = new Vector3(); private ax = new Vector3(); private ay = new Vector3(); private az = new Vector3(); private pole = new Vector3();

  constructor(private sim: Sim) {}

  private rest(l: Legs, i: number, x: number, z: number, h: number): Spot { const [a, b] = l.rest[i]!, s = Math.sin(h), c = Math.cos(h); return { x: x + a * c + b * s, z: z - a * s + b * c, h }; }
  forget(id: number): void { this.all.delete(id); }

  /** Call for each unit on legs that is seen, when the match has moved on. @returns where feet have come down since the last time */
  tick(u: Unit, l: Legs): Spot[] {
    const now = this.sim.tick * TICK, w = this.all.get(u.id), n = l.hips.length;
    if (!w || Math.hypot(u.x - w.x, u.z - w.z) > 60 || now < w.now) {
      const feet = l.hips.map((_, i): Foot => { const at = this.rest(l, i, u.x, u.z, u.heading); return { from: at, was: at, to: at, start: -9, dur: 0.1, stride: 0 }; });
      this.all.set(u.id, { feet, air: -1, x: u.x, z: u.z, h: u.heading, now, spin: 0, low: 0, lowWas: 0, tip: 0, tipWas: 0 });
      return [];
    }
    const dt = now - w.now;
    if (dt <= 0) return [];
    const vx = (u.x - w.x) / dt, vz = (u.z - w.z) / dt, spin = (w.spin += (Math.max(-3, Math.min(3, turn(w.h, u.heading) / dt)) - w.spin) * 0.35), speed = Math.hypot(vx, vz), going = speed > 0.5;
    const stride = going ? Math.min(l.stride, speed * l.pace) : 0, dur = going ? Math.max(0.12, stride / speed) : l.pace * 0.8, ahead = going ? stride / 2 / speed : 0;
    /** Where a foot comes down that is `left` seconds from it: half a stride in front of where it belongs */
    const goal = (i: number, left: number): Spot => { const t = left + ahead; return this.rest(l, i, u.x + vx * t, u.z + vz * t, u.heading + spin * Math.min(t, 0.4)); };
    const landed: Spot[] = [], lift = (g: number, start: number) => {
      w.air = g;
      w.feet.forEach((f, i) => { if (group(i, n) === g) { f.from = f.to; f.start = start; f.dur = dur; f.stride = stride; f.to = f.was = goal(i, start + dur - now); } });
    };
    w.x = u.x; w.z = u.z; w.h = u.heading; w.now = now;
    w.tipWas = w.tip; w.tip += (stride / l.stride - w.tip) * 0.35;
    w.lowWas = w.low; w.low += (this.crouch(u, l, going ? stride / 2 / speed : 0, vx, vz) - w.low) * 0.35;
    // when it speeds up, the foot in the air has to hurry, from where the picture shows it, or the other one is left behind
    w.feet.forEach((f, i) => { f.was = f.to; if (group(i, n) === w.air && dur < f.dur) { f.start = now - dt - ((now - dt - f.start) / f.dur) * dur; f.dur = dur; } });
    let ready = now - dt, down = -1; // the picture is one step behind the match, so a step can still be shown from there
    for (let k = 0; k < 4; k++) { // more than one step fits in between when the match runs fast
      if (w.air >= 0) {
        const up = w.feet.filter((_, i) => group(i, n) === w.air), end = up[0]!.start + up[0]!.dur;
        if (end > now) { w.feet.forEach((f, i) => { if (group(i, n) === w.air) f.to = goal(i, end - now); }); break; }
        landed.push(...up.map((f) => f.to));
        const other = 1 - w.air;
        down = w.air; w.air = -1; ready = Math.max(ready, end);
        if (going) { lift(other, end); continue; }
      }
      // standing, or about to go: which feet are farthest from where they belong
      const off = [0, 0];
      w.feet.forEach((f, i) => { const g = group(i, n), at = goal(i, 0); off[g] = Math.max(off[g]!, Math.hypot(f.to.x - at.x, f.to.z - at.z) + Math.abs(turn(f.to.h, at.h)) * l.stride * 0.3); });
      const g = off[1]! > off[0]! + 1e-6 ? 1 : 0;
      if (off[g]! < l.stride * (going ? 0.02 : 0.14) || g === down) break; // one that has only just come down has not been seen there yet
      lift(g, ready);
      break;
    }
    return landed;
  }

  /** How far the body has to come down so that every foot reaches the ground during a step: on a slope a leg would be too short. ahead: seconds from the middle of a step to its end */
  private crouch(u: Unit, l: Legs, ahead: number, vx: number, vz: number): number {
    const s = Math.sin(u.heading), c = Math.cos(u.heading), long = ((l.thigh + l.shin) * 0.995) ** 2;
    let low = 0;
    l.hips.forEach(([a, up, b], i) => {
      const at = this.rest(l, i, u.x, u.z, u.heading), hx = u.x + a * c + b * s, hz = u.z - a * s + b * c;
      for (const k of [-ahead, 0, ahead]) { const x = at.x + vx * k, z = at.z + vz * k; low = Math.max(low, u.y + up - this.sim.height(x, z) - l.ankle - Math.sqrt(Math.max(0, long - (x - hx) ** 2 - (z - hz) ** 2))); }
    });
    return Math.min(low, l.hips[0]![1] * 0.34);
  }

  /** How far up and to the side the body swings between the last two steps of the match. */
  sway(u: Unit, l: Legs, alpha: number): { up: number; side: number; tip: number } {
    const w = this.all.get(u.id);
    if (!w) return { up: 0, side: 0, tip: 0 };
    let up = 0, side = 0;
    w.feet.forEach((f, i) => { const s = Math.sin(this.come(f, alpha) * Math.PI) * (f.stride / l.stride) * l.bob; up = Math.max(up, s); if (l.hips.length === 2) side -= s * 0.7 * Math.sign(l.hips[i]![0]); });
    return { up: up - w.lowWas - (w.low - w.lowWas) * alpha, side, tip: w.tipWas + (w.tip - w.tipWas) * alpha };
  }

  /** How far a foot has come on its step: 1 when it is down. */
  private come(f: Foot, alpha: number): number { return Math.max(0, Math.min(1, ((this.sim.tick - 1 + alpha) * TICK - f.start) / f.dur)); }
  /** Where a foot is now, how high it is above the ground, and how far it has come on its step. A unit that does not walk stands as it should. */
  private place(w: Walk | null | undefined, l: Legs, i: number, alpha: number, x: number, z: number, h: number): { at: Spot; high: number; t: number } {
    const f = w?.feet[i];
    if (!f) return { at: this.rest(l, i, x, z, h), high: 0, t: 1 };
    const t = this.come(f, alpha);
    return { at: mix(f.from, mix(f.was, f.to, alpha), smooth(t)), high: Math.sin(Math.min(1, t * 1.08) * Math.PI) * l.lift * Math.min(1, 0.35 + f.stride / l.stride), t };
  }

  /** The three parts of every leg. `body` is where the body is drawn, `u` the unit, or nothing for one that is still being made and stands on the ground at height `y`. */
  pose(u: Unit | null, l: Legs, body: Matrix4, alpha: number, y: number, put: (part: Part, at: Matrix4) => void): void {
    const w = u && this.all.get(u.id), e = body.elements, heading = Math.atan2(e[8]!, e[10]!), { a: hip, b: ankle, c: knee, ax, ay, az, pole, m } = this;
    l.hips.forEach((h, i) => {
      hip.set(...h).applyMatrix4(body);
      const { at, high, t } = this.place(w, l, i, alpha, e[12]!, e[14]!, heading), floor = (x: number, z: number) => (u ? this.sim.height(x, z) : y), r = 1.6, s = Math.sin(at.h), c = Math.cos(at.h);
      ankle.set(at.x, floor(at.x, at.z) + l.ankle + high, at.z);
      // the ankle cannot be farther from the hip than the leg is long
      const A = l.thigh, B = l.shin, d = ankle.clone().sub(hip), far = d.length() || 1, D = Math.max(Math.abs(A - B) + 0.05, Math.min((A + B) * 0.9995, far));
      d.multiplyScalar(1 / far); ankle.copy(hip).addScaledVector(d, D);
      // the knee: forwards, or away from the body
      if (l.bend) pole.set(e[8]!, e[9]!, e[10]!).multiplyScalar(l.bend); else pole.set(hip.x - e[12]!, 0, hip.z - e[14]!).normalize().setY(0.35);
      pole.addScaledVector(d, -pole.dot(d)).normalize();
      const cos = (A * A + D * D - B * B) / (2 * A * D), sin = Math.sqrt(Math.max(0, 1 - cos * cos));
      knee.copy(hip).addScaledVector(d, A * cos).addScaledVector(pole, A * sin);
      const bone = (from: Vector3, to: Vector3, part: Part) => {
        ay.copy(from).sub(to).normalize();
        if (l.bend) { az.copy(pole).multiplyScalar(l.bend).addScaledVector(ay, -pole.dot(ay) * l.bend).normalize(); ax.crossVectors(ay, az); }
        else { ax.copy(pole).addScaledVector(ay, -pole.dot(ay)).normalize(); az.crossVectors(ax, ay); }
        put(part, m.makeBasis(ax, ay, az).setPosition(from));
      };
      bone(hip, knee, "thigh"); bone(knee, ankle, "shin");
      // the foot lies on the ground. While it is up, first the heel is raised and then the toes
      const lie = high > 0 ? Math.sin(t * Math.PI * 2) * 0.42 * Math.min(1, (high / l.lift) * 2) : 0;
      ay.set(floor(at.x - r, at.z) - floor(at.x + r, at.z), r * 2, floor(at.x, at.z - r) - floor(at.x, at.z + r)).normalize().lerp(ax.set(0, 1, 0), Math.min(1, high)).normalize();
      az.set(s, 0, c).addScaledVector(ay, -(s * ay.x + c * ay.z)).normalize();
      if (lie) { const cs = Math.cos(lie), sn = Math.sin(lie), z0 = az.clone(); az.multiplyScalar(cs).addScaledVector(ay, -sn); ay.multiplyScalar(cs).addScaledVector(z0, sn); }
      ax.crossVectors(ay, az);
      put("foot", m.makeBasis(ax, ay, az).setPosition(ankle));
    });
  }
}
