import { CELL } from "./defs.ts";

const COST = [10, 10, 10, 10, 14, 14, 14, 14];
const INF = 0x3fffffff;
/** What it costs extra to step on a cell: nothing, `NEAR` beside an obstacle so that groups do not scrape along walls, and `WALL` where nobody can go. */
const NEAR = 7, WALL = 255;

export interface FlowField {
  goal: number;
  dist: Int32Array;
  version: number;
  used: number;
  /** what the cells cost when the field was begun. It is finished on the same land, also when something has been built since */
  land: Uint8Array;
  /** Every distance up to this one is there, and right. Of what lies further off nothing is known. `INF`: the field is whole */
  upTo: number;
}

/**
 * Ground navigation on a square grid. One flow field per destination, shared
 * by every unit going there, so an order to 200 tanks costs one search. It
 * reaches no further than to the one farthest off that has asked: most units go
 * after somebody close by, and need not know the way from the whole map.
 */
export class Nav {
  /** building id per cell, 0 = none */
  readonly occupied: Int32Array;
  /** cells along an edge */
  readonly cols: number;
  /** the steps to the eight neighbours: straight ones first, and of the others those to the right have an even place */
  private dirs: number[];
  version = 1;
  private land = new Uint8Array(0);
  private landVersion = 0;
  private cache = new Map<number, FlowField>();
  private clock = 0;
  private budget = 0;
  private buckets: number[][] = Array.from({ length: 64 }, () => []);

  constructor(readonly terrain: Uint8Array) {
    const n = terrain.length, C = (this.cols = Math.sqrt(n));
    this.occupied = new Int32Array(n);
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

  /** The way to `goal`. @param from the cell it is asked for. The field may end a little beyond it, and without one it is whole */
  field(goal: number, from = -1): FlowField {
    let f = this.cache.get(goal);
    if (f) {
      f.used = this.clock;
      if (f.version !== this.version && this.budget > 0) {
        this.budget--;
        this.begin(f);
      }
      this.reach(f, from);
      return f;
    }
    if (this.cache.size >= 96) {
      let old: FlowField | undefined;
      for (const g of this.cache.values()) if (!old || g.used < old.used) old = g;
      if (old) this.cache.delete(old.goal);
    }
    f = { goal, dist: new Int32Array(this.terrain.length), version: 0, used: this.clock, land: this.land, upTo: 0 };
    this.begin(f);
    this.reach(f, from);
    this.cache.set(goal, f);
    return f;
  }

  /** The land as it is now. A new one each time: a field that is not whole keeps the one it was begun on. */
  private survey(): Uint8Array {
    if (this.landVersion === this.version) return this.land;
    this.landVersion = this.version;
    const { cols, dirs } = this, n = this.terrain.length, land = (this.land = new Uint8Array(n));
    for (let i = 0; i < n; i++) if (this.blocked(i)) land[i] = WALL;
    for (let i = cols + 1; i < n - cols - 1; i++) {
      if (land[i] === WALL) continue;
      for (const d of dirs) if (land[i + d] === WALL) { land[i] = NEAR; break; }
    }
    return land;
  }

  private begin(f: FlowField): void {
    f.land = this.survey(); f.version = this.version; f.upTo = -1;
    f.dist.fill(INF);
    f.dist[f.goal] = 0;
  }

  /** Dijkstra outwards from the goal with a circular bucket queue (Dial). It goes on from where it stopped, until it has been at `from`. */
  private reach(f: FlowField, from: number): void {
    const { dist, land } = f;
    if (f.upTo >= (from < 0 ? INF : dist[from]!)) return;
    const { cols, dirs } = this, N = dist.length, B = this.buckets, M = B.length;
    for (const b of B) b.length = 0;
    // what has been seen from a cell nearer the goal, but not been at yet
    let live = 0, last = INF;
    if (f.upTo < 0) live = B[0]!.push(f.goal);
    else for (let i = 0; i < N; i++) { const v = dist[i]!; if (v > f.upTo && v < INF) { B[v % M]!.push(i); live++; } }
    for (let d = f.upTo + 1; ; d++) {
      if (!live) { f.upTo = INF; return; }
      if (d > last) { f.upTo = last; return; }
      const b = B[d % M]!;
      while (b.length) {
        const i = b.pop()!;
        live--;
        if (dist[i] !== d) continue;
        const c = i % cols;
        if (c === 0 || c === cols - 1 || i < cols || i >= N - cols) continue;
        for (let k = 0; k < 8; k++) {
          const n = i + dirs[k]!, extra = land[n]!;
          if (extra === WALL) continue;
          if (k >= 4) {
            const dc = k % 2 ? -1 : 1;
            if (land[i + dc] === WALL || land[n - dc] === WALL) continue;
          }
          const nd = d + COST[k]! + extra;
          if (nd < dist[n]!) {
            dist[n] = nd;
            B[nd % M]!.push(n);
            live++;
          }
        }
      }
      // some way further, for those who come behind
      if (last === INF && from >= 0 && dist[from]! <= d) last = Math.ceil(d * 1.3) + 60;
    }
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

  /** For a field that is whole. */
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
