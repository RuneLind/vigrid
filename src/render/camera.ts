import type { Size } from "../sim/defs.ts";

export const FOV = 45;
export const MIN_DIST = 75;
/** Between these distances the view turns from 3D battlefield into strategic map. */
export const ICON_FROM = 620;
export const ICON_FULL = 1000;
/** From here on no models are drawn, only symbols. A click goes by what is drawn. */
export const DRAWN = 1050;

const TAN = Math.tan((FOV * Math.PI) / 360), RAD = Math.PI / 180;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const smoothstep = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Camera angle above the horizon: tilted when close, straight down when far. */
export function tiltAt(dist: number): number {
  const k = smoothstep(Math.log(140), Math.log(1900), Math.log(dist));
  return ((50 + 39.5 * k) * Math.PI) / 180;
}

/** How low one who only watches can get: from close up about as high as a tank. From far away it is a look at the map, and the eye is outside it, where it has to stay over the mountains. */
export const lowest = (dist: number) => (7 + 28 * smoothstep(Math.log(500), Math.log(3500), Math.log(dist))) * RAD;
/** And straight down. */
const HIGH = 89.5 * RAD;
/** The eye stays this high over the land. */
const CLEAR = 7;
/** And no zoom takes it nearer to a place than this, or it could not stay over the land and see the place where it was. */
const NEAR = 21;
/** From an angle of one's own much of the picture is far away. So many times further than its middle, and one does not mean to go there. */
const FAR = 4;
/** A line of sight that sinks by less than this for each unit forward is about level, and what it shows may be at any distance. */
const LEVEL = 0.1;
/** How far out on a line of sight one looks for land. */
const AWAY = 1e4;
/** Radians for each pixel that the pointer moves while the angle is being changed: to the side, and up or down. */
const SIDE = 0.0052, UP = 0.0036;

export interface Vec { x: number; y: number; z: number }
/** Where the camera is, and which way forward, right and up are in its picture. Each of the three is 1 long. */
export interface Pose { at: Vec; f: Vec; r: Vec; u: Vec }
/**
 * The place that a zoom goes to, and the pixel that it stays under. The rest is for an angle of one's own. side, up: where that pixel is, see `aside`.
 * sinks: the line of sight to the place goes down at least this much, see `sinks`. far: how far away the place is, if the middle of the picture is 1 away. near: and at least so many units
 */
interface Anchor extends Vec { sx: number; sy: number; side: number; up: number; sinks: number; far: number; near: number }
/** The rectangle around the land that is in the picture, for leaving out the rest. */
export interface View {
  x0: number; x1: number; z0: number; z1: number;
  /** Only when the camera is not at its usual angle. Then some of what is in the rectangle is much further away than the rest, and a good part of it is not in the picture at all. */
  free?: {
    /** how far something is from the eye */
    far(x: number, y: number, z: number): number;
    /** whether something this large around a place can be in the picture */
    sees(x: number, y: number, z: number, r: number): boolean;
  };
}

const along = ({ f, r, u }: Pose, side: number, up: number): Vec => ({ x: f.x + r.x * side + u.x * up, y: f.y + r.y * side + u.y * up, z: f.z + r.z * side + u.z * up });

/**
 * One continuous zoom from a single tank to the whole map. Zooming keeps the
 * ground point under the cursor under the cursor, all the way through the
 * animation, including while the tilt changes.
 */
export class StrategicCamera {
  x: number; z: number; y = 0;
  dist: number;
  goal: number;
  w = 1; h = 1;
  /** Which way it looks, clockwise from north, and how much steeper than it usually does from this distance. Both are 0 for whoever plays. */
  turn = 0; lean = 0;
  /** What was asked for. tilt: null for the usual one, which changes with the distance */
  private aim: { turn: number; tilt: number | null } = { turn: 0, tilt: null };
  /** what the eye is lifted by, so that it is not inside a hill */
  private lift = 0;
  private anchor: Anchor | null = null;
  /** The last thing that moved the view was a zoom to a place. At an angle of one's own that takes the middle off the land, and there it stays until the view is moved again, or it would move by itself. */
  private calm = false;
  /** It has been moved along the map since the last frame. */
  private panned = false;
  private glide: { x: number; z: number } | null = null;

