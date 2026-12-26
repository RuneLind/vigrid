/**
 * drawing.bin: what it takes to draw a match again. The writer is first, the reader below it.
 *
 * The file is a row of blocks: a byte for the kind, four bytes for the length (the lowest first), and then so
 * many bytes. A recording that was cut off ends in a block that is not all there, and the reader leaves it out.
 *
 *   1 head     JSON, see `Head`. A type of unit is written as its number in `types`
 *   2 land     the heights in 1/64: each as the difference from left + above - above left. Then a bit per cell for
 *              `blocked` and for `water`
 *   3 sample   every 5 ticks: how all units and wrecks are. Units: who is gone, who is new, and then for each unit in
 *              the order they came the numbers of `SLOTS` that changed since the last sample, as the difference.
 *              Wrecks: who is new, whose metal changed, who is gone
 *   4 events   what a tick brought: the shells, missiles and bombs that landed in it, and `sim.fx`
 *
 * Numbers are as in `bytes.ts`. Places are in 1/8 unit, angles in 1/1024 of a turn, hit points are rounded up, how
 * far something is built is in 1/1000 rounded down, metal in 1/10, sizes of explosions in 1/100, times in ms.
 *
 * What the renderer reads and is not here can be worked out: how things are between two samples (a straight line),
 * speed (from the places), and the fog (from where the units are, with `types` in the log). What a side
 * remembers of the enemy's buildings, and what is in store, stands in the log.
 */
import { CELL, DEF_IDS, type DefId } from "../sim/defs.ts";
import type { GameMap } from "../sim/map.ts";
import type { Fx, Order, Projectile, Sim, Unit, Wreck } from "../sim/sim.ts";
import { In, Out, type Trail } from "./bytes.ts";

export const FORMAT = 1;
/** Ticks from one sample to the next. */
export const EVERY = 5;
const HEAD = 1, LAND = 2, SAMPLE = 3, EVENTS = 4;
const PLACE = 8, TURN = 1024, PART = 1000, METAL = 10, BIG = 100, UP = 64;

export interface Head { format: number; seed: number; /** edge of the map in units */ world: number; /** heights along an edge, but for the last */ grid: number; /** edge of a cell in units, and cells along an edge of the map */ cell: number; cols: number; spots: GameMap["spots"]; starts: GameMap["starts"]; types: DefId[] }

const ORDERS = ["move", "attackMove", "patrol", "attack", "guard", "repair", "overcharge", "reclaim", "build"] as const;
const JOBS = [null, "site", "repair", "factory", "reclaim"] as const;
const SHOTS = ["laser", "shell", "arty", "missile", "bomb"] as const;

/** The numbers kept of a unit. What changes most stands first, and then what changed takes one byte to tell. */
const SLOTS = ["x", "z", "heading", "turret", "y", "hp", "progress", "makingProgress", "target", "lastHit", "job", "jobId", "making", "type", "repeat", "rally", "rallyX", "rallyZ"] as const;
type Slots = Record<(typeof SLOTS)[number], number>;
const N = SLOTS.length, HEADING = 2, TURRET = 3;
/** Bits after those of the slots: these lists changed, and follow whole. */
const ORDERED = 1 << N, QUEUED = 1 << (N + 1);

const place = (v: number) => Math.round(v * PLACE);
const angle = (v: number) => Math.round((v / (Math.PI * 2)) * TURN) & (TURN - 1);
/** Only what is finished counts as whole. */
const part = (v: number) => (v >= 1 ? PART : Math.floor(v * PART));

// ----------------------------------------------------------------------- write

interface Known { now: Int32Array; orders: number[]; queue: number[]; seen: number }
const same = (a: number[], b: number[]) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

/** A shell, missile or bomb on its way. */
interface Flying { p: Projectile; tick: number; at: number }

export class DrawingWriter {
  private out = new Out();
  private units = new Map<number, Known>();
  private wrecks = new Map<number, { metal: number; seen: number }>();
  private flying: Flying[] = [];
  private types = new Map(DEF_IDS.map((id, i) => [id, i]));
  private round = 0;
  /** the last of `sim.fx` that is written: whoever draws the match empties the list when it likes */
  private lastFx: Fx | undefined;
  private slots = new Int32Array(N);
  private list: number[] = [];

  constructor(private sim: Sim, private to: Trail) {
    const { map } = sim, { spots, starts, size } = map, head: Head = { format: FORMAT, seed: map.seed, world: size.world, grid: size.grid, cell: CELL, cols: size.cols, spots, starts, types: DEF_IDS };
    this.block(HEAD, new TextEncoder().encode(JSON.stringify(head)));
    const { out } = this, W = size.grid + 1, h = Int32Array.from(map.heights, (v) => Math.round(v * UP));
    for (let i = 0; i < h.length; i++) out.s(h[i]! - (i % W ? h[i - 1]! : 0) - (i >= W ? h[i - W]! : 0) + (i % W && i >= W ? h[i - W - 1]! : 0));
    for (const cells of [map.blocked, map.water]) for (let i = 0; i < cells.length; i += 4) out.u(cells[i]! | (cells[i + 1]! << 1) | (cells[i + 2]! << 2) | (cells[i + 3]! << 3));
    this.block(LAND, out.take());
  }

