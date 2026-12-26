import { Matrix4, Vector3 } from "three";
import { TICK } from "../sim/defs.ts";
import type { Fx, Projectile, Sim, Unit } from "../sim/sim.ts";
import { model, seat } from "./models.ts";

type Point = [number, number, number];
/** Seconds until a shell that left the end of a gun is where the match has it. */
const JOIN = 0.4;
/** Seconds a barrel takes to jump back, and until it is in place again. */
const BACK = 0.045, AGAIN = 0.42;

/** Where shots leave the units, as these are drawn. In the match they start in the middle of the unit or a little in front of it. */
export class Guns {
  private frame = 0;
  private drawn = new WeakMap<Unit, { at: Matrix4; frame: number }>();
  private shots = new WeakMap<Unit, number>();
  /** when each unit last fired, and with which barrel */
  private fired = new WeakMap<Unit, { at: number; tip: number }>();
  private now = 0;
  private aside = new WeakMap<Projectile, Point>();
  /** Which way the last shot went. */
  readonly way: Point = [0, 0, 1];
  /** The shot whose beam comes next. */
  private last: { by: number; from: Point } | undefined;
  private v = new Vector3();
  private m = new Matrix4(); private b = new Matrix4();

  constructor(private sim: Sim) {}

  /** Call first in every frame. now: the time of the match, in seconds. */
  begin(now = 0): void { this.frame++; this.now = now; }
  /** How far the barrel that fired last has jumped back, for `iInfo` in `material.ts`: down to -1 for the first barrel, from there to -2 for the second. */
  kick(u: Unit): number {
    const f = this.fired.get(u), t = f ? this.now - f.at : 9, k = t < 0 || t > AGAIN ? 0 : t < BACK ? t / BACK : (1 - (t - BACK) / (AGAIN - BACK)) ** 2;
    return k < 0.01 ? 0 : -(f!.tip % 2) - k;
  }
  /** Call for each unit with a turret, with where its body is drawn in this frame, heading that way. The turret may be drawn a little behind where it points in the match, but a shot goes where it points, and is still there when the turret has caught up. */
  aim(u: Unit, body: Matrix4, heading: number): void {
    let d = this.drawn.get(u);
    if (!d) this.drawn.set(u, (d = { at: new Matrix4(), frame: 0 }));
    seat(d.at, model(u.def.id), u.turret - heading).premultiply(body);
    d.frame = this.frame;
  }

  /** The end of the gun for the next shot of a unit, from one barrel after the other. Nothing for what has no turret. */
  private next(u: Unit | undefined): Point | undefined {
    const m = u && model(u.def.id), tips = m?.turret?.userData.tips as { x: number; y: number; z: number }[] | undefined;
    if (!u || !tips) return;
    const n = this.shots.get(u) ?? 0, t = tips[n % tips.length]!, d = this.drawn.get(u);
    this.shots.set(u, n + 1);
    this.fired.set(u, { at: this.now, tip: n % tips.length });
    // out of sight or far away it is not drawn: then as if on level ground
    const at = d?.frame === this.frame ? d.at : seat(this.m, m!, u.turret - u.heading).premultiply(this.b.makeRotationY(u.heading).setPosition(u.x, u.y, u.z));
    return this.v.set(t.x, t.y, t.z).applyMatrix4(at).toArray();
  }

  /** Where the flash of a shot is. Call for each shot in the order of the match, after the units are drawn: its beam or shell starts there too. */
  shot(f: Extract<Fx, { k: "muzzle" }>): Point {
    const u = this.sim.get(f.by), from = this.next(u) ?? [f.x, f.y, f.z], a = u?.turret ?? 0;
    Object.assign(this.way, [Math.sin(a), 0, Math.cos(a)]);
    if (f.kind === "laser") this.last = { by: f.by, from };
    else {
      const p = this.sim.projectiles.find((p) => p.sx === f.x && p.sy === f.y && p.sz === f.z);
      if (p) {
        this.aside.set(p, [from[0] - f.x, from[1] - f.y, from[2] - f.z]);
        const d = Math.hypot(p.x - p.sx, p.y - p.sy, p.z - p.sz);
        if (d > 0.1) Object.assign(this.way, [(p.x - p.sx) / d, (p.y - p.sy) / d, (p.z - p.sz) / d]);
      }
    }
    return from;
  }
  /** Where a beam starts. */
  beam(f: Extract<Fx, { k: "beam" }>): Point {
    const { last } = this;
    this.last = undefined;
    return last?.by === f.by ? last.from : this.next(this.sim.get(f.by)) ?? [f.x0, f.y0, f.z0];
  }
  /** Where a shell is drawn. alpha: how far we are between the last two sim ticks. */
  shell(p: Projectile, alpha: number): Point {
    const a = this.aside.get(p), k = a ? Math.max(0, 1 - (p.t + (alpha - 1) * TICK) / Math.min(JOIN, p.dur)) : 0, at = (i: 0 | 1 | 2, from: number, to: number) => from + (to - from) * alpha + (a ? a[i] * k : 0);
    return [at(0, p.px, p.x), at(1, p.py, p.y), at(2, p.pz, p.z)];
  }
}
