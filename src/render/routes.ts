import { CELL, DEFS, wasOnce, type DefId } from "../sim/defs.ts";
import { Nav } from "../sim/nav.ts";
import { MAX_ORDERS, REACH, backOff, type Order, type Sim, type Unit } from "../sim/sim.ts";

type Spot = { x: number; z: number };
/** What the player knows of the thing an order is about. */
type Known = Spot & { r: number; detected: boolean };
/** Where a unit goes for it, and how near. `clear`: only until it is this far from there. */
type Aim = { to: Spot; reach: number; clear?: { at: Spot; d: number } };
type Walk = Extract<Order, { t: "move" | "attackMove" | "patrol" }>;
/** The way from one stop to the next. */
export interface Leg {
  /** x, z pairs at most `STEP` apart */
  pts: number[];
  t: Order["t"];
  /** not ordered yet: this is what the next click would add */
  next: boolean;
  /** false = no way there, and `pts` is just the straight line */
  ok: boolean;
  /** height of the aircraft this leg starts at, 0 for a leg on the ground */
  lift: number;
}
export interface Stop extends Spot { /** place in the queue from 1, or 0 for a factory's rally point */ n: number; t: Order["t"]; def?: DefId; /** the building is already standing or going up */ begun: boolean; next: boolean; ok: boolean; /** every place where some of them stand while they work on it or shoot at it */ stands: Spot[] }
export interface Plan { legs: Leg[]; stops: Stop[] }

const STEP = 8;
/** Units closer together than this set off as one group. */
const CLUMP = 72;
/** A unit rolls on a little after it has come within reach. */
const BRAKE = 3;
/** No more than this many legs at once. More is a tangle, and takes time to draw. */
const MAX_LEGS = 160;
/** Radius of something that is only a dot on the radar: that of a tank, whatever it is. */
const DOT = DEFS.tank.radius;
const NONE: Plan = { legs: [], stops: [] };
const d2 = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

/** Split into clumps. Two of them within `gap` of each other always share one. */
function clumps<T>(all: T[], at: (t: T) => Spot, gap: number): T[][] {
  const grid = new Map<number, T[]>(), out: T[][] = [];
  for (const t of all) {
    const p = at(t), k = Math.floor(p.x / gap) * 4096 + Math.floor(p.z / gap), g = grid.get(k);
    if (g) g.push(t); else grid.set(k, [t]);
  }
  for (const first of [...grid.keys()]) {
    if (!grid.has(first)) continue;
    const clump: T[] = [], open = [first];
    while (open.length) {
      const k = open.pop()!, g = grid.get(k);
      if (!g) continue;
      grid.delete(k);
      clump.push(...g);
      for (const dx of [-4096, 0, 4096]) for (const dz of [-1, 0, 1]) if (grid.has(k + dx + dz)) open.push(k + dx + dz);
    }
    out.push(clump);
  }
  return out;
}
/** The member closest to the middle, so the answer is a place somebody really is or goes. */
function middle<T>(all: T[], at: (t: T) => Spot): Spot {
  let x = 0, z = 0, best = at(all[0]!), bd = Infinity;
  for (const t of all) { const p = at(t); x += p.x / all.length; z += p.z / all.length; }
  for (const t of all) { const p = at(t), d = Math.hypot(p.x - x, p.z - z); if (d < bd) { bd = d; best = p; } }
  return { x: best.x, z: best.z };
}

/**
 * Works out the way selected units will take, for the player to look at.
 *
 * It never asks `sim.nav`: that would change which flow fields the match keeps,
 * and with them the match. It would also know buildings the player has not
 * found. This one has its own `Nav` with the terrain and the known buildings.
 */
export class Routes {
  readonly nav: Nav;
  /** milliseconds one call may spend on new ways; the rest follow in the next frames */
  budget = 3;
  private ids = "";
  private ways = new Map<string, { pts: number[]; ok: boolean; version: number; used: number }>();
  /** the last way drawn in each place, shown until its replacement is ready */
  private shown = new Map<string, { pts: number[]; ok: boolean }>();
  private calls = 0;

  constructor(private sim: Sim) { this.nav = new Nav(sim.map.blocked); }