  private block(kind: number, b: Uint8Array): void {
    const n = b.length;
    this.to.add(Uint8Array.of(kind, n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24));
    this.to.add(b);
  }

  sample(): void {
    const { sim, out, units, wrecks, slots } = this, round = ++this.round, gone: number[] = [], fresh: Unit[] = [];
    out.u(sim.tick);
    for (const u of sim.units) { const k = units.get(u.id); if (k) k.seen = round; else fresh.push(u); }
    for (const [id, k] of units) if (k.seen !== round) { gone.push(id); units.delete(id); }
    out.u(gone.length); for (const id of gone) out.u(id);
    out.u(fresh.length); for (const u of fresh) { out.u(u.id); out.u(u.owner); units.set(u.id, { now: new Int32Array(N), orders: [], queue: [], seen: round }); }
    for (const u of sim.units) {
      const k = units.get(u.id)!, { now } = k;
      this.read(u);
      let mask = 0;
      for (let i = 0; i < N; i++) if (slots[i] !== now[i]) mask |= 1 << i;
      const orders = this.listed(u, k.orders), queue = this.queued(u, k.queue);
      if (orders) { mask |= ORDERED; k.orders = orders; }
      if (queue) { mask |= QUEUED; k.queue = queue; }
      out.u(mask);
      if (!mask) continue;
      for (let i = 0; i < N; i++) {
        if (!(mask & (1 << i))) continue;
        const d = slots[i]! - now[i]!;
        out.s(i === HEADING || i === TURRET ? ((d + TURN * 1.5) & (TURN - 1)) - TURN / 2 : d); // the short way round
        now[i] = slots[i]!;
      }
      for (const l of [orders, queue]) if (l) { out.u(l.length); for (const v of l) out.s(v); }
    }
    const added: Wreck[] = [], changed: number[] = [], cleared: number[] = [];
    for (const w of sim.wrecks.values()) {
      const k = wrecks.get(w.id), metal = Math.round(w.metal * METAL);
      if (!k) { added.push(w); wrecks.set(w.id, { metal, seen: round }); continue; }
      k.seen = round;
      if (k.metal !== metal) { k.metal = metal; changed.push(w.id, metal); }
    }
    for (const [id, k] of wrecks) if (k.seen !== round) { cleared.push(id); wrecks.delete(id); }
    out.u(added.length);
    for (const w of added) { for (const v of [w.id, this.types.get(w.def.id)!, place(w.x), place(w.z), angle(w.heading), Math.round(w.metal * METAL), Math.round(w.full * METAL)]) out.u(v); }
    for (const l of [changed, cleared]) { out.u(l.length); for (const v of l) out.u(v); }
    this.block(SAMPLE, out.take());
  }

  private read(u: Unit): void {
    const s = this.slots, { making, job, rally } = u;
    s[0] = place(u.x); s[1] = place(u.z); s[2] = angle(u.heading); s[3] = angle(u.turret); s[4] = place(u.y);
    s[5] = Math.ceil(u.hp); s[6] = part(u.progress); s[7] = making ? part(making.progress) : 0; s[8] = u.target; s[9] = u.lastHit;
    s[10] = job ? JOBS.indexOf(job.kind) : 0; s[11] = job ? job.id : 0; s[12] = making ? this.types.get(making.def)! + 1 : 0; s[13] = this.types.get(u.def.id)!;
    s[14] = +u.repeat; s[15] = +!!rally; s[16] = rally ? place(rally.x) : 0; s[17] = rally ? place(rally.z) : 0;
  }
  /** The orders as numbers: for each its kind, and then its place and the goal of its group, or its target, or the building, its place and its site. None when they are as they were. */
  private listed(u: Unit, was: number[]): number[] | null {
    const l = this.list;
    l.length = 0;
    for (const o of u.orders) {
      l.push(ORDERS.indexOf(o.t));
      if ("target" in o) l.push(o.target);
      else if (o.t === "build") l.push(this.types.get(o.def)!, place(o.x), place(o.z), o.site ?? 0);
      else l.push(place(o.x), place(o.z), place(o.fx ?? o.x), place(o.fz ?? o.z));
    }
    return same(l, was) ? null : l.slice();
  }
  private queued(u: Unit, was: number[]): number[] | null {
    const l = this.list;
    l.length = 0;
    for (const q of u.queue) l.push(this.types.get(q.def)!, q.n);
    return same(l, was) ? null : l.slice();
  }

