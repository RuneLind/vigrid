import type { Size } from "../sim/defs.ts";

export const FOV = 45;
export const MIN_DIST = 75;
/** Between these distances the view turns from 3D battlefield into strategic map. */
export const ICON_FROM = 620;
export const ICON_FULL = 1000;
/** From here on no models are drawn, only symbols. A click goes by what is drawn. */
export const DRAWN = 1050;

const TAN = Math.tan((FOV * Math.PI) / 360);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const smoothstep = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

/** Camera angle above the horizon: tilted when close, straight down when far. */
export function tiltAt(dist: number): number {
  const k = smoothstep(Math.log(140), Math.log(1900), Math.log(dist));
  return ((50 + 39.5 * k) * Math.PI) / 180;
}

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
  private anchor: { sx: number; sy: number; x: number; y: number; z: number } | null = null;
  private glide: { x: number; z: number } | null = null;

  constructor(private heightAt: (x: number, z: number) => number, readonly size: Size) {
    this.x = this.z = size.world / 2;
    this.dist = this.goal = size.farthest;
  }

  get tilt(): number { return tiltAt(this.dist); }
  /** 0 = battlefield, 1 = strategic map */
  get strategic(): number { return smoothstep(ICON_FROM, ICON_FULL, this.dist); }
  /** Is this a look at the map as a whole, or on the way there? */
  get overview(): boolean { return this.goal > this.size.overview; }
  get unitsPerPixel(): number { return (2 * TAN * this.dist) / this.h; }

  position() {
    const t = this.tilt;
    return { x: this.x, y: this.y + Math.sin(t) * this.dist, z: this.z + Math.cos(t) * this.dist };
  }

  /** Ray through a pixel. The camera always faces north. */
  private ray(px: number, py: number) {
    const nx = (px / this.w) * 2 - 1, ny = 1 - (py / this.h) * 2, t = this.tilt, s = Math.sin(t), c = Math.cos(t);
    const vx = nx * TAN * (this.w / this.h), vy = ny * TAN;
    // forward (0,-s,-c), up (0,c,-s), right (1,0,0)
    return { x: vx, y: -s + vy * c, z: -c - vy * s };
  }

  private onPlane(px: number, py: number, y: number): { x: number; z: number } {
    const p = this.position(), r = this.ray(px, py), k = r.y < -0.02 ? (y - p.y) / r.y : 1e4;
    return { x: p.x + r.x * k, z: p.z + r.z * k };
  }

  /** Ground point under a pixel, following the terrain. */
  pick(px: number, py: number): { x: number; y: number; z: number } {
    const { world } = this.size;
    let y = this.y, g = this.onPlane(px, py, y);
    for (let i = 0; i < 6; i++) {
      y = this.heightAt(clamp(g.x, 0, world), clamp(g.z, 0, world));
      g = this.onPlane(px, py, y);
    }
    return { x: g.x, y, z: g.z };
  }

  project(x: number, y: number, z: number): { x: number; y: number; behind: boolean; /** pixels per unit at that depth */ scale: number } {
    const p = this.position(), t = this.tilt, s = Math.sin(t), c = Math.cos(t);
    const dx = x - p.x, dy = y - p.y, dz = z - p.z;
    const f = -s * dy - c * dz, u = c * dy - s * dz;
    return { x: (dx / (f * TAN * (this.w / this.h)) + 1) * 0.5 * this.w, y: (1 - u / (f * TAN)) * 0.5 * this.h, behind: f <= 1, scale: this.h / (2 * TAN * f) };
  }

  /** factor > 1 zooms out. */
  zoom(factor: number, px: number, py: number): void {
    const a = this.anchor;
    if (!a || Math.hypot(a.sx - px, a.sy - py) > 2) this.anchor = { sx: px, sy: py, ...this.pick(px, py) };
    this.goal = clamp(this.goal * factor, MIN_DIST, this.size.farthest);
    this.glide = null;
  }

  pan(dxPixels: number, dyPixels: number): void {
    const k = this.unitsPerPixel;
    this.x += dxPixels * k;
    this.z += (dyPixels * k) / Math.sin(this.tilt);
    this.anchor = null;
    this.glide = null;
    this.clampFocus();
  }

  /** Ease to a place, optionally at another distance. */
  flyTo(x: number, z: number, dist?: number): void {
    this.glide = { x, z };
    this.anchor = null;
    if (dist) this.goal = clamp(dist, MIN_DIST, this.size.farthest);
  }
  jump(x: number, z: number, dist: number): void {
    this.x = x; this.z = z; this.dist = this.goal = clamp(dist, MIN_DIST, this.size.farthest);
    this.anchor = this.glide = null;
    this.clampFocus();
    this.y = this.heightAt(this.x, this.z);
  }

  /** Overview and back: from far away dive to the cursor, otherwise pull out to the whole map. */
  toggleOverview(px: number, py: number): void {
    if (this.overview) { const g = this.pick(px, py); this.flyTo(g.x, g.z, 330); }
    else this.flyTo(this.size.world / 2, this.size.world / 2, this.size.farthest);
  }

  update(dt: number): void {
    const k = 1 - Math.exp(-dt * 16), rise = this.heightAt(this.x, this.z) - this.y;
    const zooming = Math.abs(Math.log(this.goal / this.dist)) > 0.0005;
    if (zooming) this.dist = Math.exp(Math.log(this.dist) + (Math.log(this.goal) - Math.log(this.dist)) * (this.glide ? k * 0.45 : k));
    else this.dist = this.goal;
    if (this.glide) {
      const g = k * 0.5;
      this.x += (this.glide.x - this.x) * g;
      this.z += (this.glide.z - this.z) * g;
      if (Math.hypot(this.glide.x - this.x, this.glide.z - this.z) < 1) this.glide = null;
    }
    // the focus rides on the terrain; the anchor corrects for that too, also after the zoom has ended
    this.y += rise * (1 - Math.exp(-dt * 6));
    if (this.anchor) {
      this.holdAnchor();
      if (!zooming && Math.abs(rise) < 0.02) this.anchor = null;
    }
    this.clampFocus();
  }

  /** Move the focus so the anchored ground point sits under the same pixel again. */
  private holdAnchor(): void {
    const a = this.anchor!, g = this.onPlane(a.sx, a.sy, a.y);
    this.x += a.x - g.x;
    this.z += a.z - g.z;
  }

  private clampFocus(): void {
    const { world } = this.size, hz = TAN * this.dist * 0.82, hx = hz * (this.w / this.h);
    const lx = Math.min(world / 2, hx), lz = Math.min(world / 2, hz);
    this.x = clamp(this.x, lx, world - lx);
    this.z = clamp(this.z, lz, world - lz);
  }

  /** Rectangle of ground on screen, padded, for culling. */
  bounds(pad: number) {
    const a = this.onPlane(0, 0, this.y), b = this.onPlane(this.w, 0, this.y), c = this.onPlane(0, this.h, this.y), d = this.onPlane(this.w, this.h, this.y);
    return { x0: Math.min(a.x, c.x) - pad, x1: Math.max(b.x, d.x) + pad, z0: Math.min(a.z, b.z) - pad, z1: Math.max(c.z, d.z) + pad };
  }
}