  /**
   * @param next what the next click would order, drawn after everything queued
   * @param all every queued order, or only the current one
   */
  plan(viewer: number, units: Unit[], next: Order[], all: boolean): Plan {
    const { sim } = this;
    if (viewer < 0 || !units.length) return NONE;
    this.calls++;
    this.known(viewer);
    this.nav.beginTick(Infinity); // an outdated field would be drawn as if it were right; `budget` keeps the time down
    const until = performance.now() + this.budget, legs: Leg[] = [], stops: Stop[] = [], drawn = new Map<string, Leg>(), marked = new Map<string, Stop>();
    const chains = new Map<Unit, Order[]>(), mobile = units.filter((u) => u.def.cls !== "building");
    for (const u of units) if (u.rally) chains.set(u, [{ t: "move", ...u.rally }]);
    for (const u of mobile) chains.set(u, all ? [...u.orders] : u.orders.slice(0, 1));
    if (all && mobile.length) for (const o of next) {
      const share = sim.share(viewer, mobile, o, true, []); // no slots: the band leads to the middle of the group
      if (typeof share === "string") continue;
      const dot = "target" in o && this.dot(viewer, o.target); // what it is decides if they can hit it, and the player does not know that
      for (const { u, orders } of share) { const c = chains.get(u)!; if (c.length < MAX_ORDERS || o.t === "patrol") c.push(...(dot ? orders.map((q) => (q.t === "attackMove" ? o : q)) : orders)); }
    }

    /** One leg from a place to a stop, unless another group already drew the same. Returns where it ends. */
    const go = (us: Unit[], from: Spot, k: number, to: Spot, reach: number, t: Order["t"], isNext: boolean, air: boolean, clear?: Aim["clear"]): { end: Spot; ok: boolean } => {
      const stop = Math.max(0, reach - BRAKE), key = `${air ? "a" : "g"}${Math.round(from.x)},${Math.round(from.z)}>${Math.round(to.x)},${Math.round(to.z)}|${Math.round(reach)}`, place = `${us[0]!.id}/${k}/${t}`;
      let w = this.ways.get(key);
      if (!w || (w.version !== this.nav.version && !air)) {
        if (performance.now() < until || !legs.length) this.ways.set(key, (w = { ...(d2(from, to) <= reach ? { pts: [from.x, from.z, from.x, from.z], ok: true } : air ? straight(from, to, stop) : this.drive(from, to, stop, clear)), version: this.nav.version, used: 0 }));
      }
      if (w) w.used = this.calls;
      const show = w ?? this.shown.get(place);
      if (!show) return { end: to, ok: true };
      this.shown.set(place, show);
      const same = drawn.get(key);
      if (same) { if (same.next && !isNext) { same.next = false; same.t = t; } } // what is ordered already counts for more
      else if (legs.length < MAX_LEGS) { const leg = { pts: show.pts, ok: show.ok, t, next: isNext, lift: air && k === 0 && us[0]!.def.cls === "air" ? us[0]!.y : 0 }; drawn.set(key, leg); legs.push(leg); }
      const n = show.pts.length;
      return { end: { x: show.pts[n - 2]!, z: show.pts[n - 1]! }, ok: show.ok };
    };
    /** Units that share a stop share its badge, with the lowest number, which is the one that comes first here. If one of them cannot get there, it says so. */
    const mark = (s: Stop): void => {
      const key = `${s.next}${s.n ? s.t : "rally"}${s.def}${Math.round(s.x)},${Math.round(s.z)}`, same = marked.get(key);
      if (!same) { marked.set(key, s); stops.push(s); return; }
      same.ok &&= s.ok; same.stands.push(...s.stands);
    };

    /** the first stop of a patrol, as drawn */
    const home = new Map<Unit, Spot>();
    // everybody's first stop, then everybody's second: when it gets too much, only the far end is missing
    const todo: { us: Unit[]; from: Spot; k: number; air: boolean }[] = [], follow = (us: Unit[], from: Spot, k: number, air: boolean) => { todo.push({ us, from, k, air }); };
    const visit = ({ us, from, k, air }: (typeof todo)[number]): void => {
      const parts = new Map<string, Unit[]>();
      // a patrol starts over after its last stop; those who have come here together also began it together
      const ends = us.filter((u) => chains.get(u)!.length === k), back = k > 1 && ends.length && home.get(ends[0]!);
      if (back) go(ends, from, k, back, 0, "patrol", k > ends[0]!.orders.length, air);
      for (const u of us) {
        const o = chains.get(u)![k];
        if (!o) continue;
        const id = `${u.def.cls === "building" ? "rally" : o.t}${k >= u.orders.length ? "?" : ""}${"target" in o ? o.target : o.t === "build" ? `${o.def}${o.x},${o.z}` : ""}`, p = parts.get(id);
        if (p) p.push(u); else parts.set(id, [u]);
      }
      for (const part of parts.values()) {
        const o = chains.get(part[0]!)![k]!, isNext = part[0]!.def.cls !== "building" && k >= part[0]!.orders.length, s = { n: part[0]!.def.cls === "building" ? 0 : k + 1, t: o.t, next: isNext, begun: false };
        if ("target" in o || o.t === "build") {
          const at = "target" in o ? this.find(viewer, o) : { x: o.x, z: o.z, r: DEFS[o.def].radius, detected: true };
          if (!at) { follow(part, from, k + 1, air); continue; }
          const aims = new Map<Spot, (Aim & { u: Unit })[]>(), idle: Unit[] = [];
          for (const u of part) { const aim = this.aim(u, o, at, k ? from : u); if (!aim) { idle.push(u); continue; } const a = aims.get(aim.to); if (a) a.push({ u, ...aim }); else aims.set(aim.to, [{ u, ...aim }]); }
          if (idle.length) follow(idle, from, k + 1, air);
          if (!aims.size) continue;
          let ok = true;
          const stands: Spot[] = [];
          for (const [to, all] of aims) {
            // those who can do it from where they are stay there, and the one that must go closest shows the way for the rest
            const go1 = all.filter(({ u, reach }) => d2(k ? from : u, to) > reach), stay = all.filter((g) => !go1.includes(g)), start = go1.length && !k ? middle(go1, (g) => g.u) : from;
            const leg = go((go1.length ? go1 : all).map((g) => g.u), start, k, to, go1.length ? Math.min(...go1.map((g) => g.reach)) : Infinity, o.t, isNext, air, all[0]!.clear), end = leg.ok ? leg.end : start;
            if (stay.length) stands.push(k ? from : middle(stay, (g) => g.u));
            if (go1.length && leg.ok) stands.push(leg.end);
            ok &&= leg.ok;
            if (stay.length && d2(from, end) > CLUMP) { follow(stay.map((g) => g.u), from, k + 1, air); follow(go1.map((g) => g.u), end, k + 1, air); }
            else follow(all.map((g) => g.u), end, k + 1, air);
          }
          mark({ ...s, x: at.x, z: at.z, ok, stands, def: o.t === "build" ? o.def : undefined, begun: o.t === "build" && sim.units.some((v) => !v.dead && v.owner === viewer && wasOnce(v.def, o.def) && d2(v, o) < 2) });
        } else {
          const to = (u: Unit) => { const q = chains.get(u)![k] as Walk; return { x: q.fx ?? q.x, z: q.fz ?? q.z }; };
          for (const c of clumps(part, to, 48)) {
            const leg = go(c, from, k, middle(c, to), 0, o.t, isNext, air);
            mark({ ...s, ...leg.end, ok: leg.ok, stands: [] });
            if (o.t === "patrol") for (const u of c) if (!home.has(u)) home.set(u, leg.end);
            follow(c, leg.ok ? leg.end : from, k + 1, air);
          }
        }
      }
    };
    for (const air of [false, true]) {
      const us = [...chains.keys()].filter((u) => flies(u) === air && chains.get(u)!.length), plant = (u: Unit) => u.def.cls === "building";
      for (const u of us.filter(plant)) follow([u], u, 0, air);
      for (const c of clumps(us.filter((u) => !plant(u)), (u) => u, CLUMP)) follow(c, middle(c, (u) => u), 0, air);
    }
    for (let i = 0; i < todo.length && legs.length < MAX_LEGS; i++) visit(todo[i]!);
    if (this.ways.size > 500) for (const [k, w] of this.ways) if (w.used < this.calls - 60) this.ways.delete(k);
    if (this.shown.size > 500) this.shown.clear();
    return { legs, stops };
  }

