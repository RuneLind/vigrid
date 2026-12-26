import { CELL } from "./defs.ts";

const COST = [10, 10, 10, 10, 14, 14, 14, 14];
const INF = 0x3fffffff;

export interface FlowField {
  goal: number;
  dist: Int32Array;
  version: number;
  used: number;
}

/**
 * Ground navigation on a square grid. One flow field per destination, shared
 * by every unit going there, so an order to 200 tanks costs one search.
 */
export class Nav {
  /** building id per cell, 0 = none */
  readonly occupied: Int32Array;
  /** cells along an edge */
  readonly cols: number;
  /** the steps to the eight neighbours: straight ones first, and of the others those to the right have an even place */
  private dirs: number[];
  version = 1;
  private pad: Uint8Array;
  private padVersion = 0;
  private cache = new Map<number, FlowField>();
  private clock = 0;
  private budget = 0;
  private buckets: number[][] = Array.from({ length: 64 }, () => []);

  constructor(readonly terrain: Uint8Array) {
    const n = terrain.length, C = (this.cols = Math.sqrt(n));
    this.occupied = new Int32Array(n);
    this.pad = new Uint8Array(n);
    this.dirs = [1, -1, C, -C, C + 1, C - 1, -C + 1, -C - 1];
  }

  cell(x: number, z: number): number {
    const { cols } = this;
    const c = Math.min(cols - 1, Math.max(0, Math.floor(x / CELL)));
    const r = Math.min(cols - 1, Math.max(0, Math.floor(z / CELL)));
    return r * cols + c;
  }
  center(i: number): { x: number; z: number } {
    const { cols } = this;
    return { x: ((i % cols) + 0.5) * CELL, z: (Math.floor(i / cols) + 0.5) * CELL };
  }

  blocked(i: number): boolean {
    return this.terrain[i] !== 0 || this.occupied[i] !== 0;
  }
  blockedAt(x: number, z: number): boolean {
    return this.blocked(this.cell(x, z));
  }

  /** Call once per tick: limits how many outdated fields are rebuilt in it. */
  beginTick(rebuilds = 3): void {
    this.clock++;
    this.budget = rebuilds;
  }

  setOccupied(cells: number[], id: number): void {
    for (const c of cells) this.occupied[c] = id;
    this.version++;
  }

  /** Nearest free cell by ring search, or -1. */
  nearestFree(x: number, z: number, maxRing = 14): number {
    const { cols } = this, start = this.cell(x, z);
    if (!this.blocked(start)) return start;
    const c0 = start % cols, r0 = Math.floor(start / cols);
    for (let ring = 1; ring <= maxRing; ring++) {
      let best = -1, bestD = Infinity;
      for (let dr = -ring; dr <= ring; dr++)
        for (let dc = -ring; dc <= ring; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== ring) continue;
          const c = c0 + dc, r = r0 + dr;
          if (c < 0 || r < 0 || c >= cols || r >= cols) continue;
          const i = r * cols + c;
          if (this.blocked(i)) continue;
          const d = ((c + 0.5) * CELL - x) ** 2 + ((r + 0.5) * CELL - z) ** 2;
          if (d < bestD) { bestD = d; best = i; }
        }
      if (best >= 0) return best;
    }
    return -1;
  }

  field(goal: number): FlowField {
    let f = this.cache.get(goal);
    if (f) {
      f.used = this.clock;
      if (f.version !== this.version && this.budget > 0) {
        this.budget--;
        this.solve(f);
      }
      return f;
    }
    if (this.cache.size >= 96) {
      let old: FlowField | undefined;
      for (const g of this.cache.values()) if (!old || g.used < old.used) old = g;
      if (old) this.cache.delete(old.goal);
    }
    f = { goal, dist: new Int32Array(this.terrain.length), version: 0, used: this.clock };
    this.solve(f);
    this.cache.set(goal, f);
    return f;
  }

  /** Extra cost next to obstacles, so groups do not scrape along walls. */
  private refreshPad(): void {
    if (this.padVersion === this.version) return;
    this.padVersion = this.version;
    this.pad.fill(0);
    const { cols, dirs } = this;
    for (let i = cols + 1; i < this.pad.length - cols - 1; i++) {
      if (this.blocked(i)) continue;
      for (const d of dirs) if (this.blocked(i + d)) { this.pad[i] = 7; break; }
    }
  }

  /** Dijkstra outwards from the goal with a circular bucket queue (Dial). */
  private solve(f: FlowField): void {
    this.refreshPad();
    const { cols, dirs, pad } = this, { dist } = f, N = dist.length, B = this.buckets, M = B.length;
    dist.fill(INF);
    for (const b of B) b.length = 0;
    dist[f.goal] = 0;
    B[0]!.push(f.goal);
    let live = 1;
    for (let d = 0; live > 0; d++) {
      const b = B[d % M]!;
      while (b.length) {
        const i = b.pop()!;
        live--;
        if (dist[i] !== d) continue;
        const c = i % cols;
        if (c === 0 || c === cols - 1 || i < cols || i >= N - cols) continue;
        for (let k = 0; k < 8; k++) {
          const n = i + dirs[k]!;
          if (this.blocked(n)) continue;
          if (k >= 4) {
            const dc = k % 2 ? -1 : 1;
            if (this.blocked(i + dc) || this.blocked(n - dc)) continue;
          }
          const nd = d + COST[k]! + pad[n]!;
          if (nd < dist[n]!) {
            dist[n] = nd;
            B[nd % M]!.push(n);
            live++;
          }
        }
      }
    }
    f.version = this.version;
  }

  /** Straight line free of obstacles? Samples every half cell. */
  clear(x0: number, z0: number, x1: number, z1: number): boolean {
    const d = Math.hypot(x1 - x0, z1 - z0), n = Math.ceil(d / (CELL / 2));
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      if (this.blockedAt(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)) return false;
    }
    return true;
  }

  reachable(f: FlowField, x: number, z: number): boolean {
    return f.dist[this.cell(x, z)]! < INF;
  }

  /** Next cell on the way down the field, or the same cell at its bottom and on the rim. */
  down(f: FlowField, i: number): number {
    const { cols, dirs } = this, c = i % cols, N = f.dist.length;
    let next = i, nd = f.dist[i]!;
    if (c === 0 || c === cols - 1 || i < cols || i >= N - cols) return i;
    for (let k = 0; k < 8; k++) {
      const n = i + dirs[k]!;
      if (f.dist[n]! >= nd) continue;
      if (k >= 4) {
        const dc = k % 2 ? -1 : 1;
        if (this.blocked(i + dc) || this.blocked(n - dc)) continue;
      }
      nd = f.dist[n]!;
      next = n;
    }
    return next;
  }

  /** Point to steer at: the farthest cell down the field that is in plain sight. `left`: how far it is from there to the goal, a little more along walls. */
  waypoint(f: FlowField, x: number, z: number): { x: number; z: number; left: number } | null {
    let i = this.cell(x, z);
    if (f.dist[i]! >= INF) return null;
    let best = i;
    for (let step = 0; step < 9; step++) {
      const next = this.down(f, i);
      if (next === i) break;
      i = next;
      const p = this.center(i);
      if (step > 0 && !this.clear(x, z, p.x, p.z)) break;
      best = i;
    }
    return { ...this.center(best), left: (f.dist[best]! / COST[0]!) * CELL };
  }
}