  constructor(private heightAt: (x: number, z: number) => number, readonly size: Size) {
    this.x = this.z = size.world / 2;
    this.dist = this.goal = size.farthest;
  }

  get tilt(): number { return clamp(tiltAt(this.dist) + this.lean, lowest(this.dist), HIGH) + this.lift; }
  private get angled(): boolean { return this.turn !== 0 || this.lean !== 0; }
  /** Is it lower or steeper than usual? Who only goes round has the usual tilt, and zooms like anybody who plays. */
  private get own(): boolean { return this.lean !== 0; }
  /** how much it sees, to each side at distance 1 */
  get tan(): number { return TAN; }
  /** 0 = battlefield, 1 = strategic map */
  get strategic(): number { return smoothstep(ICON_FROM, ICON_FULL, this.dist); }
  /** Is this a look at the map as a whole, or on the way there? */
  get overview(): boolean { return this.goal > this.size.overview; }
  get unitsPerPixel(): number { return (2 * TAN * this.dist) / this.h; }
  /** How far it is from the usual angle: 0 = not at all, 1 = clearly. */
  get free(): number { return smoothstep(0, 0.35, Math.abs(this.turn) + Math.abs(this.lean) + this.lift); }

  get pose(): Pose {
    const t = this.tilt, s = Math.sin(t), c = Math.cos(t), sin = Math.sin(this.turn), cos = Math.cos(this.turn), { dist } = this;
    return {
      at: { x: this.x - sin * c * dist, y: this.y + s * dist, z: this.z + cos * c * dist },
      f: { x: sin * c, y: -s, z: -cos * c }, r: { x: cos, y: 0, z: sin }, u: { x: sin * s, y: c, z: -cos * s },
    };
  }

  /** The line of sight through a pixel, as far as it goes while the one through the middle goes 1 unit. */
  private ray(px: number, py: number, pose = this.pose): Vec { return along(pose, ...this.aside(px, py)); }
  /** How far a pixel is to the right of the middle, and how far above it, if the picture is 1 unit away. */
  private aside(px: number, py: number): [side: number, up: number] { return [((px / this.w) * 2 - 1) * TAN * (this.w / this.h), (1 - (py / this.h) * 2) * TAN]; }
  /** Where the line of sight through a pixel meets this height, or a place far out on it if it never does. */
  private onPlane(px: number, py: number, y: number, pose = this.pose): { x: number; z: number } {
    const { at } = pose, d = this.ray(px, py, pose), k = d.y < -0.02 ? (y - at.y) / d.y : AWAY;
    return { x: at.x + d.x * k, z: at.z + d.z * k };
  }

  /** Ground point under a pixel, following the terrain. */
  pick(px: number, py: number): Vec {
    const { world } = this.size, pose = this.pose, land = (p: { x: number; z: number }) => this.heightAt(clamp(p.x, 0, world), clamp(p.z, 0, world));
    if (this.angled) return this.first(this.ray(px, py, pose), pose.at, land);
    let y = this.y, g = this.onPlane(px, py, y, pose);
    for (let i = 0; i < 6; i++) {
      y = land(g);
      g = this.onPlane(px, py, y, pose);
    }
    return { x: g.x, y, z: g.z };
  }
  /** The first land on a line of sight, as from a low angle one hill hides the next. Where there is none it is a place far out. */
  private first(d: Vec, from: Vec, land: (p: Vec) => number): Vec {
    const on = (k: number): Vec => ({ x: from.x + d.x * k, y: from.y + d.y * k, z: from.z + d.z * k }), over = (k: number) => { const p = on(k); return p.y > land(p); };
    let near = 0, far = 0;
    for (let was = false; far < AWAY; near = far, far = far * 1.01 + 2) { const is = over(far); if (was && !is) break; was = is; }
    for (let i = 0; i < 16 && far < AWAY; i++) { const mid = (near + far) / 2; if (over(mid)) near = mid; else far = mid; }
    const p = on(far); return { ...p, y: land(p) };
  }
  /** The place that one means who points at a pixel. From an angle of one's own null, where that shows the sky or land far away. */
  private meant(px: number, py: number): Vec | null { const g = this.pick(px, py), { at } = this.pose; return this.own && Math.hypot(g.x - at.x, g.z - at.z) > this.dist * FAR ? null : g; }

