import { CELL, COLS, DEFS, type DefId } from "../sim/defs.ts";
import { Nav } from "../sim/nav.ts";
import { MAX_ORDERS, REACH, type Order, type Sim, type Unit } from "../sim/sim.ts";

type Spot = { x: number; z: number };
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
export interface Stop extends Spot { /** place in the queue from 1, or 0 for a factory's rally point */ n: number; t: Order["t"]; def?: DefId; /** the building is already standing or going up */ begun: boolean; next: boolean; ok: boolean; /** where the units stand while they work on it or shoot at it */ stand?: Spot }
export interface Plan { legs: Leg[]; stops: Stop[] }

const STEP = 8;
/** Units closer together than this set off as one group. */
const CLUMP = 72;
/** A new patrol starts where the unit is at the click. The preview moves that place only when the unit has come this far, or every step would need new ways. */
const DRIFT = 24;
/** A unit rolls on a little after it has come within reach. */
const BRAKE = 3;
/** No more than this many legs at once. More is a tangle, and takes time to draw. */
const MAX_LEGS = 160;
/** Radius of something that is only a dot on the radar: that of a tank, whatever it is. */
const DOT = DEFS.tank.radius;
const NONE: Plan = { legs: [], stops: [] };
const goal = (q: Walk): Spot => ({ x: q.fx ?? q.x, z: q.fz ?? q.z });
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
  private known = "";
  private ways = new Map<string, { pts: number[]; ok: boolean; version: number; used: number }>();
  /** the last way drawn in each place, shown until its replacement is ready */
  private shown = new Map<string, { pts: number[]; ok: boolean }>();
  /** where a first patrol would start, per unit */
  private starts = new Map<number, Spot>();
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
    this.learn(viewer);
    this.nav.beginTick(Infinity); // an outdated field would be drawn as if it were right; `budget` keeps the time down
    const until = performance.now() + this.budget, legs: Leg[] = [], stops: Stop[] = [], drawn = new Map<string, Leg>(), marked = new Map<string, Stop>();
    const chains = new Map<Unit, Order[]>(), mobile = units.filter((u) => u.def.cls !== "building");
    for (const u of units) if (u.rally) chains.set(u, [{ t: "move", ...u.rally }]);
    for (const u of mobile) chains.set(u, all ? [...u.orders] : u.orders.slice(0, 1));
    if (all && mobile.length) for (const o of next) {
      const share = sim.share(viewer, mobile, o, true, []); // no slots: the band leads to the middle of the group
      if (typeof share === "string") continue;
      const dot = "target" in o && this.dot(viewer, o.target); // what it is decides if they can hit it, and the player does not know that
      for (const { u, orders, more } of share) { const c = chains.get(u)!; if (more || c.length < MAX_ORDERS || o.t === "patrol") c.push(...(dot ? orders.map((q) => (q.t === "attackMove" ? o : q)) : o.t === "patrol" && !more && orders.length > 1 ? [this.start(u), ...orders.slice(1)] : orders)); }
    }

    /** One leg from a place to a stop, unless another group already drew the same. Returns where it ends. */
    const go = (us: Unit[], from: Spot, k: number, to: Spot, reach: number, t: Order["t"], isNext: boolean, air: boolean): { end: Spot; ok: boolean } => {
      const stop = Math.max(0, reach - BRAKE), key = `${air ? "a" : "g"}${Math.round(from.x)},${Math.round(from.z)}>${Math.round(to.x)},${Math.round(to.z)}|${Math.round(reach)}`, place = `${us[0]!.id}/${k}/${t}`;
      let w = this.ways.get(key);
      if (!w || (w.version !== this.nav.version && !air)) {
        if (performance.now() < until || !legs.length) this.ways.set(key, (w = { ...(d2(from, to) <= reach ? { pts: [from.x, from.z, from.x, from.z], ok: true } : air ? straight(from, to, stop) : this.drive(from, to, stop)), version: this.nav.version, used: 0 }));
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
    /** Units that share a stop share its badge, with the lowest number. If one of them cannot get there, it says so. */
    const mark = (s: Stop): void => {
      const key = `${s.next}${s.t}${Math.round(s.x)},${Math.round(s.z)}`, same = marked.get(key);
      if (same) same.ok &&= s.ok; else { marked.set(key, s); stops.push(s); }
    };

    // everybody's first stop, then everybody's second: when it gets too much, only the far end is missing
    const todo: { us: Unit[]; from: Spot; k: number; air: boolean }[] = [], follow = (us: Unit[], from: Spot, k: number, air: boolean) => { todo.push({ us, from, k, air }); };
    const visit = ({ us, from, k, air }: (typeof todo)[number]): void => {
      const parts = new Map<string, Unit[]>();
      // a patrol starts over after its last stop
      const ends = k > 1 ? us.filter((u) => chains.get(u)!.length === k && chains.get(u)!.some((q) => q.t === "patrol")) : [], back = (u: Unit) => goal(chains.get(u)!.find((q): q is Walk => q.t === "patrol")!);
      if (ends.length) for (const c of clumps(ends, back, 48)) go(c, from, k, middle(c, back), 0, "patrol", k > c[0]!.orders.length, air);
      for (const u of us) {
        const o = chains.get(u)![k];
        if (!o) continue;
        const id = `${o.t}${k >= u.orders.length && u.def.cls !== "building" ? "?" : ""}${"target" in o ? o.target : o.t === "build" ? `${o.def}${o.x},${o.z}` : ""}`, p = parts.get(id);
        if (p) p.push(u); else parts.set(id, [u]);
      }
      for (const part of parts.values()) {
        const o = chains.get(part[0]!)![k]!, isNext = part[0]!.def.cls !== "building" && k >= part[0]!.orders.length, s = { n: part[0]!.def.cls === "building" ? 0 : k + 1, t: o.t, next: isNext, begun: false };
        if ("target" in o || o.t === "build") {
          const at = "target" in o ? this.find(viewer, o) : { x: o.x, z: o.z };
          if (!at) { follow(part, from, k + 1, air); continue; }
          const aims = new Map<string, { to: Spot; us: { u: Unit; reach: number }[] }>();
          for (const u of part) { const { x, z, reach } = this.aim(viewer, u, o), id = `${x},${z}`, a = aims.get(id); if (a) a.us.push({ u, reach }); else aims.set(id, { to: { x, z }, us: [{ u, reach }] }); }
          let ok = false, stand: Spot | undefined;
          for (const { to, us: all } of aims.values()) {
            // those who can do it from where they are stay there, and the one that must go closest shows the way for the rest
            const go1 = all.filter(({ u, reach }) => d2(k ? from : u, to) > reach), stay = all.length - go1.length, start = go1.length && !k ? middle(go1, (g) => g.u) : from;
            const leg = go((go1.length ? go1 : all).map((g) => g.u), start, k, to, go1.length ? Math.min(...go1.map((g) => g.reach)) : Infinity, o.t, isNext, air), end = leg.ok ? leg.end : start;
            if (leg.ok) stand = leg.end; else if (stay) stand ??= from;
            ok ||= leg.ok || stay > 0;
            if (stay && d2(from, end) > CLUMP) { follow(all.filter((g) => !go1.includes(g)).map((g) => g.u), from, k + 1, air); follow(go1.map((g) => g.u), end, k + 1, air); }
            else follow(all.map((g) => g.u), end, k + 1, air);
          }
          mark({ ...s, x: at.x, z: at.z, ok, stand, def: o.t === "build" ? o.def : undefined, begun: o.t === "build" && sim.units.some((v) => !v.dead && v.owner === viewer && v.def.id === o.def && d2(v, o) < 2) });
        } else {
          const to = (u: Unit) => goal(chains.get(u)![k] as Walk);
          for (const c of clumps(part, to, 48)) {
            const leg = go(c, from, k, middle(c, to), 0, o.t, isNext, air);
            mark({ ...s, ...leg.end, ok: leg.ok });
            follow(c, leg.ok ? leg.end : from, k + 1, air);
          }
        }
      }
    };
    for (const air of [false, true]) {
      const us = [...chains.keys()].filter((u) => flies(u) === air && chains.get(u)!.length);
      for (const c of clumps(us, (u) => u, CLUMP)) follow(c, middle(c, (u) => u), 0, air);
    }
    for (let i = 0; i < todo.length && legs.length < MAX_LEGS; i++) visit(todo[i]!);
    if (this.ways.size > 500) for (const [k, w] of this.ways) if (w.used < this.calls - 60) this.ways.delete(k);
    if (this.shown.size > 500) this.shown.clear();
    return { legs, stops };
  }

  private start(u: Unit): Walk {
    let p = this.starts.get(u.id);
    if (!p || !u.orders.length || d2(p, u) > DRIFT) this.starts.set(u.id, (p = { x: u.x, z: u.z }));
    return { t: "patrol", ...p };
  }

  /** Bring the buildings up to date with what this player knows. */
  private learn(viewer: number): void {
    const { sim } = this, at: { id: number; def: DefId; x: number; z: number }[] = [];
    for (const u of sim.units) if (u.owner === viewer && u.cells && !u.dead) at.push({ id: u.id, def: u.def.id, x: u.x, z: u.z });
    for (const g of sim.players[viewer]!.ghosts.values()) at.push({ id: g.id, def: g.def.id, x: g.x, z: g.z });
    const known = `${viewer}:${at.map((b) => b.id).join()}`;
    if (known === this.known) return;
    this.known = known;
    this.nav.occupied.fill(0);
    this.nav.setOccupied([], 0);
    for (const b of at) {
      const n = DEFS[b.def].size, c0 = Math.round(b.x / CELL - n / 2), r0 = Math.round(b.z / CELL - n / 2);
      for (let r = r0; r < r0 + n; r++) for (let c = c0; c < c0 + n; c++) this.nav.occupied[r * COLS + c] = b.id;
    }
  }

  /** Where the player believes the target of an order is, and how big. It may be gone by now, and the player must not learn that here. */
  private find(viewer: number, o: Extract<Order, { target: number }>): (Spot & { r: number; detected: boolean }) | undefined {
    const { sim } = this;
    if (o.t === "reclaim") { const w = sim.wrecks.get(o.target); return w && { x: w.x, z: w.z, r: w.def.radius, detected: true }; }
    const v = sim.get(o.target), g = sim.players[viewer]!.ghosts.get(o.target);
    if (v && sim.sees(viewer, v)) return { x: v.x, z: v.z, r: v.def.radius, detected: true };
    if (g) return { x: g.x, z: g.z, r: g.def.radius, detected: sim.detects(viewer, g) };
    return v && sim.detects(viewer, v) ? { x: v.x, z: v.z, r: DOT, detected: true } : undefined;
  }
  /** Is all the player knows of it a dot on the radar? */
  private dot(viewer: number, id: number): boolean { const v = this.sim.get(id); return !!v && !this.sim.sees(viewer, v) && !this.sim.players[viewer]!.ghosts.has(id); }

  /** Where one unit goes for an order on something, and how near. */
  private aim(viewer: number, u: Unit, o: Extract<Order, { target: number } | { t: "build" }>): Spot & { reach: number } {
    if (o.t === "build") return { x: o.x, z: o.z, reach: REACH.build(u, DEFS[o.def].radius) };
    const { x, z, r, detected } = this.find(viewer, o)!;
    switch (o.t) {
      case "attack": {
        if (u.def.cls === "air") return { x, z, reach: 0 };
        const near = REACH.attack(u, r), look = REACH.look(u);
        return { x, z, reach: detected ? near : Math.max(look, Math.min(near, u.def.vision)) };
      }
      case "overcharge": return { x, z, reach: REACH.overcharge(r) };
      case "reclaim": return { x, z, reach: REACH.reclaim(u) };
      case "guard": case "repair": {
        const v = this.sim.get(o.target)!, on = u.def.build && (this.sim.need(v)?.on ?? (o.t === "repair" ? v : undefined));
        return on ? { x: on.x, z: on.z, reach: REACH.help(u, on.def.radius) } : { x, z, reach: REACH.guard(r) };
      }
    }
  }

  /** The same choices as `Sim.steer`, a few units at a time, but strict about corners. */
  private drive(from: Spot, to: Spot, stop: number): { pts: number[]; ok: boolean } {
    const { nav } = this;
    let p = { x: from.x, z: from.z };
    const pts = [p.x, p.z], step = (q: Spot, max = STEP) => { const d = d2(p, q), k = d > max ? max / d : 1; p = { x: p.x + (q.x - p.x) * k, z: p.z + (q.z - p.z) * k }; pts.push(p.x, p.z); };
    if (nav.blockedAt(p.x, p.z)) { const c = nav.nearestFree(p.x, p.z); if (c >= 0) step(Nav.center(c), Infinity); }
    let goal = Nav.cell(to.x, to.z);
    if (nav.blocked(goal)) goal = nav.nearestFree(to.x, to.z);
    const f = goal < 0 ? null : nav.field(goal);
    if (!f || !nav.reachable(f, p.x, p.z)) return { ...straight(from, to, 0), ok: false };
    for (let n = 0; n < 3000; n++) {
      const d = d2(p, to);
      if (d <= stop + 0.01) break;
      if (d < 300 && this.sees(p, to)) { step(to, Math.min(STEP, d - stop)); continue; }
      const here = Nav.cell(p.x, p.z);
      let i = here, best = here;
      for (let k = 0; k < 9; k++) {
        const j = nav.down(f, i);
        if (j === i || (k > 0 && !this.sees(p, Nav.center(j)))) break;
        best = i = j;
      }
      if (best === here) { if (d2(p, Nav.center(here)) > 0.5) step(Nav.center(here)); break; }
      const c = Nav.center(best);
      if (this.sees(p, c)) step(c);
      else { step(Nav.center(here), Infinity); step(c, Infinity); } // off centre behind a corner
    }
    return { pts, ok: true };
  }

  /** Straight line free of obstacles? Unlike `Nav.clear` it looks at every square the line touches. */
  private sees(a: Spot, b: Spot): boolean {
    const { nav } = this, dx = b.x - a.x, dz = b.z - a.z, sx = Math.sign(dx), sz = Math.sign(dz);
    let c = Math.floor(a.x / CELL), r = Math.floor(a.z / CELL);
    const c1 = Math.floor(b.x / CELL), r1 = Math.floor(b.z / CELL), tx = sx ? CELL / Math.abs(dx) : Infinity, tz = sz ? CELL / Math.abs(dz) : Infinity;
    let nx = sx ? ((sx > 0 ? c + 1 : c) * CELL - a.x) / dx : Infinity, nz = sz ? ((sz > 0 ? r + 1 : r) * CELL - a.z) / dz : Infinity;
    for (let n = 0; n < COLS * 2; n++) {
      if (nav.blocked(r * COLS + c)) return false;
      if (c === c1 && r === r1) return true;
      if (Math.min(nx, nz) > 1) return true;
      if (Math.abs(nx - nz) < 1e-9) { if (nav.blocked(r * COLS + c + sx) || nav.blocked((r + sz) * COLS + c)) return false; c += sx; r += sz; nx += tx; nz += tz; }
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

/** An aircraft, or a factory that makes them. */
const flies = (u: Unit): boolean => u.def.cls === "air" || (u.def.cls === "building" && !!u.def.build?.options.every((d) => DEFS[d].cls === "air"));