  /** The ground with the buildings on it that this player knows of. */
  known(viewer: number): Nav {
    const { sim } = this, at: { id: number; def: DefId; x: number; z: number }[] = [];
    for (const u of sim.units) if (u.owner === viewer && u.cells && !u.dead) at.push({ id: u.id, def: u.def.id, x: u.x, z: u.z });
    for (const g of sim.players[viewer]!.ghosts.values()) at.push({ id: g.id, def: g.def.id, x: g.x, z: g.z });
    const ids = `${viewer}:${at.map((b) => b.id).join()}`;
    if (ids === this.ids) return this.nav;
    this.ids = ids;
    this.nav.occupied.fill(0);
    this.nav.setOccupied([], 0);
    for (const b of at) {
      const n = DEFS[b.def].size, c0 = Math.round(b.x / CELL - n / 2), r0 = Math.round(b.z / CELL - n / 2);
      for (let r = r0; r < r0 + n; r++) for (let c = c0; c < c0 + n; c++) this.nav.occupied[r * this.nav.cols + c] = b.id;
    }
    return this.nav;
  }

  /** Where the player believes the target of an order is, and how big. It may be gone by now, and the player must not learn that here. */
  private find(viewer: number, o: Extract<Order, { target: number }>): Known | undefined {
    const { sim } = this;
    if (o.t === "reclaim") { const w = sim.wrecks.get(o.target); return w && { x: w.x, z: w.z, r: w.def.radius, detected: true }; }
    const v = sim.get(o.target), g = sim.players[viewer]!.ghosts.get(o.target);
    if (v && sim.sees(viewer, v)) return { x: v.x, z: v.z, r: v.def.radius, detected: true };
    if (g) return { x: g.x, z: g.z, r: g.def.radius, detected: sim.detects(viewer, g) };
    return v && sim.detects(viewer, v) ? { x: v.x, z: v.z, r: DOT, detected: true } : undefined;
  }
  /** Is all the player knows of it a dot on the radar? */
  private dot(viewer: number, id: number): boolean { const v = this.sim.get(id); return !!v && !this.sim.sees(viewer, v) && !this.sim.players[viewer]!.ghosts.has(id); }