  fired(p: Projectile, at: Unit): void { this.flying.push({ p, tick: this.sim.tick, at: at.id }); }

  /** Call after every step. `all`: also what has not landed, because the recording ends here. */
  events(all = false): void {
    const { sim, out } = this, landed = this.flying.filter((f) => all || f.p.dead);
    let from = sim.fx.length;
    while (from > 0 && sim.fx[from - 1] !== this.lastFx) from--;
    const count = sim.fx.length - from;
    if (count) this.lastFx = sim.fx[sim.fx.length - 1];
    if (!landed.length && !count) return;
    if (landed.length) this.flying = all ? [] : this.flying.filter((f) => !f.p.dead);
    out.u(sim.tick);
    out.u(landed.length);
    for (const { p, tick, at } of landed) {
      out.u(sim.tick - tick); out.u(+p.dead); out.u(SHOTS.indexOf(p.kind)); out.u(p.owner); out.u(p.by.id); out.u(at); out.u(Math.round(p.damage));
      out.u(Math.round((p.kind === "missile" ? p.t : p.dur) * 1000));
      for (const v of [p.sx, p.sy, p.sz, p.tx, p.ty, p.tz]) out.s(place(v));
    }
    out.u(count);
    for (let i = from; i < sim.fx.length; i++) {
      const f = sim.fx[i]!;
      if (f.k === "beam") { out.u(0); out.u(f.by); out.u(f.owner); for (const v of [f.x0, f.y0, f.z0, f.x1, f.y1, f.z1]) out.s(place(v)); out.u(Math.round(f.big * BIG)); }
      else if (f.k === "muzzle") { out.u(1); out.u(f.by); out.u(SHOTS.indexOf(f.kind)); for (const v of [f.x, f.y, f.z]) out.s(place(v)); out.u(Math.round(f.big * BIG)); }
      else if (f.k === "boom") { out.u(2); out.u((f.owner ?? -1) + 1); for (const v of [f.x, f.y, f.z]) out.s(place(v)); out.u(Math.round(f.big * BIG)); }
      else { out.u(3); out.u(f.owner); out.u(this.types.get(f.def)!); out.s(place(f.x)); out.s(place(f.z)); }
    }
    this.block(EVENTS, out.take());
  }
}

// ------------------------------------------------------------------------ read

export interface DrawnUnit {
  id: number; owner: number; type: DefId;
  x: number; z: number; y: number; heading: number; turret: number; hp: number; progress: number; lastHit: number; target: number;
  job: Unit["job"]; making: Unit["making"]; repeat: boolean; rally: Unit["rally"]; orders: Order[]; queue: Unit["queue"];
}
export interface DrawnWreck { id: number; type: DefId; x: number; z: number; heading: number; metal: number; full: number }
/** A shell, missile or bomb. `seconds`: how long it flies. `landed` is false for one still in the air when the recording ended. A missile turns after its target on the way, and `to` is where it was going at the end. */
export interface DrawnShot { fired: number; ended: number; landed: boolean; kind: Projectile["kind"]; owner: number; by: number; target: number; damage: number; seconds: number; from: [number, number, number]; to: [number, number, number] }
export type Drawn =
  | { k: "land"; head: Head; heights: Float32Array; blocked: Uint8Array; water: Uint8Array }
  | { k: "sample"; tick: number; units: DrawnUnit[]; wrecks: DrawnWreck[] }
  | { k: "events"; tick: number; shots: DrawnShot[]; fx: Fx[] };

