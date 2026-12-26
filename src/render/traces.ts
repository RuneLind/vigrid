import { TICK } from "../sim/defs.ts";
import type { Sim, Unit, Wreck } from "../sim/sim.ts";
import type { Particles } from "./fx.ts";
import { Gait } from "./legs.ts";
import { Marks } from "./marks.ts";
import { model } from "./models.ts";
import { inSight } from "./sight.ts";
import type { Woods } from "./woods.ts";
import type * as THREE from "three";

/** Seconds a wreck burns. */
const BURN = 22;
/** From one link of a belt to the next. */
const LINK = 0.95;
/** The farthest a belt is seen to roll in one frame. From half a link on, it would look like standing still or going backwards. */
const STEP = LINK * 0.35;

/** What moving and fighting leave behind: tracks and footprints, dust, trees that have been driven down, burnt ground and burning wrecks. Also how far a unit's belts have rolled. */
export class Traces {
  readonly marks: Marks;
  readonly gait: Gait;
  /** where each unit last left a mark on the ground */
  private prints = new Map<number, { x: number; z: number }>();
  /** when each wreck was made: it burns for a while */
  private burning = new Map<number, number>();
  private lastTick = -1;
  /** where each unit was last drawn, and how far its belts have run, within one link */
  private belts = new WeakMap<Unit, { x: number; z: number; run: number }>();
  /** The time of the match when the last frame was drawn, and how far it has come since, in seconds. */
  private now = -1;
  private passed = 0;
  /** The same, but never more than the real time, so that a match at high speed does not drown in dust. */
  private dt = 0;
  private viewer = -1;

  constructor(private sim: Sim, private fx: Particles, private woods: Woods | null = null, most?: number) { this.gait = new Gait(sim); this.marks = new Marks(sim.map.size, most); }
  dispose(): void { this.marks.dispose(); }

  /** Call first in every frame. alpha: how far we are between the last two sim ticks. dt: real seconds, which go on while the match is paused. */
  frame(alpha: number, dt: number, viewer: number): void {
    const now = (this.sim.tick + alpha) * TICK;
    this.passed = this.now < 0 ? 0 : Math.max(0, now - this.now);
    this.now = now;
    this.dt = Math.min(dt, this.passed);
    this.viewer = viewer;
    if (this.sim.tick === this.lastTick) return;
    this.lastTick = this.sim.tick;
    this.leaveMarks(viewer);
  }
  /** Another player looks at the land, who may not have seen what left the marks on it. */
  forget(): void { this.marks.clear(); }
  /** Paints what is new on the ground. Call before the ground is drawn. */
  paint(gl: THREE.WebGLRenderer): void { this.marks.paint(gl, this.passed); }

  /** Tracks and footprints behind everything on the ground that the viewer sees. */
  private leaveMarks(viewer: number): void {
    const { sim } = this;
    for (const u of sim.units) {
      if (u.dead || u.def.cls !== "ground" || u.progress < 1) continue;
      const seen = viewer < 0 || sim.sees(viewer, u), last = this.prints.get(u.id), d = last ? Math.hypot(u.x - last.x, u.z - last.z) : 0, { legs, body } = model(u.def.id);
      if (!seen) { if (last) { this.prints.delete(u.id); this.gait.forget(u.id); } continue; }
      if (legs) for (const f of this.gait.tick(u, legs)) this.step(f, legs.hips.length === 4 ? 5.6 : 2, legs.hips.length === 4 ? 5.6 : 3, u.def.radius);
      if (!last || d > 60) { this.prints.set(u.id, { x: u.x, z: u.z }); continue; }
      if (d > 0.5) this.woods?.fell(u.x, u.z, u.def.radius * 0.9, (u.x - last.x) / d, (u.z - last.z) / d);
      const track = body.userData.track as [number, number] | null;
      if (d < 3) continue;
      if (track) this.marks.track(last, u, ...track);
      last.x = u.x; last.z = u.z;
    }
    for (const id of this.prints.keys()) if (!sim.get(id)) { this.prints.delete(id); this.gait.forget(id); }
    for (const w of sim.wrecks.values()) if (!this.burning.has(w.id)) this.burning.set(w.id, sim.tick);
    for (const id of this.burning.keys()) if (!sim.wrecks.has(id)) this.burning.delete(id);
  }

  /** A foot has come down: it leaves a print, and one that carries a lot throws up dust. */
  private step(f: { x: number; z: number; h: number }, w: number, l: number, r: number): void {
    this.marks.foot(f.x, f.z, f.h, w, l);
    const y = this.sim.height(f.x, f.z);
    if (y > 0) for (let i = 0; i < (r > 15 ? 7 : 2); i++) { const a = Math.random() * 6.28, k = 0.8 + Math.random() * 0.4; this.fx.extra(f.x + Math.sin(a) * w, y + 0.6, f.z + Math.cos(a) * w, Math.sin(a) * w * 1.6, 1.5 + Math.random() * 2, Math.cos(a) * w * 1.6, 0.7 + Math.random() * 0.6, w * 0.5, w * (1.1 + Math.random() * 0.6), -0.5, 0.17 * k, 0.15 * k, 0.112 * k, 0, 3); }
  }