  /** Where one unit goes from `p` for an order on something, and how near. Nothing if the match drops the order at once. */
  private aim(u: Unit, o: Extract<Order, { target: number } | { t: "build" }>, at: Known, p: Spot): Aim | null {
    const d = d2(p, at);
    switch (o.t) {
      case "build": return { to: at, reach: REACH.build(u, at.r) };
      case "attack": {
        if (u.def.cls === "air") return { to: at, reach: 0 };
        const near = REACH.attack(u, at.r), least = REACH.tooNear(u);
        if (d < least) return { to: backOff(p, at, this.sim.map.size.world), reach: 0, clear: { at, d: least } };
        return { to: at, reach: at.detected ? near : Math.max(REACH.look(u), Math.min(near, u.def.vision)) };
      }
      case "overcharge": return at.detected || d < u.def.vision ? { to: at, reach: REACH.overcharge(at.r) } : null;
      case "reclaim": return { to: at, reach: REACH.reclaim(u) };
      case "guard": case "repair": {
        const v = this.sim.get(o.target)!, need = u.def.build && this.sim.need(v);
        if (need) return { to: need.on, reach: REACH.help(u, need.on.def.radius) };
        if (o.t === "guard") return { to: at, reach: REACH.guard(at.r) };
        return v.def.build || v.queue.length ? { to: at, reach: REACH.help(u, at.r) } : null; // a builder may get something to do later on
      }
    }
  }