  /** Where a place is in the picture. scale: pixels per unit at that depth */
  project(x: number, y: number, z: number): { x: number; y: number; behind: boolean; scale: number } {
    const { at, f, r, u } = this.pose, dx = x - at.x, dy = y - at.y, dz = z - at.z;
    const far = f.x * dx + f.y * dy + f.z * dz, side = r.x * dx + r.y * dy + r.z * dz, up = u.x * dx + u.y * dy + u.z * dz;
    return { x: (side / (far * TAN * (this.w / this.h)) + 1) * 0.5 * this.w, y: (1 - up / (far * TAN)) * 0.5 * this.h, behind: far <= 1, scale: this.h / (2 * TAN * far) };
  }

  /** factor > 1 zooms out. The place at that pixel stays there. Without one the middle does, and also where nobody means what it shows, see `meant`. */
  zoom(factor: number, px?: number, py?: number): void {
    const { anchor: a } = this;
    if (px === undefined || py === undefined) this.anchor = null;
    else if (!a || Math.hypot(a.sx - px, a.sy - py) > 2 || (this.own && !this.under(a))) {
      const g = this.meant(px, py), [side, up] = this.aside(px, py), far = g ? this.depth(g) : 0;
      this.anchor = g && { sx: px, sy: py, ...g, side, up, sinks: Math.min(LEVEL, this.sinks(up)), far: far / this.dist, near: Math.min(NEAR, far) };
    }
    this.calm = this.anchor !== null;
    this.goal = clamp(this.goal * factor, MIN_DIST, this.size.farthest);
    this.glide = null;
  }
  /** How far away a place is, measured straight ahead. */
  private depth(p: Vec): number { const { at, f } = this.pose; return f.x * (p.x - at.x) + f.y * (p.y - at.y) + f.z * (p.z - at.z); }
  /** How much a line of sight goes down, while the one through the middle goes 1 unit. up: how far above that it is in the picture */
  private sinks(up: number): number { return Math.sin(this.tilt) - up * Math.cos(this.tilt); }
  /** Something else than a zoom has moved the view. */
  private moved(): void { this.anchor = null; this.calm = false; }
  /** Is the place still under its pixel? */
  private under(a: Anchor): boolean { const p = this.project(a.x, a.y, a.z); return Math.hypot(p.x - a.sx, p.y - a.sy) <= 2; }

  pan(dxPixels: number, dyPixels: number): void {
    const k = this.unitsPerPixel, dx = dxPixels * k, dy = (dyPixels * k) / Math.max(0.4, Math.sin(this.tilt)), s = Math.sin(this.turn), c = Math.cos(this.turn);
    this.x += dx * c - dy * s;
    this.z += dx * s + dy * c;
    this.moved(); this.panned = true;
    this.glide = null;
    this.clampFocus();
  }

  /** Goes around the middle of the picture, and up or down, as the pointer moves by so many pixels. */
  orbit(dxPixels: number, dyPixels: number): void {
    const { aim } = this, low = lowest(this.dist);
    aim.turn += dxPixels * SIDE;
    if (dyPixels) aim.tilt = clamp(Math.max(low, aim.tilt ?? tiltAt(this.dist)) + dyPixels * UP, low, HIGH); // and one that only goes round has the usual tilt from any distance
    this.moved();
  }
  /** Back to the usual angle, with north up, by the shortest way round. */
  straighten(): void {
    const round = Math.PI * 2 * Math.round(this.turn / (Math.PI * 2));
    this.turn -= round;
    this.aim = { turn: 0, tilt: null };
    this.moved();
  }