  /** How far the belts of a unit have rolled, within one link. Call once per frame for each unit drawn, with where it is drawn. */
  roll(u: Unit, x: number, z: number, h: number): number {
    const b = this.belts.get(u);
    if (!b) { this.belts.set(u, { x, z, run: 0 }); return 0; }
    const far = (x - b.x) * Math.sin(h) + (z - b.z) * Math.cos(h);
    b.run = (b.run + Math.max(-STEP, Math.min(STEP, far)) + LINK) % LINK;
    b.x = x; b.z = z;
    return b.run;
  }

  /** What a unit on the move throws up behind it. `h` is where it is heading. */
  dust(u: Unit, x: number, y: number, z: number, h: number): void {
    if (!(this.dt > 0 && u.speed > 6 && Math.random() < this.dt * u.speed * 0.13)) return;
    const a = Math.random() - 0.5, r = u.def.radius, back = r * 0.8, k = 0.8 + Math.random() * 0.4;
    this.fx.extra(x - Math.sin(h + a) * back, y + 1, z - Math.cos(h + a) * back, -Math.sin(h) * 3, 3 + Math.random() * 3, -Math.cos(h) * 3, 0.9 + Math.random() * 0.8, r * 0.4, r * (1.2 + Math.random() * 0.8), -0.4, 0.17 * k, 0.15 * k, 0.112 * k, 0, 3);
  }

  /** Seconds since a wreck was made, if the viewer sees it now. */
  age(w: Wreck): number { return this.heat(w) > 0 ? Math.max(0, this.now - (this.burning.get(w.id) ?? -1e9) * TICK) : 1e9; }

  /** How hot a wreck still is: 1 when it has just been hit, 0 when it has burnt out. Also 0 where the viewer does not see it now, or it would tell of a fight that nobody saw. */
  heat(w: Wreck): number {
    if (!inSight(this.sim, this.viewer, w.x, w.z)) return 0;
    return Math.max(0, 1 - (this.sim.tick - (this.burning.get(w.id) ?? -1e9)) / (BURN * 10));
  }

  /** Flames and smoke from a wreck that lies at height `y`. */
  fire(w: Wreck, y: number): void {
    const { dt } = this, left = this.heat(w), r = w.def.radius, R = Math.random;
    if (left <= 0 || dt <= 0) return;
    const way = R() * 6.28, far = R(), x = w.x + Math.sin(way) * r * 0.75 * far, z = w.z + Math.cos(way) * r * 0.75 * far, top = y + w.def.height * 0.35;
    const near = 1 - far * 0.55; // one fire, highest in the middle, and lower as it burns out
    if (R() < dt * 13 * left) {
      const s = r * 0.56 * (0.45 + 0.55 * left) * near * (0.7 + R() * 0.6);
      this.fx.extra(x, top, z, 0, 2 + R() * 4, 0, 0.35 + R() * 0.4, s, s * 1.1, -2, 0.85, 0.76 + R() * 0.16, 0.75, 1, 6);
    }
    if (R() < dt * 9 * left) { const s = r * 0.42 * (0.4 + 0.6 * left) * near; this.fx.extra(x, top, z, 0, 6 + R() * 5, 0, 0.4 + R() * 0.35, s, s * (1.1 + R() * 0.4), -3, 0.62, 0.56, 0.56, 1); }
    if (R() < dt * 5 * Math.sqrt(left)) { const g = 0.04 + R() * 0.045; this.fx.extra(x, top + 2, z, 3 + R() * 2, 12 + R() * 6, 1, 2.8 + R() * 1.6, r * 0.35, r * (1.6 + R() * 0.8), -0.7, g, g * 0.97, g * 0.94, 0); }
    if (R() < dt * 3 * left) this.fx.extra(w.x, y + 1.5, w.z, 0, 0, 0, 0.5, r * 2.6, r * 2.2, 0, 0.30, 0.13, 0.03, 1, 2);
  }

  /** Burnt ground, when something went off near enough to it. */
  scorch(x: number, y: number, z: number, big: number): void {
    const h = this.sim.height(x, z);
    if (big > 0.45 && h > 0 && y - h < 6 + big * 5) { this.marks.scorch(x, z, 3 + big * 8, Math.min(1, 0.45 + big * 0.2)); if (big > 1) this.woods?.fell(x, z, big * 7); }
  }
}