/** Goes through a drawing.bin from the start, as far as it is whole. Every sample has all units and wrecks, in objects of its own. */
export function* readDrawing(b: Uint8Array): Generator<Drawn, void> {
  let head: Head | undefined;
  const units = new Map<number, { owner: number; now: Int32Array; orders: number[]; queue: number[] }>(), wrecks = new Map<number, DrawnWreck>();
  for (let at = 0; at + 5 <= b.length; ) {
    const kind = b[at]!, n = (b[at + 1]! | (b[at + 2]! << 8) | (b[at + 3]! << 16) | (b[at + 4]! << 24)) >>> 0, body = b.subarray(at + 5, at + 5 + n), i = new In(body);
    if (body.length < n) return;
    at += 5 + n;
    if (kind === HEAD) {
      head = JSON.parse(new TextDecoder().decode(body)) as Head;
      if (head.format !== FORMAT) throw new Error(`this recording has format ${head.format}, and only ${FORMAT} can be read here`);
      continue;
    }
    if (!head) throw new Error("this is not a drawing of a match");
    const type = (k: number) => head!.types[k]!, spot = () => [i.s() / PLACE, i.s() / PLACE, i.s() / PLACE] as [number, number, number], turn = (v: number) => (v / TURN) * Math.PI * 2;
    if (kind === LAND) {
      const W = head.grid + 1, h = new Int32Array(W * W), cells = head.cols ** 2;
      for (let k = 0; k < h.length; k++) h[k] = i.s() + (k % W ? h[k - 1]! : 0) + (k >= W ? h[k - W]! : 0) - (k % W && k >= W ? h[k - W - 1]! : 0);
      const bits = () => { const out = new Uint8Array(cells); for (let k = 0; k < cells; k += 4) { const v = i.u(); for (let j = 0; j < 4; j++) out[k + j] = (v >> j) & 1; } return out; };
      yield { k: "land", head, heights: Float32Array.from(h, (v) => v / UP), blocked: bits(), water: bits() };
    } else if (kind === SAMPLE) {
      const tick = i.u();
      for (let k = i.u(); k > 0; k--) units.delete(i.u());
      for (let k = i.u(); k > 0; k--) { const id = i.u(); units.set(id, { owner: i.u(), now: new Int32Array(N), orders: [], queue: [] }); }
      const list = () => Array.from({ length: i.u() }, () => i.s()), out: DrawnUnit[] = [];
      for (const [id, u] of units) {
        const mask = i.u();
        for (let s = 0; s < N; s++) if (mask & (1 << s)) { u.now[s]! += i.s(); if (s === HEADING || s === TURRET) u.now[s]! &= TURN - 1; }
        if (mask & ORDERED) u.orders = list();
        if (mask & QUEUED) u.queue = list();
        const s = Object.fromEntries(SLOTS.map((name, k) => [name, u.now[k]!])) as Slots;
        out.push({
          id, owner: u.owner, type: type(s.type), x: s.x / PLACE, z: s.z / PLACE, y: s.y / PLACE, heading: turn(s.heading), turret: turn(s.turret), hp: s.hp, progress: s.progress / PART, lastHit: s.lastHit, target: s.target,
          job: s.job ? { kind: JOBS[s.job]!, id: s.jobId } : null, making: s.making ? { def: type(s.making - 1), progress: s.makingProgress / PART } : null, repeat: !!s.repeat, rally: s.rally ? { x: s.rallyX / PLACE, z: s.rallyZ / PLACE } : null,
          orders: ordersOf(u.orders, type), queue: u.queue.flatMap((v, k) => (k % 2 ? [] : [{ def: type(v), n: u.queue[k + 1]! }])),
        });
      }
      for (let k = i.u(); k > 0; k--) { const id = i.u(); wrecks.set(id, { id, type: type(i.u()), x: i.u() / PLACE, z: i.u() / PLACE, heading: turn(i.u()), metal: i.u() / METAL, full: i.u() / METAL }); }
      for (let k = i.u(); k > 0; k -= 2) wrecks.get(i.u())!.metal = i.u() / METAL;
      for (let k = i.u(); k > 0; k--) wrecks.delete(i.u());
      yield { k: "sample", tick, units: out, wrecks: [...wrecks.values()].map((w) => ({ ...w })) };
    } else if (kind === EVENTS) {
      const tick = i.u();
      const shots = Array.from({ length: i.u() }, (): DrawnShot => ({ fired: tick - i.u(), ended: tick, landed: !!i.u(), kind: SHOTS[i.u()] as Projectile["kind"], owner: i.u(), by: i.u(), target: i.u(), damage: i.u(), seconds: i.u() / 1000, from: spot(), to: spot() }));
      const fx = Array.from({ length: i.u() }, (): Fx => {
        const k = i.u(), who = i.u();
        if (k === 0) { const owner = i.u(), [x0, y0, z0] = spot(), [x1, y1, z1] = spot(); return { k: "beam", by: who, owner, x0, y0, z0, x1, y1, z1, big: i.u() / BIG }; }
        if (k === 3) return { k: "done", owner: who, def: type(i.u()), x: i.s() / PLACE, z: i.s() / PLACE };
        const shot = k === 1 ? SHOTS[i.u()]! : null, [x, y, z] = spot(), big = i.u() / BIG;
        return shot ? { k: "muzzle", by: who, kind: shot, x, y, z, big } : { k: "boom", x, y, z, big, ...(who && { owner: who - 1 }) };
      });
      yield { k: "events", tick, shots, fx };
    }
  }
}

function ordersOf(l: number[], type: (k: number) => DefId): Order[] {
  const out: Order[] = [];
  for (let i = 0; i < l.length; ) {
    const t = ORDERS[l[i++]!]!, at = () => l[i++]! / PLACE;
    if (t === "build") { const def = type(l[i++]!), x = at(), z = at(), site = l[i++]!; out.push({ t, def, x, z, ...(site && { site }) }); }
    else if (t === "move" || t === "attackMove" || t === "patrol") out.push({ t, x: at(), z: at(), fx: at(), fz: at() });
    else out.push({ t, target: l[i++]! });
  }
  return out;
}