  /** Ease to a place, optionally at another distance. */
  flyTo(x: number, z: number, dist?: number): void {
    this.glide = { x, z }; // which may be nearer to the edge of the map than the view can get. Then it stays as near as it can, whatever becomes of the window
    this.moved();
    if (dist) this.goal = clamp(dist, MIN_DIST, this.size.farthest);
  }
  jump(x: number, z: number, dist: number): void {
    this.x = x; this.z = z; this.dist = this.goal = clamp(dist, MIN_DIST, this.size.farthest);
    this.moved(); this.glide = null;
    this.clampFocus();
    this.y = this.heightAt(this.x, this.z);
  }

  /** Overview and back: from far away dive to the cursor, otherwise pull out to the whole map. */
  toggleOverview(px: number, py: number): void {
    if (this.overview) { const g = this.meant(px, py) ?? this; this.flyTo(g.x, g.z, 330); }
    else { this.straighten(); this.flyTo(this.size.world / 2, this.size.world / 2, this.size.farthest); } // a map has north up
  }

  update(dt: number): void {
    const k = 1 - Math.exp(-dt * 16), rise = this.heightAt(this.x, this.z) - this.y, was = this.dist;
    const zooming = Math.abs(Math.log(this.goal / this.dist)) > 0.0005;
    if (zooming) this.dist = Math.exp(Math.log(this.dist) + (Math.log(this.goal) - Math.log(this.dist)) * (this.glide ? k * 0.45 : k));
    else this.dist = this.goal;
    if (this.glide) {
      const g = k * 0.5;
      this.x += (this.glide.x - this.x) * g;
      this.z += (this.glide.z - this.z) * g;
      if (Math.hypot(this.glide.x - this.x, this.glide.z - this.z) < 1) this.glide = null;
    }
    if (this.aim.tilt !== null) this.lean += tiltAt(was) - tiltAt(this.dist); // an angle that was asked for stays, from any distance
    if (this.panned && this.own) this.moved(); // also when somebody has zoomed since, or that would hold a place while the map goes by under it, and take the middle further off the land with each frame
    this.panned = false;
    const by = this.dist / was, tilt = this.tilt, there = this.swing(dt), { anchor: a } = this;
    // the focus rides on the terrain; the anchor corrects for that too, also after the zoom has ended. From a low angle the eye would have to go far back and
    // forth for that. So it flies straight to the place then, or away from it, and the height is put right when the view is moved
    const { own } = this;
    if (!own || !this.calm) this.y += rise * (1 - Math.exp(-dt * (own ? 2.5 : 6)));
    else if (a) this.back(a, Math.log(by), dt);
    if (this.clear(dt, tilt) && there && !zooming && (own || Math.abs(rise) < 0.02)) this.anchor = null;
  }

  /** Eases to the angle that was asked for, and tells whether it is there. */
  private swing(dt: number): boolean {
    const { aim } = this, to = { turn: aim.turn, lean: aim.tilt === null ? 0 : aim.tilt - tiltAt(this.dist) };
    for (const key of ["turn", "lean"] as const) { const left = to[key] - this[key]; this[key] = Math.abs(left) < 1e-4 ? to[key] : this[key] + left * (1 - Math.exp(-dt * 14)); }
    return this.turn === to.turn && this.lean === to.lean;
  }

  /** Puts an anchored place under its pixel again, and keeps the eye out of the hills. Tells whether the tilt has stayed the same for that. @param was the tilt before */
  private clear(dt: number, was: number): boolean {
    // where a hill has lifted it, it sinks slowly, or not at all when the angle that was asked for comes up to it
    const { lift } = this, low = this.tilt - lift, { world } = this.size;
    this.lift = clamp(Math.min(lift * Math.exp(-dt * 3) - dt * 0.002, was - low), 0, HIGH - low);
    if (!this.angled) this.hold(); // the usual angle is as steep as it needs to be
    else {
      // and where one is in the way it goes up at once, as far as it must
      const from = low + this.lift, room = (t: number) => { this.lift = t - low; this.hold(); const { at } = this.pose; return at.y - CLEAR - this.heightAt(clamp(at.x, 0, world), clamp(at.z, 0, world)); };
      let t = from; while (room(t) < 0 && t < HIGH) t = Math.min(HIGH, t + RAD);
      if (t > from) for (let a = t - RAD, i = 0; i < 12; i++) { const m = (a + t) / 2; if (room(m) < 0) a = m; else t = m; }
      const less = room(t); if (less < 0) this.y -= less; // the land has come up so fast that the middle is deep under it. Then all of it goes up
    }
    return Math.abs(this.lift - lift) < 1e-5;
  }

