import { StrategicCamera, type Pose, type Vec } from "../src/render/camera.ts";
import type { Stage } from "./stage.ts";

/** Where the camera is at one moment, and what it looks at. */
export interface Framing {
  eye: Vec; to: Vec;
  /** degrees from the lower edge of the picture to the upper */
  fov?: number;
  /** radians that it leans to the right */
  roll?: number;
  /** size of the hole in the lens, in units. What is nearer or further than `focus`, or than `to`, gets as unsharp as that makes it. 0: all is sharp */
  hole?: number; focus?: number;
  /** how near things count as when their detail is picked. Without it: by the height over the ground */
  detail?: number;
  /** the game's own camera instead, as a player has it: over this place, and so far away */
  game?: { x: number; z: number; dist: number };
}

/** What a shot can ask while it is filmed. All of it depends only on the time, so a camera can be asked for any moment, in any order. */
export interface Eye {
  s: Stage;
  /** seconds since the shot began, in the film, and the share of it that is over */
  t: number; k: number;
  /** seconds of the match */
  now: number;
  /** where somebody with a name is, and which way it faces, on a smooth line. calm: above 1 for smoother, which aircraft need */
  place(name: string, calm?: number): Vec;
  way(name: string, calm?: number): { x: number; z: number };
  /** the height of the land, at least that of the water */
  land(x: number, z: number): number;
  /** the same, evened out over about 20 units: for how high the camera is */
  ground(x: number, z: number): number;
}

/** A camera that can stand anywhere and look anywhere. */
export class Lens extends StrategicCamera {
  now: Framing = { eye: { x: 0, y: 3000, z: 0 }, to: { x: 0, y: 0, z: 1 } };
  /** nobody looks: hardly anything is drawn */
  asleep = true;
  /** sideways and up on the lens, for this one of the pictures that make up a frame */
  off: [number, number] = [0, 0];

  override get pose(): Pose {
    if (this.now.game) return super.pose;
    const { eye, to, roll = 0, focus } = this.now, d = { x: to.x - eye.x, y: to.y - eye.y, z: to.z - eye.z }, L = Math.hypot(d.x, d.y, d.z) || 1, at = { ...eye };
    let f = { x: d.x / L, y: d.y / L, z: d.z / L };
    const flat = Math.hypot(f.x, f.z) || 1e-6, r0 = { x: -f.z / flat, y: 0, z: f.x / flat }, u0 = cross(r0, f), c = Math.cos(roll), s = Math.sin(roll);
    let r = { x: r0.x * c - u0.x * s, y: r0.y * c - u0.y * s, z: r0.z * c - u0.z * s }, u = cross(r, f);
    const [a, b] = this.off;
    if (a || b) { // from another point of the lens, but still at the same spot of what is sharp
      const far = focus ?? L, p = { x: eye.x + f.x * far, y: eye.y + f.y * far, z: eye.z + f.z * far };
      at.x += r.x * a + u.x * b; at.y += r.y * a + u.y * b; at.z += r.z * a + u.z * b;
      const g = { x: p.x - at.x, y: p.y - at.y, z: p.z - at.z }, l = Math.hypot(g.x, g.y, g.z);
      f = { x: g.x / l, y: g.y / l, z: g.z / l }; r = norm(cross(f, u)); u = cross(r, f);
    }
    return { at, f, r, u };
  }
  override get tan(): number { return this.now.game ? super.tan : Math.tan(((this.now.fov ?? 45) * Math.PI) / 360); }
  override get free(): number { return this.asleep || this.now.game ? 0 : 1; }
  override get tilt(): number { return this.now.game ? super.tilt : 0.5; }
  override update(): void {}

  /** Points it, and tells the rest of the picture what is near. */
  look(f: Framing, land: (x: number, z: number) => number): void {
    this.now = f; this.asleep = false;
    if (f.game) { const { x, z, dist } = f.game; this.x = x; this.z = z; this.y = land(x, z); this.dist = this.goal = dist; this.turn = 0; return; }
    const { eye, to } = f, high = Math.max(4, eye.y - land(eye.x, eye.z)), L = Math.hypot(to.x - eye.x, to.z - eye.z) || 1, far = Math.min(L, 60 + high * 1.1);
    this.dist = this.goal = f.detail ?? Math.max(90, Math.min(high * 2.2, Math.hypot(L, to.y - eye.y) * 1.2));
    this.x = eye.x + ((to.x - eye.x) / L) * far; this.z = eye.z + ((to.z - eye.z) / L) * far; this.y = land(this.x, this.z);
    this.turn = Math.atan2(to.x - eye.x, eye.z - to.z);
  }
  /** Nobody looks, while the match goes on to where the shot begins. */
  sleep(): void { this.asleep = true; this.now = { eye: { x: -4000, y: 3000, z: -4000 }, to: { x: -4000, y: 0, z: -4001 } }; this.x = this.z = -4000; this.dist = this.goal = 2000; }
}

const cross = (a: Vec, b: Vec): Vec => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const norm = (a: Vec): Vec => { const l = Math.hypot(a.x, a.y, a.z) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const mixV = (a: Vec, b: Vec, k: number): Vec => ({ x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), z: mix(a.z, b.z, k) });
export const add = (a: Vec, x: number, y: number, z: number): Vec => ({ x: a.x + x, y: a.y + y, z: a.z + z });
/** the larger one, but without a kink where they cross. soft: how far from there it begins to turn */
export const over = (a: number, b: number, soft: number) => { const h = Math.max(0, soft - Math.abs(a - b)) / soft; return Math.max(a, b) + (h * h * soft) / 4; };
/** slow at both ends */
export const smooth = (k: number) => { const t = Math.max(0, Math.min(1, k)); return t * t * (3 - 2 * t); };
/** the same, but only between two times */
export const between = (a: number, b: number, t: number) => smooth((t - a) / (b - a));

/** Smooth noise around 0, for a hand that holds the camera. */
export function sway(t: number, seed: number): number {
  const h = (n: number) => { const s = Math.sin(n * 127.1 + seed * 311.7) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; }, i = Math.floor(t), f = t - i, k = f * f * f * (f * (f * 6 - 15) + 10);
  return h(i) + (h(i + 1) - h(i)) * k;
}

/** A smooth line through points, each with the time at which the camera is there. */
export function through(points: [t: number, ...v: number[]][], t: number): number[] {
  const n = points.length; let i = 0;
  while (i < n - 2 && t > points[i + 1]![0]) i++;
  const p1 = points[i]!, p2 = points[Math.min(n - 1, i + 1)]!, p0 = points[i - 1] ?? p1, p3 = points[i + 2] ?? p2, span = p2[0] - p1[0] || 1, u = Math.max(0, Math.min(1, (t - p1[0]) / span)), u2 = u * u, u3 = u2 * u;
  return p1.slice(1).map((_, c) => {
    const [a, b, d, e] = [p0, p1, p2, p3].map((p) => p[c + 1] as number) as [number, number, number, number], m1 = p0 === p1 ? d - b : ((d - a) / (p2[0] - p0[0])) * span, m2 = p3 === p2 ? d - b : ((e - b) / (p3[0] - p1[0])) * span;
    return (2 * u3 - 3 * u2 + 1) * b + (u3 - 2 * u2 + u) * m1 + (-2 * u3 + 3 * u2) * d + (u3 - u2) * m2;
  });
}