  /** The same choices as `Sim.steer`, a few units at a time, but strict about corners. */
  private drive(from: Spot, to: Spot, stop: number, clear?: Aim["clear"]): { pts: number[]; ok: boolean } {
    const { nav } = this;
    let p = { x: from.x, z: from.z };
    const pts = [p.x, p.z], step = (q: Spot, max = STEP) => { const d = d2(p, q), k = d > max ? max / d : 1; p = { x: p.x + (q.x - p.x) * k, z: p.z + (q.z - p.z) * k }; pts.push(p.x, p.z); };
    if (nav.blockedAt(p.x, p.z)) { const c = nav.nearestFree(p.x, p.z); if (c >= 0) step(nav.center(c), Infinity); }
    let goal = nav.cell(to.x, to.z);
    if (nav.blocked(goal)) goal = nav.nearestFree(to.x, to.z);
    const f = goal < 0 ? null : nav.field(goal);
    if (!f || !nav.reachable(f, p.x, p.z)) return { ...straight(from, to, 0), ok: false };
    for (let n = 0; n < 3000; n++) {
      const d = d2(p, to);
      if (d <= stop + 0.01 || (clear && d2(p, clear.at) >= clear.d)) break;
      if (d < 300 && this.sees(p, to)) { step(to, Math.min(STEP, d - stop)); continue; }
      const here = nav.cell(p.x, p.z);
      let i = here, best = here;
      for (let k = 0; k < 9; k++) {
        const j = nav.down(f, i);
        if (j === i || (k > 0 && !this.sees(p, nav.center(j)))) break;
        best = i = j;
      }
      if (best === here) { if (d2(p, nav.center(here)) > 0.5) step(nav.center(here)); break; }
      const c = nav.center(best);
      if (this.sees(p, c)) step(c);
      else { step(nav.center(here), Infinity); step(c, Infinity); } // off centre behind a corner
    }
    return { pts, ok: true };
  }

  /** Straight line free of obstacles? Unlike `Nav.clear` it looks at every square the line touches. */
  private sees(a: Spot, b: Spot): boolean {
    const { nav } = this, { cols } = nav, dx = b.x - a.x, dz = b.z - a.z, sx = Math.sign(dx), sz = Math.sign(dz);
    let c = Math.floor(a.x / CELL), r = Math.floor(a.z / CELL);
    const c1 = Math.floor(b.x / CELL), r1 = Math.floor(b.z / CELL), tx = sx ? CELL / Math.abs(dx) : Infinity, tz = sz ? CELL / Math.abs(dz) : Infinity;
    let nx = sx ? ((sx > 0 ? c + 1 : c) * CELL - a.x) / dx : Infinity, nz = sz ? ((sz > 0 ? r + 1 : r) * CELL - a.z) / dz : Infinity;
    for (let n = 0; n < cols * 2; n++) {
      if (nav.blocked(r * cols + c)) return false;
      if (c === c1 && r === r1) return true;
      if (Math.min(nx, nz) > 1) return true;
      if (Math.abs(nx - nz) < 1e-9) { if (nav.blocked(r * cols + c + sx) || nav.blocked((r + sz) * cols + c)) return false; c += sx; r += sz; nx += tx; nz += tz; }
      else if (nx < nz) { c += sx; nx += tx; }
      else { r += sz; nz += tz; }
    }
    return false;
  }
}

function straight(a: Spot, b: Spot, stop: number): { pts: number[]; ok: boolean } {
  const d = d2(a, b), end = Math.max(0, d - stop), n = Math.max(1, Math.ceil(end / (STEP * 2))), pts: number[] = [];
  for (let i = 0; i <= n; i++) { const k = d ? ((i / n) * end) / d : 0; pts.push(a.x + (b.x - a.x) * k, a.z + (b.z - a.z) * k); }
  return { pts, ok: true };
}

/** One or more stops with one badge: the numbers it goes from and to, whether they are orders of one kind, and whether everybody gets there. */
export interface Badge { x: number; y: number; from: Stop; to: Stop; same: boolean; ok: boolean }
/** The badges of everything ordered. Those that would cover each other become one. `at` says where on the screen a stop is, if it is there. */
export function badges(stops: Stop[], at: (s: Stop) => { x: number; y: number } | null): Badge[] {
  const out: Badge[] = [];
  for (const s of stops) {
    const p = s.next ? null : at(s);
    if (!p) continue;
    const on = out.find((b) => Math.hypot(b.x - p.x, b.y - p.y) < 25);
    if (!on) { out.push({ x: p.x, y: p.y, from: s, to: s, same: true, ok: s.ok }); continue; }
    on.ok &&= s.ok;
    on.same &&= s.t === on.from.t && s.def === on.from.def && !s.n === !on.from.n;
    if (s.n > on.to.n) on.to = s;
    if (s.n && (!on.from.n || s.n < on.from.n)) on.from = s; // a rally point has no number to show
  }
  return out;
}

/** An aircraft, or a factory that makes them. What it can be upgraded to is a building, and does not count. */
const flies = (u: Unit): boolean => u.def.cls === "air" || (u.def.cls === "building" && !!u.def.build?.options.every((d) => DEFS[d].cls === "air" || DEFS[d].from));