  /** Moves the focus so that the anchored place is under its pixel again, and no further than the map allows. */
  private hold(): void {
    const { anchor: a, pose, dist } = this;
    if (a && this.own) { // whatever has become of the angle and the distance, or lower where that pixel shows the sky by now
      const d = along(pose, a.side, this.upTo(a)), far = Math.max(a.near, a.far * dist), { f } = pose;
      this.x = a.x - d.x * far + f.x * dist; this.y = a.y - d.y * far + f.y * dist; this.z = a.z - d.z * far + f.z * dist;
    } else if (a) { const g = this.onPlane(a.sx, a.sy, a.y); this.x += a.x - g.x; this.z += a.z - g.z; }
    this.clampFocus();
  }
  /** How far up in the picture the place can be now. */
  private upTo(a: Anchor): number { return Math.min(a.up, (Math.sin(this.tilt) - a.sinks) / Math.cos(this.tilt)); }
  /** While a zoom goes on, the middle comes back to the land, as it does from the usual angle: the eye goes faster for that, or more slowly, but never the other way. @param by how much larger the view has become, as a logarithm */
  private back(a: Anchor, by: number, dt: number): void {
    const rise = (this.heightAt(this.x, this.z) - this.y) * (1 - Math.exp(-dt * 6)), most = Math.abs(by);
    a.far = clamp(a.far + rise / (Math.max(LEVEL / 2, this.sinks(this.upTo(a))) * this.dist), a.far * Math.exp(-0.6 * most), a.far * Math.exp(most * (by > 0 ? 2 / Math.max(1, a.far) : 0.6)));
  }

  /** The nearest place to this one that can be in the middle of the picture from so far away. */
  private inside(x: number, z: number, dist: number): { x: number; z: number } {
    const { world } = this.size, hz = TAN * dist * 0.82, hx = hz * (this.w / this.h);
    const lx = Math.min(world / 2, hx), lz = Math.min(world / 2, hz);
    return { x: clamp(x, lx, world - lx), z: clamp(z, lz, world - lz) };
  }
  private clampFocus(): void { Object.assign(this, this.inside(this.x, this.z, this.dist)); }

  /** Where the lines of sight through the corners of the picture meet the ground, once round. */
  get corners(): { x: number; z: number }[] { return this.cornersAt(this.y); }
  private cornersAt(y: number): { x: number; z: number }[] { const { pose } = this; return [[0, 0], [this.w, 0], [this.w, this.h], [0, this.h]].map(([px, py]) => this.onPlane(px!, py!, y, pose)); }

  /** Rectangle of ground on screen, padded, for culling. sharp: how much nearer things count as, see `Quality` */
  bounds(pad: number, sharp = 1): View {
    const { pose } = this, free = this.free > 0, all = free ? this.cornersAt(0) : this.corners; // from a low angle one looks far into the valleys, down to 0. Only the beds of the lakes are lower
    if (free) all.push(pose.at); // what is tall and near shows over the lower edge
    const xs = all.map((p) => p.x), zs = all.map((p) => p.z), box = { x0: Math.min(...xs) - pad, x1: Math.max(...xs) + pad, z0: Math.min(...zs) - pad, z1: Math.max(...zs) + pad };
    if (!free) return box;
    const { at, f, r: right, u } = pose, up = this.tan, side = up * (this.w / this.h), upR = Math.hypot(1, up), sideR = Math.hypot(1, side);
    return { ...box, free: {
      far: (x, y, z) => Math.hypot(x - at.x, y - at.y, z - at.z) / sharp,
      sees: (x, y, z, r) => {
        const dx = x - at.x, dy = y - at.y, dz = z - at.z, far = f.x * dx + f.y * dy + f.z * dz;
        return far > -r && Math.abs(right.x * dx + right.y * dy + right.z * dz) < far * side + r * sideR && Math.abs(u.x * dx + u.y * dy + u.z * dz) < far * up + r * upR;
      },
    } };
  }
}
