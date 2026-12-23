import { Matrix4, Vector3 } from "three";
import { TICK } from "../sim/defs.ts";
import type { Fx, Projectile, Sim, Unit } from "../sim/sim.ts";
import { model } from "./models.ts";

type Point = [number, number, number];
/** Seconds until a shell that left the end of a gun is where the match has it. */
const JOIN = 0.4;

/** Where shots leave the units, as these are drawn. In the match they start in the middle of the unit or a little in front of it. */
export class Guns {
  private frame = 0;
  private drawn = new WeakMap<Unit, { at: Matrix4; frame: number }>();
  private shots = new WeakMap<Unit, number>();
  private aside = new WeakMap<Projectile, Point>();
  /** The shot whose beam comes next. */
  private last: { by: number; from: Point } | undefined;
  private v = new Vector3();
  private m = new Matrix4();

  constructor(private sim: Sim) {}

  /** Call first in every frame. */
  begin(): void { this.frame++; }
  /** Call for each unit with a turret, with where its body is drawn in this frame, heading that way. The turret may be drawn a little behind where it points in the match, but a shot goes where it points, and is still there when the turret has caught up. */
  aim(u: Unit, body: Matrix4, heading: number): void {
    let d = this.drawn.get(u);
    if (!d) this.drawn.set(u, (d = { at: new Matrix4(), frame: 0 }));
    d.at.makeRotationY(u.turret - heading).setPosition(0, model(u.def.id).ty ?? 0, 0).premultiply(body);
    d.frame = this.frame;
  }

  /** The end of the gun for the next shot of a unit, from one barrel after the other. Nothing for what has no turret. */
  private next(u: Unit | undefined): Point | undefined {
    const m = u && model(u.def.id), tips = m?.turret?.userData.tips as { x: number; y: number; z: number }[] | undefined;
    if (!u || !tips) return;
    const n = this.shots.get(u) ?? 0, t = tips[n % tips.length]!, d = this.drawn.get(u);
    this.shots.set(u, n + 1);
    // out of sight or far away it is not drawn: then as if on level ground
    const at = d?.frame === this.frame ? d.at : this.m.makeRotationY(u.turret).setPosition(u.x, u.y + (m!.ty ?? 0), u.z);
    return this.v.set(t.x, t.y, t.z).applyMatrix4(at).toArray();
  }

  /** Where the flash of a shot is. Call for each shot in the order of the match, after the units are drawn: its beam or shell starts there too. */
  shot(f: Extract<Fx, { k: "muzzle" }>): Point {
    const from = this.next(this.sim.get(f.by)) ?? [f.x, f.y, f.z];
    if (f.kind === "laser") this.last = { by: f.by, from };
    else {
      const p = this.sim.projectiles.find((p) => p.sx === f.x && p.sy === f.y && p.sz === f.z);
      if (p) this.aside.set(p, [from[0] - f.x, from[1] - f.y, from[2] - f.z]);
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
