import { TICK } from "../sim/defs.ts";
import type { Sim, Unit, Wreck } from "../sim/sim.ts";
import type { Particles } from "./fx.ts";
import { Marks } from "./marks.ts";
import { model } from "./models.ts";
import type * as THREE from "three";

/** Seconds a wreck burns. */
const BURN = 22;
/** From one link of a belt to the next. */
const LINK = 0.95;
/** The farthest a belt is seen to roll in one frame. From half a link on, it would look like standing still or going backwards. */
const STEP = LINK * 0.35;

/** What moving and fighting leave behind: tracks and footprints, dust, burnt ground and burning wrecks. Also how far a unit's belts have rolled. */
export class Traces {
  readonly marks = new Marks();
  /** where each unit last left a mark on the ground, and which foot is next */
  private prints = new Map<number, { x: number; z: number; left: boolean }>();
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

  constructor(private sim: Sim, private fx: Particles) {}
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
  /** Paints what is new on the ground. Call before the ground is drawn. */
  paint(gl: THREE.WebGLRenderer): void { this.marks.paint(gl, this.passed); }

  /** Tracks and footprints behind everything on the ground that the viewer sees. */
  private leaveMarks(viewer: number): void {
    const { sim } = this;
    for (const u of sim.units) {
      if (u.dead || u.def.cls !== "ground" || u.progress < 1) continue;
      const seen = viewer < 0 || sim.sees(viewer, u), last = this.prints.get(u.id), d = last ? Math.hypot(u.x - last.x, u.z - last.z) : 0;
      if (!seen) { if (last) this.prints.delete(u.id); continue; }
      if (!last || d > 60) { this.prints.set(u.id, { x: u.x, z: u.z, left: false }); continue; }
      const track = model(u.def.id).body.userData.track as [number, number] | null, r = u.def.radius;
      if (d < (track ? 3 : r * 0.9)) continue;
      if (track) this.marks.track(last, u, ...track);
      else for (const s of u.def.id === "jotun" ? [-1, 1] : [last.left ? -1 : 1]) {
        const side = s * r * (u.def.id === "jotun" ? 0.72 : 0.42), k = u.def.id === "jotun" ? r * 0.2 : r * 0.26;
        this.marks.foot(u.x + Math.cos(u.heading) * side, u.z - Math.sin(u.heading) * side, u.heading, k, k * 1.5);
      }
      last.x = u.x; last.z = u.z; last.left = !last.left;
    }
    for (const id of this.prints.keys()) if (!sim.get(id)) this.prints.delete(id);
    for (const w of sim.wrecks.values()) if (!this.burning.has(w.id)) this.burning.set(w.id, sim.tick);
    for (const id of this.burning.keys()) if (!sim.wrecks.has(id)) this.burning.delete(id);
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

  /** How hot a wreck still is: 1 when it has just been hit, 0 when it has burnt out. Also 0 where the viewer does not see it now, or it would tell of a fight that nobody saw. */
  heat(w: Wreck): number {
    if (this.viewer >= 0 && !this.sim.sees(this.viewer, { owner: -1, x: w.x, z: w.z })) return 0;
    return Math.max(0, 1 - (this.sim.tick - (this.burning.get(w.id) ?? -1e9)) / (BURN * 10));
  }

  /** Flames and smoke from a wreck that lies at height `y`. */
  fire(w: Wreck, y: number): void {
    const { dt } = this, left = this.heat(w), r = w.def.radius, R = Math.random;
    if (left <= 0 || dt <= 0) return;
    const way = R() * 6.28, far = R(), x = w.x + Math.sin(way) * r * 0.75 * far, z = w.z + Math.cos(way) * r * 0.75 * far, top = y + w.def.height * 0.35;
    if (R() < dt * 16 * left) {
      const s = r * 0.42 * (0.5 + 0.5 * left) * (1.15 - far * 0.75) * (0.7 + R() * 0.6); // one fire, highest in the middle, and lower as it burns out
      this.fx.extra(x, top, z, 0, 2 + R() * 4, 0, 0.35 + R() * 0.4, s, s * 1.1, -2, 0.85, 0.76 + R() * 0.16, 0.75, 1, 6);
    }
    if (R() < dt * 5 * Math.sqrt(left)) { const g = 0.05 + R() * 0.05; this.fx.extra(x, top + 2, z, 3, 11 + R() * 5, 1, 2.2 + R(), r * 0.35, r * 1.6, -0.6, g, g * 0.97, g * 0.94, 0); }
    if (R() < dt * 3 * left) this.fx.extra(w.x, y + 1.5, w.z, 0, 0, 0, 0.5, r * 2.6, r * 2.2, 0, 0.30, 0.13, 0.03, 1, 2);
  }

  /** Burnt ground, when something went off near enough to it. */
  scorch(x: number, y: number, z: number, big: number): void {
    const h = this.sim.height(x, z);
    if (big > 0.45 && h > 0 && y - h < 6 + big * 5) this.marks.scorch(x, z, 3 + big * 8, Math.min(1, 0.45 + big * 0.2));
  }
}
