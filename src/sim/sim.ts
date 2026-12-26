import { BARE, CELL, DEFS, OUTSETS, OVERCHARGE, TICK, UNIT_CAP, USUAL, WRECK_SHARE, offers, wasOnce, oneOf, worth, type DefId, type OutsetName, type SizeName, type UnitDef, type WeaponKind } from "./defs.ts";
import { generateMap, heightAt, SEA, type GameMap, type MetalSpot } from "./map.ts";
import { Nav } from "./nav.ts";
import { Rng } from "./rng.ts";

export type Order =
  | { t: "move" | "attackMove" | "patrol"; x: number; z: number; /** shared goal of the group */ fx?: number; fz?: number }
  | { t: "attack" | "guard" | "repair" | "overcharge"; target: number }
  | { t: "reclaim"; target: number }
  | { t: "build"; def: DefId; x: number; z: number; site?: number };

export type Command =
  | { c: "order"; units: number[]; order: Order; queue?: boolean; /** explicit slot per unit, from a drawn line */ slots?: { x: number; z: number }[] }
  | { c: "stop"; units: number[] }
  | { c: "produce"; factory: number; def: DefId; count: number }
  | { c: "repeat"; factory: number; on: boolean }
  | { c: "rally"; factory: number; x: number; z: number };

export interface Unit {
  id: number; def: UnitDef; owner: number;
  x: number; z: number; y: number; heading: number; turret: number; speed: number;
  /** previous tick, for render interpolation */
  px: number; pz: number; py: number; pheading: number; pturret: number;
  hp: number; progress: number; dead: boolean;
  orders: Order[]; target: number; reload: number; overcharge: number; lastHit: number;
  ax: number; az: number; pass: number;
  hasGoal: boolean; gx: number; gz: number; fx: number; fz: number; stop: number; arrived: boolean;
  /** where the goal was when it last counted as a new one */
  fromX: number; fromZ: number;
  wx: number; wz: number; hasWay: boolean; stuck: number; lastD: number;
  /** how far it still is around what is in the way, 0 while the unit heads straight for its goal, or for the last cell of the way */
  way: number; lastWay: number;
  job: { kind: "site" | "repair" | "factory" | "reclaim"; id: number } | null;
  queue: { def: DefId; n: number }[]; repeat: boolean; making: { def: DefId; progress: number } | null; rally: { x: number; z: number } | null;
  cells: number[] | null; spot: string | null;
}

export interface Wreck { id: number; def: UnitDef; x: number; z: number; heading: number; metal: number; full: number }
export interface Ghost { id: number; def: UnitDef; owner: number; x: number; z: number }

export interface Projectile {
  id: number; kind: "shell" | "arty" | "missile" | "bomb"; owner: number;
  x: number; y: number; z: number; px: number; py: number; pz: number;
  sx: number; sy: number; sz: number; tx: number; ty: number; tz: number;
  t: number; dur: number; speed: number; target: number; damage: number; /** what it does to anything but a building */ toUnits: number; splash: number; hits: "ground" | "air" | "both"; dead: boolean;
  /** who fired it, also when that one is gone before it lands */ by: Unit;
}

/** Things the renderer and the sound react to. Drained every frame. */
export type Fx =
  | { k: "beam"; by: number; owner: number; x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; big: number }
  | { k: "muzzle"; by: number; kind: WeaponKind; x: number; y: number; z: number; big: number }
  | { k: "boom"; x: number; y: number; z: number; big: number; /** whose end it is. That side sees it, although the fog may have closed over the place since */ owner?: number }
  | { k: "done"; owner: number; x: number; z: number; def: DefId };

/** What `watch` is told while the match goes on. Units are the live ones: read them at once. */
export type Happening =
  /** `took`: who has the order now, when that is not all that were named. `from`: which order in which answer of a model it comes from */
  | { e: "command"; player: number; cmd: Command; answer: string | null; took: number[] | null; from?: From }
  | { e: "started"; u: Unit }
  | { e: "making"; f: Unit }
  | { e: "finished"; u: Unit; /** the factory it came out of */ f?: Unit }
  | { e: "upgraded"; u: Unit; was: UnitDef }
  | { e: "calledOff"; f: Unit; def: UnitDef; progress: number; metal: number; energy: number }
  /** `by`: who fired, or what blew up */
  | { e: "lost"; u: Unit; by?: Unit; blast: boolean }
  | { e: "fell"; u: Unit }
  | { e: "saw"; player: number; g: Ghost; /** what it was taken for until now */ was?: UnitDef }
  | { e: "foundGone"; player: number; g: Ghost }
  | { e: "fired"; p: Projectile; at: Unit };
export interface From { turn: number; order: number }

export type NewsKind = "lost" | "built" | "killed" | "attacked" | "stall" | "end";
export interface News { tick: number; kind: NewsKind; def?: DefId; x: number; z: number; text: string }

export interface Player {
  id: number; name: string; alive: boolean; incomeMul: number;
  metal: number; energy: number; capM: number; capE: number;
  incM: number; incE: number; useM: number; useE: number; eff: number;
  /** the part of `incM` that builders get out of wrecks right now, so it ends when those are gone */
  wreckM: number;
  visible: Uint8Array; radar: Uint8Array; explored: Uint8Array;
  ghosts: Map<number, Ghost>; news: News[]; count: number;
  stats: { built: number; lost: number; killed: number; metalMade: number; metalKilled: number };
}

const dist = Math.hypot;
export const angleDiff = (a: number, b: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};
const turnTo = (a: number, b: number, max: number) => a + Math.max(-max, Math.min(max, angleDiff(a, b)));
/**
 * How near the middle of something a unit must come to do its work there: it halts as soon as it is.
 * `r` is the radius of the thing. The match and the route preview both go by these.
 */
export const REACH = {
  attack: (u: Unit, r: number) => u.def.weapon!.range * 0.92 + r * 0.7,
  /** closer than this to the middle and it backs off, towards `backOff`, until it is not */
  tooNear: (u: Unit) => u.def.weapon!.minRange ?? 0,
  /** a building that is only remembered: closer, unless it comes into sight on the way */
  look: (u: Unit) => u.def.weapon!.range * 0.8,
  overcharge: (r: number) => OVERCHARGE.range + r * 0.7,
  build: (u: Unit, r: number) => u.def.build!.range + r,
  reclaim: (u: Unit) => u.def.build!.range,
  /** repair, or help with the work */
  help: (u: Unit, r: number) => u.def.build!.range + r * 0.7,
  guard: (r: number) => r + 48,
};
/** A place straight away from something, for whoever stands too near to it. */
export function backOff(p: { x: number; z: number }, v: { x: number; z: number }, world: number): { x: number; z: number } {
  const a = Math.atan2(p.x - v.x, p.z - v.z);
  return { x: clampW(p.x + Math.sin(a) * 60, world), z: clampW(p.z + Math.cos(a) * 60, world) };
}
/** Distance to a unit counts from its body, not its centre. */
export const gap = (u: { x: number; z: number }, v: Unit) => dist(u.x - v.x, u.z - v.z) - v.def.radius * 0.7;
const isBuilding = (v?: Unit) => v?.def.cls === "building";
const bombReach = (u: Unit, v: Unit) => u.def.weapon!.range + v.def.radius * 0.5;
/** Seconds ahead in which a bomber keeps its bomb for a building. With 1.5, two on guard broke only about 40 of 120 buildings that had tanks 80 from the edge. */
const KEEP_BOMB = 2;

/** Orders a unit can hold. */
export const MAX_ORDERS = 40;
/** Side of the squares in which it looks for the units near a place. */
const GRID = 64;

export class Sim {
  readonly map: GameMap;
  readonly nav: Nav;
  readonly rng: Rng;
  tick = 0;
  units: Unit[] = [];
  byId = new Map<number, Unit>();
  wrecks = new Map<number, Wreck>();
  projectiles: Projectile[] = [];
  players: Player[] = [];
  fx: Fx[] = [];
  over: { winner: number } | null = null;
  /** bumps when any fog grid changed, so the renderer re-uploads only then */
  fogVersion = 0;
  /** Is told what happens, to write it down. It must change nothing here. */
  watch: ((h: Happening) => void) | null = null;
  private nextId = 1;
  /** from the size of the map: its edge, the cells along it, and the squares of `GRID` */
  private world: number;
  private cols: number;
  private gw: number;
  private head: Int32Array;
  private next = new Int32Array(1024);
  private spotTaken = new Map<string, number>();
  /** the one that stands in each ring of units that follow each other */
  private anchors = new Set<Unit>();

  constructor(readonly seed: number, players: { name: string; incomeMul?: number }[], size: SizeName = USUAL, readonly outset: OutsetName = BARE) {
    this.map = generateMap(seed, size);
    const { world, cols } = this.map.size;
    this.world = world; this.cols = cols; this.gw = world / GRID;
    this.head = new Int32Array(this.gw ** 2);
    this.nav = new Nav(this.map.blocked);
    this.rng = new Rng(seed ^ 0x5bd1e995);
    players.forEach((p, i) => {
      this.players.push({
        id: i, name: p.name, alive: true, incomeMul: p.incomeMul ?? 1,
        metal: 900, energy: 1000, capM: 1000, capE: 1000, incM: 0, incE: 0, useM: 0, useE: 0, eff: 1, wreckM: 0,
        visible: new Uint8Array(cols * cols), radar: new Uint8Array(cols * cols), explored: new Uint8Array(cols * cols),
        ghosts: new Map(), news: [], count: 0,
        stats: { built: 0, lost: 0, killed: 0, metalMade: 0, metalKilled: 0 },
      });
      const s = this.map.starts[i]!;
      const u = this.spawn("commander", i, s.x, s.z, 1);
      u.heading = u.pheading = u.turret = u.pturret = Math.atan2(world / 2 - s.x, world / 2 - s.z);
    });
    this.settle();
    this.updateFog();
  }

  /**
   * Puts up what the sides begin with: extractors on the nearest metal spots, and solar arrays behind the commander, in a block where the land and the
   * metal leave room for one. The commander keeps room to walk and to build. A place is found for the first side, and the other gets it turned half around the middle, as the land is, so that both have it as good.
   */
  private settle(): void {
    const { mex, solar } = OUTSETS[this.outset], { world } = this, s = this.map.starts[0]!, room = [{ def: "land_factory" as const, ...s }];
    const behind = (v: number, k: number) => v + Math.sign(v - world / 2) * (k ? 112 : 48);
    const put = (def: DefId, x: number, z: number) => {
      const at = this.findPlacement(def, x, z, undefined, room)!;
      for (const { id } of this.players) this.raise(def, id, id ? world - at.x : at.x, id ? world - at.z : at.z, 1);
    };
    for (let i = 0; i < mex; i++) put("mex", s.x, s.z);
    for (let i = 0; i < solar; i++) put("solar", behind(s.x, i & 1), behind(s.z, i & 2));
  }

  get time(): number { return this.tick * TICK; }
  height(x: number, z: number): number { return Math.max(SEA, heightAt(this.map, x, z)); }
  get(id: number): Unit | undefined { const u = this.byId.get(id); return u && !u.dead ? u : undefined; }
  commander(player: number): Unit | undefined { return this.units.find((u) => u.owner === player && u.def.id === "commander" && !u.dead); }

  // ---------------------------------------------------------------- visibility

  sees(player: number, u: { owner: number; x: number; z: number }): boolean {
    return u.owner === player || this.players[player]!.visible[this.nav.cell(u.x, u.z)] === 1;
  }
  detects(player: number, u: { owner: number; x: number; z: number }): boolean {
    return this.sees(player, u) || this.players[player]!.radar[this.nav.cell(u.x, u.z)] === 1;
  }

  private updateFog(): void {
    const { cols } = this;
    for (const p of this.players) { p.visible.fill(0); p.radar.fill(0); }
    const stamp = (g: Uint8Array, x: number, z: number, r: number) => {
      const rc = r / CELL, cx = x / CELL - 0.5, cz = z / CELL - 0.5;
      const r0 = Math.max(0, Math.ceil(cz - rc)), r1 = Math.min(cols - 1, Math.floor(cz + rc));
      for (let row = r0; row <= r1; row++) {
        const w = Math.sqrt(Math.max(0, rc * rc - (row - cz) ** 2));
        const a = Math.max(0, Math.ceil(cx - w)), b = Math.min(cols - 1, Math.floor(cx + w));
        if (b >= a) g.fill(1, row * cols + a, row * cols + b + 1);
      }
    };
    for (const u of this.units) {
      if (u.dead) continue;
      const p = this.players[u.owner]!, done = u.progress >= 1;
      stamp(p.visible, u.x, u.z, done ? u.def.vision : 50);
      if (done && u.def.radar) stamp(p.radar, u.x, u.z, u.def.radar);
    }
    for (const p of this.players) {
      for (let i = 0; i < p.visible.length; i++) if (p.visible[i]) p.explored[i] = 1;
      for (const u of this.units)
        if (u.owner !== p.id && u.def.cls === "building" && !u.dead && p.ghosts.get(u.id)?.def !== u.def && this.sees(p.id, u)) { // new, or upgraded since
          const g = { id: u.id, def: u.def, owner: u.owner, x: u.x, z: u.z };
          this.watch?.({ e: "saw", player: p.id, g, was: p.ghosts.get(u.id)?.def });
          p.ghosts.set(u.id, g);
        }
      for (const g of p.ghosts.values()) if (p.visible[this.nav.cell(g.x, g.z)] && !this.get(g.id)) { p.ghosts.delete(g.id); this.watch?.({ e: "foundGone", player: p.id, g }); }
    }
    this.fogVersion++;
  }

  // ----------------------------------------------------------------- creation

  spawn(defId: DefId, owner: number, x: number, z: number, progress: number): Unit {
    const def = DEFS[defId], y = this.height(x, z) + (def.cls === "air" ? 20 : 0);
    const u: Unit = {
      id: this.nextId++, def, owner, x, z, y, heading: 0, turret: 0, speed: 0,
      px: x, pz: z, py: y, pheading: 0, pturret: 0,
      hp: def.hp * Math.max(0.05, progress), progress, dead: false,
      orders: [], target: 0, reload: 0, overcharge: 0, lastHit: -999, ax: x, az: z, pass: 0,
      hasGoal: false, gx: 0, gz: 0, fx: 0, fz: 0, stop: 0, arrived: false, fromX: 0, fromZ: 0, wx: 0, wz: 0, hasWay: false, stuck: 0, lastD: 1e9, way: 0, lastWay: 0,
      job: null, queue: [], repeat: false, making: null, rally: null, cells: null, spot: null,
    };
    this.units.push(u);
    this.byId.set(u.id, u);
    return u;
  }

  /** A building on its place, which nothing else can have then. */
  private raise(def: DefId, owner: number, x: number, z: number, progress: number): Unit {
    const s = this.spawn(def, owner, x, z, progress);
    s.cells = this.footprint(def, x, z)!;
    this.nav.setOccupied(s.cells, s.id);
    if (def === "mex") { const spot = this.spotAt(x, z)!; s.spot = spot.id; this.spotTaken.set(spot.id, s.id); }
    return s;
  }

  /** Snap a building centre to the grid. */
  snap(def: DefId, x: number, z: number): { x: number; z: number } {
    const s = DEFS[def].size;
    return { x: (Math.round(x / CELL - s / 2) + s / 2) * CELL, z: (Math.round(z / CELL - s / 2) + s / 2) * CELL };
  }

  private footprint(def: DefId, x: number, z: number, margin = 0): number[] | null {
    const { cols } = this, s = DEFS[def].size, c0 = Math.round(x / CELL - s / 2) - margin, r0 = Math.round(z / CELL - s / 2) - margin, n = s + margin * 2;
    if (c0 < 1 || r0 < 1 || c0 + n > cols - 1 || r0 + n > cols - 1) return null;
    const out: number[] = [];
    for (let r = r0; r < r0 + n; r++) for (let c = c0; c < c0 + n; c++) out.push(r * cols + c);
    return out;
  }

  spotAt(x: number, z: number, r = 20): MetalSpot | undefined {
    return this.map.spots.find((s) => dist(s.x - x, s.z - z) <= r);
  }
  spotOwner(id: string): number | undefined {
    const u = this.get(this.spotTaken.get(id) ?? 0);
    return u?.owner;
  }
  /** Is this metal spot free, as far as the player knows? An enemy extractor nobody has seen does not count. */
  spotLooksFree(player: number, s: { id: string; x: number; z: number }): boolean {
    for (const g of this.players[player]!.ghosts.values()) if (wasOnce(g.def, "mex") && dist(g.x - s.x, g.z - s.z) < CELL) return false;
    return this.spotOwner(s.id) !== player;
  }

  canPlace(def: DefId, x: number, z: number, margin = 0): boolean {
    const cells = this.footprint(def, x, z, margin);
    if (!cells) return false;
    for (const c of cells) if (this.nav.blocked(c)) return false;
    const half = (DEFS[def].size * CELL) / 2;
    if (def === "mex") {
      const s = this.spotAt(x, z, 1);
      return !!s && this.spotOwner(s.id) === undefined;
    }
    return !this.map.spots.some((s) => Math.abs(s.x - x) < half + CELL && Math.abs(s.z - z) < half + CELL);
  }

  /** Legal place for a building near a point, leaving lanes between buildings. Used by both AIs. `planned`: buildings that do not stand there yet, to keep clear of. */
  findPlacement(def: DefId, x: number, z: number, maxR = 340, planned: { def: DefId; x: number; z: number }[] = []): { x: number; z: number } | null {
    const taken = new Set(planned.flatMap((q) => this.footprint(q.def, q.x, q.z) ?? [])), clear = (cells: number[] | null) => !cells?.some((c) => taken.has(c));
    if (def === "mex") {
      const free = this.map.spots.filter((s) => this.spotOwner(s.id) === undefined && dist(s.x - x, s.z - z) <= maxR && clear(this.footprint(def, s.x, s.z)));
      free.sort((a, b) => dist(a.x - x, a.z - z) - dist(b.x - x, b.z - z));
      return free[0] ? { x: free[0].x, z: free[0].z } : null;
    }
    const margin = DEFS[def].size >= 5 ? 2 : 1;
    for (let r = 0; r <= maxR; r += CELL * 1.5) {
      const n = Math.max(1, Math.floor((Math.PI * 2 * r) / (CELL * 2)));
      const phase = r * 0.7;
      for (let k = 0; k < n; k++) {
        const a = phase + (k / n) * Math.PI * 2;
        const p = this.snap(def, x + Math.cos(a) * r, z + Math.sin(a) * r);
        if (this.canPlace(def, p.x, p.z, margin) && clear(this.footprint(def, p.x, p.z, margin))) return p;
      }
    }
    return null;
  }

  // ----------------------------------------------------------------- commands

  /** The only way anyone (human, script, LLM) changes the game. Returns an error text or null. `from` is only for `watch`, and `took` gets the units that have the order now. */
  issue(player: number, cmd: Command, from?: From, took: number[] = []): string | null {
    const answer = this.obey(player, cmd, took);
    this.watch?.({ e: "command", player, cmd, answer, took: !answer && "units" in cmd && took.length < new Set(cmd.units).size ? took : null, from });
    return answer;
  }

  /** @param took gets the units that have the order now */
  private obey(player: number, cmd: Command, took: number[]): string | null {
    const over = this.overFor(player);
    if (over) return over;
    if (cmd.c === "produce" || cmd.c === "repeat" || cmd.c === "rally") {
      const f = this.get(cmd.factory);
      if (!f || f.owner !== player || f.def.cls !== "building") return "not your factory"; // the same words for all of these, so that an id gives nothing away
      if (cmd.c !== "produce" && !f.def.build) return `${f.def.id} makes no units`;
      if (cmd.c === "repeat") f.repeat = cmd.on;
      else if (cmd.c === "rally") f.rally = { x: cmd.x, z: cmd.z };
      else {
        if (f.def.id === cmd.def) return `already ${oneOf(cmd.def)}`;
        if (!offers(f.def).includes(cmd.def)) return `${f.def.id} cannot build ${cmd.def}`;
        if (cmd.count > 0 && DEFS[cmd.def].from) {
          if (onOrder(f, cmd.def)) return `${cmd.def} is already on order there`;
          f.queue.push({ def: cmd.def, n: 1 }); // once is enough, however many were asked for
        } else if (cmd.count > 0) {
          const last = f.queue[f.queue.length - 1];
          if (last?.def === cmd.def) last.n = Math.min(99, last.n + cmd.count);
          else f.queue.push({ def: cmd.def, n: Math.min(99, cmd.count) });
        } else {
          let left = -cmd.count;
          for (let i = f.queue.length - 1; i >= 0 && left > 0; i--) {
            const q = f.queue[i]!;
            if (q.def !== cmd.def) continue;
            const take = Math.min(left, q.n);
            q.n -= take; left -= take;
            if (q.n <= 0) f.queue.splice(i, 1);
          }
          if (left > 0 && f.making?.def === cmd.def) {
            const d = DEFS[cmd.def], p = this.players[player]!;
            // a unit that is called off is lost, but what went into an upgrade comes back, as far as there is room
            const { metal, energy } = p, { progress } = f.making;
            if (d.from) { p.metal = Math.min(p.capM, p.metal + d.metal * f.making.progress); p.energy = Math.min(p.capE, p.energy + d.energy * f.making.progress); }
            f.making = null;
            this.watch?.({ e: "calledOff", f, def: d, progress, metal: p.metal - metal, energy: p.energy - energy });
          }
        }
      }
      return null;
    }
    const us = [...new Set(cmd.units)].map((id) => this.get(id)).filter((u): u is Unit => !!u && u.owner === player && u.def.cls !== "building" && u.progress >= 1);
    if (!us.length) return "no such units";
    if (cmd.c === "stop") {
      for (const u of us) { u.orders = []; u.target = 0; u.job = null; this.rest(u); took.push(u.id); }
      return null;
    }
    const o = cmd.order, share = this.share(player, us, o, cmd.queue, cmd.slots);
    if (typeof share === "string") return share;
    if (o.t === "build") {
      const p = this.siteOf(o)!, same = this.units.find((v) => !v.dead && v.owner === player && wasOnce(v.def, o.def) && dist(v.x - p.x, v.z - p.z) < 2);
      if (!same && !this.canPlace(o.def, p.x, p.z)) return `${o.def} does not fit there`;
    }
    for (const { u, orders, more } of share) {
      if (!more) {
        if (!cmd.queue) { u.orders = []; u.target = 0; u.job = null; }
        u.arrived = false; u.stuck = 0; u.lastD = 1e9; u.hasWay = false;
      }
      u.orders.push(...orders);
      if (orders.length) took.push(u.id);
    }
    return null;
  }

  private overFor(player: number): string { return this.over || !this.players[player]?.alive ? "the match is over for you" : ""; }

  /**
   * What an order comes down to for each unit that takes it. A text says why nobody does.
   * It changes nothing, so the route preview asks here too. It does not say if a building
   * fits: that can depend on something the player has not seen. With an empty list of slots
   * everyone goes to the same place.
   */
  share(player: number, us: Unit[], o: Order, queue = false, slots?: { x: number; z: number }[]): string | { u: Unit; orders: Order[]; /** adds a point to a patrol that goes on */ more: boolean }[] {
    const over = this.overFor(player);
    if (over) return over;
    const give = (u: Unit, ...orders: Order[]) => ({ u, orders: queue && u.orders.length >= MAX_ORDERS ? orders.slice(1) : orders, more: false });
    switch (o.t) {
      case "build": {
        const p = this.siteOf(o);
        if (!p) return "an extractor needs a metal spot";
        const bs = us.filter((u) => u.def.build?.options.includes(o.def));
        if (!bs.length) return `those units cannot build ${o.def}`;
        return bs.map((u) => give(u, { t: "build", def: o.def, x: p.x, z: p.z }));
      }
      case "attack": case "overcharge": {
        const v = this.get(o.target);
        const known = v && (this.detects(player, v) || this.players[player]!.ghosts.has(v.id));
        if (!v || !known || v.owner === player) return "no such enemy in sight";
        const able = us.filter((u) => u.def.weapon && (o.t === "attack" || u.def.id === "commander"));
        if (!able.length) return "those units cannot attack";
        return able.map((u) => give(u, canHit(u, v) ? { ...o } : { t: "attackMove", x: v.x, z: v.z }));
      }
      case "guard": case "repair": {
        const v = this.get(o.target);
        if (!v || v.owner !== player) return "no such unit of yours";
        return us.filter((u) => u !== v).map((u) => give(u, { t: u.def.build ? o.t : "guard", target: v.id }));
      }
      case "reclaim": {
        if (!this.wrecks.has(o.target)) return "no such wreck";
        const bs = us.filter((u) => u.def.build);
        if (!bs.length) return "only builders reclaim";
        return bs.map((u) => give(u, { ...o }));
      }
      default: {
        const x = clampW(o.x, this.world), z = clampW(o.z, this.world), at = slots ?? this.formation(us, x, z);
        return us.map((u, i) => {
          const s = at[i] ?? { x, z };
          if (o.t !== "patrol") return give(u, { t: o.t, x: s.x, z: s.z, fx: slots ? s.x : x, fz: slots ? s.z : z });
          const to: Order = { t: "patrol", x: s.x, z: s.z, fx: x, fz: z };
          return u.orders.some((q) => q.t === "patrol") ? { u, orders: [to], more: true } : give(u, { t: "patrol", x: u.x, z: u.z }, to);
        });
      }
    }
  }

  /** Where the building of an order goes: on the grid, and an extractor on the metal spot nearby. */
  private siteOf(o: Extract<Order, { t: "build" }>): { x: number; z: number } | undefined {
    const s = o.def === "mex" ? this.spotAt(o.x, o.z, 40) : this.snap(o.def, o.x, o.z);
    return s && { x: s.x, z: s.z };
  }

  /** One slot per unit in a block around the goal, matched so paths do not cross. */
  private formation(us: Unit[], x: number, z: number): { x: number; z: number }[] {
    if (us.length === 1) return [{ x, z }];
    let cx = 0, cz = 0, r = 0;
    for (const u of us) { cx += u.x; cz += u.z; r = Math.max(r, Math.min(u.def.radius, 12)); }
    cx /= us.length; cz /= us.length;
    let dx = x - cx, dz = z - cz;
    const L = dist(dx, dz) || 1;
    dx /= L; dz /= L;
    const gapW = r * 2.6, cols = Math.ceil(Math.sqrt(us.length * 2)), rows = Math.ceil(us.length / cols);
    const side = (u: Unit) => (u.x - cx) * dz - (u.z - cz) * dx;
    const depth = (u: Unit) => (u.def.weapon ? -u.def.weapon.range : -999); // short range in front
    const order = us.map((_, i) => i).sort((a, b) => depth(us[b]!) - depth(us[a]!));
    const out: { x: number; z: number }[] = new Array(us.length);
    for (let row = 0; row < rows; row++) {
      const line = order.slice(row * cols, (row + 1) * cols).sort((a, b) => side(us[a]!) - side(us[b]!));
      line.forEach((i, k) => {
        const s = (k - (line.length - 1) / 2) * gapW, d = ((rows - 1) / 2 - row) * gapW;
        let px = clampW(x + dz * s + dx * d, this.world), pz = clampW(z - dx * s + dz * d, this.world);
        if (us[i]!.def.cls === "ground" && this.nav.blockedAt(px, pz)) {
          const f = this.nav.nearestFree(px, pz);
          if (f >= 0) ({ x: px, z: pz } = this.nav.center(f));
        }
        out[i] = { x: px, z: pz };
      });
    }
    return out;
  }

  // --------------------------------------------------------------------- step

  step(): void {
    this.tick++;
    this.nav.beginTick();
    this.rebuildGrid();
    for (const u of this.units) { u.px = u.x; u.pz = u.z; u.py = u.y; u.pheading = u.heading; u.pturret = u.turret; }
    this.findRings();
    for (const u of this.units) {
      if (u.dead || u.progress < 1) continue;
      if (u.def.cls === "building") { if (u.def.build || u.def.grows) this.stepFactory(u); }
      else this.think(u);
    }
    for (const p of this.players) if (p.alive) this.stepEconomy(p);
    for (const u of this.units) if (!u.dead && u.progress >= 1) { if (u.def.weapon) this.stepWeapon(u); else if (u.def.build && u.def.cls === "ground") this.lookAhead(u); }
    for (const u of this.units) {
      if (u.dead) continue;
      if (u.def.cls === "ground") this.moveGround(u);
      else if (u.def.cls === "air") this.moveAir(u);
    }
    this.separate();
    this.stepProjectiles();
    if (this.tick % 4 === 0) this.updateFog();
    if (this.units.some((u) => u.dead)) {
      for (const u of this.units) if (u.dead) this.byId.delete(u.id);
      this.units = this.units.filter((u) => !u.dead);
    }
    if (this.projectiles.some((p) => p.dead)) this.projectiles = this.projectiles.filter((p) => !p.dead);
    if (!this.over) {
      const alive = this.players.filter((p) => p.alive);
      if (alive.length <= 1 && this.players.length > 1) this.over = { winner: alive[0]?.id ?? -1 };
    }
  }

  private rebuildGrid(): void {
    if (this.next.length < this.units.length) this.next = new Int32Array(this.units.length * 2);
    this.head.fill(-1);
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i]!;
      const g = gridCell(u.x, u.z, this.gw);
      this.next[i] = this.head[g]!;
      this.head[g] = i;
    }
  }

  /** Visit live units whose grid cell touches the circle. Callers still check distance. */
  near(x: number, z: number, r: number, f: (u: Unit) => void): void {
    const { gw } = this, c0 = Math.max(0, Math.floor((x - r) / GRID)), c1 = Math.min(gw - 1, Math.floor((x + r) / GRID));
    const r0 = Math.max(0, Math.floor((z - r) / GRID)), r1 = Math.min(gw - 1, Math.floor((z + r) / GRID));
    for (let row = r0; row <= r1; row++)
      for (let c = c0; c <= c1; c++)
        for (let i = this.head[row * gw + c]!; i >= 0; i = this.next[i]!) {
          const u = this.units[i];
          if (u && !u.dead) f(u);
        }
  }

  // ------------------------------------------------------------------ economy

  private stepFactory(f: Unit): void {
    if (f.making) return;
    // an upgrade adds no unit, so at the limit it goes ahead of the units that wait
    const i = this.players[f.owner]!.count < UNIT_CAP ? 0 : f.queue.findIndex((q) => DEFS[q.def].from), q = f.queue[i];
    if (!q) return;
    f.making = { def: q.def, progress: 0 };
    this.watch?.({ e: "making", f });
    if (--q.n <= 0) f.queue.splice(i, 1);
    if (f.repeat && !DEFS[q.def].from) {
      const last = f.queue[f.queue.length - 1];
      if (last?.def === q.def) last.n++;
      else f.queue.push({ def: q.def, n: 1 });
    }
  }

  private stepEconomy(p: Player): void {
    let incM = 0, incE = 0, wreckM = 0, capM = 0, capE = 0, useM = 0, useE = 0;
    p.count = 0;
    const jobs: { work: number; metal: number; energy: number; add: (f: number) => void }[] = [];
    const work = (power: number, d: UnitDef, add: (f: number) => void) => {
      const f = (power * TICK) / d.work;
      jobs.push({ work: f, metal: f * d.metal, energy: f * d.energy, add });
    };
    for (const u of this.units) {
      if (u.dead || u.owner !== p.id) continue;
      p.count++;
      if (u.progress < 1) continue;
      const d = u.def;
      if (d.makes) { incM += d.makes.metal * p.incomeMul; incE += d.makes.energy * p.incomeMul; }
      if (d.store) { capM += d.store.metal; capE += d.store.energy; }
      if (d.convert && p.energy > p.capE * 0.5) { useE += d.convert.energy; incM += d.convert.metal; }
      if (u.making) {
        const m = u.making;
        work((d.build ?? d.grows)!.power, DEFS[m.def], (f) => { m.progress += f; });
      }
      if (u.job) {
        const j = u.job, pw = d.build!.power;
        if (j.kind === "reclaim") {
          const w = this.wrecks.get(j.id);
          if (w) { const got = Math.min(w.metal, pw * 2.5 * TICK); w.metal -= got; incM += got / TICK; wreckM += got / TICK; if (w.metal <= 0) this.wrecks.delete(w.id); }
        } else {
          const v = this.get(j.id);
          if (!v) continue;
          if (j.kind === "site") {
            if (v.progress < 1) work(pw, v.def, (f) => { v.progress += f; v.hp = Math.min(v.def.hp, v.hp + f * v.def.hp); });
          } else if (j.kind === "repair") v.hp = Math.min(v.def.hp, v.hp + (v.def.hp / v.def.work) * pw * 0.7 * TICK);
          else if (v.making) { const m = v.making; work(pw, DEFS[m.def], (f) => { m.progress += f; }); }
        }
      }
    }
    p.metal += incM * TICK;
    p.energy += (incE - useE) * TICK;
    let wantM = 0, wantE = 0;
    for (const j of jobs) { wantM += j.metal; wantE += j.energy; }
    // everything slows down together when a resource runs dry, as in Supreme Commander
    const eff = Math.max(0, Math.min(1, wantM > 0 ? p.metal / wantM : 1, wantE > 0 ? p.energy / wantE : 1));
    for (const j of jobs) j.add(j.work * eff);
    p.metal = Math.min(capM, Math.max(0, p.metal - wantM * eff));
    p.energy = Math.min(capE, Math.max(0, p.energy - wantE * eff));
    p.stats.metalMade += incM * TICK;
    Object.assign(p, { capM, capE, incM, wreckM, incE, useM: wantM / TICK, useE: useE + wantE / TICK, eff });

    for (const u of [...this.units]) {
      if (u.dead || u.owner !== p.id) continue;
      if (u.making && u.making.progress >= 1) this.finishUnit(u);
      else if (u.def.cls === "building" && u.progress >= 1 && u.progress !== 1) {
        u.progress = 1;
        this.watch?.({ e: "finished", u });
        this.finishBuilding(u);
      }
    }
  }

  private finishBuilding(u: Unit): void {
    this.players[u.owner]!.stats.built++;
    this.fx.push({ k: "done", owner: u.owner, x: u.x, z: u.z, def: u.def.id });
    this.tell(u.owner, "built", u, `${u.def.id} finished`);
  }

  private finishUnit(f: Unit): void {
    const def = DEFS[f.making!.def], p = this.players[f.owner]!;
    f.making = null;
    if (def.from) {
      const was = f.def;
      f.hp *= def.hp / was.hp; f.def = def;
      this.watch?.({ e: "upgraded", u: f, was });
      return this.finishBuilding(f);
    }
    const to = f.rally ?? { x: this.world / 2, z: this.world / 2 };
    const a = Math.atan2(to.x - f.x, to.z - f.z), r = (f.def.size * CELL) / 2 + def.radius + 8;
    let x = f.x + Math.sin(a) * r, z = f.z + Math.cos(a) * r;
    if (def.cls === "ground") {
      const c = this.nav.nearestFree(x, z);
      if (c >= 0 && this.nav.blockedAt(x, z)) ({ x, z } = this.nav.center(c));
    } else { x = f.x; z = f.z; }
    const u = this.spawn(def.id, f.owner, x, z, 1);
    u.heading = u.pheading = u.turret = u.pturret = a;
    p.stats.built++;
    this.watch?.({ e: "finished", u, f });
    this.fx.push({ k: "done", owner: p.id, x, z, def: def.id });
    if (f.rally) u.orders.push({ t: "move", x: f.rally.x + this.rng.range(-26, 26), z: f.rally.z + this.rng.range(-26, 26), fx: f.rally.x, fz: f.rally.z });
    else u.orders.push({ t: "move", x: f.x + Math.sin(a) * (r + 40), z: f.z + Math.cos(a) * (r + 40) });
    u.orders = u.orders.map((o) => ("x" in o ? { ...o, x: clampW(o.x, this.world), z: clampW(o.z, this.world) } : o));
  }

  // ------------------------------------------------------------------- orders

  private rest(u: Unit): void { u.hasGoal = false; u.ax = u.x; u.az = u.z; }
  private done(u: Unit): void {
    u.orders.shift();
    u.arrived = false; u.stuck = 0; u.lastD = 1e9; u.hasWay = false; u.job = null;
    if (!u.orders.length) this.rest(u);
  }
  private go(u: Unit, x: number, z: number, stop: number, fx = x, fz = z): void {
    // measured from where the goal last counted as new, not from the last tick: something that walks gets only a little ahead in one, and whoever follows it is neither stuck nor there
    if (!u.hasGoal || dist(u.fromX - x, u.fromZ - z) > 6) { u.arrived = false; u.hasWay = false; u.stuck = 0; u.lastD = 1e9; u.fromX = x; u.fromZ = z; }
    u.hasGoal = true; u.gx = x; u.gz = z; u.fx = fx; u.fz = fz; u.stop = stop;
  }

  /** Whom a unit goes after for as long as both live. */
  private leader(u: Unit): Unit | undefined { const o = u.orders[0]; return o?.t === "guard" || o?.t === "repair" ? this.get(o.target) : undefined; }
  /** In a ring everybody ahead walks, so nobody would ever get there. One of each ring stands and the others gather around it: one that needs repair, so that its builder gets to it, or else the oldest. */
  private findRings(): void {
    this.anchors.clear();
    const from = new Map<Unit, Unit>(); // each unit looked at, and where that walk along the orders began
    for (const u of this.units) {
      let v: Unit | undefined = u, w: Unit | undefined;
      while (v && !from.has(v) && (w = this.leader(v))) { from.set(v, u); v = w; }
      if (!v || from.get(v) !== u) continue;
      const ring = [v];
      for (w = this.leader(v)!; w !== v; w = this.leader(w)!) ring.push(w);
      this.anchors.add(ring.reduce((a, b) => (+(b.hp < b.def.hp - 1) - +(a.hp < a.def.hp - 1) || a.id - b.id) > 0 ? b : a));
    }
  }
  private follow(u: Unit, v: Unit, stop: number): void {
    if (!this.anchors.has(u)) this.go(u, v.x, v.z, stop);
    else if (u.hasGoal) this.rest(u);
  }

  private think(u: Unit): void {
    const o = u.orders[0];
    u.job = null;
    if (!o) return this.idle(u);
    switch (o.t) {
      case "move":
        this.go(u, o.x, o.z, u.def.cls === "air" ? 45 : 4, o.fx, o.fz);
        if (u.arrived) this.done(u);
        return;
      case "attackMove": case "patrol": {
        const v = u.def.weapon ? this.get(u.target) : undefined;
        if (v && u.def.cls === "ground") { this.engage(u, v); return; }
        if (v) { this.go(u, v.x, v.z, 0); return; }
        this.go(u, o.x, o.z, u.def.cls === "air" ? 60 : 6, o.fx, o.fz);
        if (u.arrived) { if (o.t === "patrol") u.orders.push(o); this.done(u); }
        return;
      }
      case "attack": {
        const v = this.get(o.target);
        if (!v || v.owner === u.owner) return this.done(u);
        u.target = v.id;
        if (this.detects(u.owner, v)) this.engage(u, v);
        else {
          const g = this.players[u.owner]!.ghosts.get(v.id);
          if (g) this.go(u, g.x, g.z, REACH.look(u));
          else if (!u.hasGoal || u.arrived) return this.done(u); // lost it: finish the walk to where it was
        }
        return;
      }
      case "overcharge": {
        const v = this.get(o.target);
        if (!v || !this.detects(u.owner, v)) return this.done(u);
        if (dist(u.x - v.x, u.z - v.z) > REACH.overcharge(v.def.radius)) return this.go(u, v.x, v.z, OVERCHARGE.range * 0.9);
        u.hasGoal = false;
        const p = this.players[u.owner]!;
        if (u.overcharge > 0 || p.energy < OVERCHARGE.energy) return;
        p.energy -= OVERCHARGE.energy;
        u.overcharge = OVERCHARGE.cooldown;
        u.turret = Math.atan2(v.x - u.x, v.z - u.z);
        this.fx.push({ k: "beam", by: u.id, owner: u.owner, x0: u.x, y0: u.y + u.def.height * 0.8, z0: u.z, x1: v.x, y1: v.y + v.def.height * 0.4, z1: v.z, big: 4 });
        this.fx.push({ k: "boom", x: v.x, y: v.y + 4, z: v.z, big: 2.4 });
        this.splash(u, v.x, v.z, OVERCHARGE.splash, OVERCHARGE.damage, "ground", v);
        return this.done(u);
      }
      case "guard": {
        const v = this.get(o.target);
        if (!v) return this.done(u);
        if (u.def.build && this.assist(u, v)) return;
        const e = u.def.weapon ? this.get(u.target) : undefined;
        if (e && u.def.cls === "ground" && gap(v, e) < 260) return this.engage(u, e);
        if (dist(u.x - v.x, u.z - v.z) > REACH.guard(v.def.radius)) this.follow(u, v, v.def.radius + 34);
        else u.hasGoal = false;
        return;
      }
      case "repair": {
        const v = this.get(o.target);
        if (!v || !u.def.build) return this.done(u);
        if (!this.assist(u, v)) { if (v.def.build || v.queue.length) { if (dist(u.x - v.x, u.z - v.z) > REACH.help(u, v.def.radius)) this.follow(u, v, u.def.build.range * 0.8 + v.def.radius); else u.hasGoal = false; } else this.done(u); }
        return;
      }
      case "reclaim": {
        const w = this.wrecks.get(o.target);
        if (!w) {
          // keep going through the wreck field
          let best: Wreck | undefined, bd = 150;
          for (const k of this.wrecks.values()) { const d = dist(k.x - u.x, k.z - u.z); if (d < bd && this.players[u.owner]!.explored[this.nav.cell(k.x, k.z)]) { bd = d; best = k; } }
          if (!best) return this.done(u);
          u.orders[0] = { t: "reclaim", target: best.id };
          return;
        }
        if (dist(w.x - u.x, w.z - u.z) > REACH.reclaim(u)) this.go(u, w.x, w.z, u.def.build!.range * 0.85);
        else { u.hasGoal = false; u.job = { kind: "reclaim", id: w.id }; }
        return;
      }
      case "build": return this.build(u, o);
    }
  }

  private build(u: Unit, o: Extract<Order, { t: "build" }>): void {
    const def = DEFS[o.def];
    if (o.site) {
      const s = this.get(o.site);
      if (!s || s.progress >= 1) return this.done(u);
    }
    const reach = REACH.build(u, def.radius);
    if (dist(u.x - o.x, u.z - o.z) > reach) {
      this.go(u, o.x, o.z, reach * 0.88);
      if (u.arrived) this.done(u); // it cannot get that near
      return;
    }
    u.hasGoal = false;
    if (!o.site) {
      const same = this.units.find((v) => !v.dead && v.owner === u.owner && wasOnce(v.def, o.def) && dist(v.x - o.x, v.z - o.z) < 2);
      if (same) { o.site = same.id; return; }
      if (!this.canPlace(o.def, o.x, o.z)) return this.done(u);
      const s = this.raise(o.def, u.owner, o.x, o.z, 0.001);
      o.site = s.id;
      this.watch?.({ e: "started", u: s });
    }
    u.job = { kind: "site", id: o.site };
  }

  /** Put a builder to work on whatever this friendly unit needs. False when it needs nothing. */
  private assist(u: Unit, v: Unit): boolean {
    const need = this.need(v);
    if (!need) return false;
    const { kind, on } = need;
    if (dist(u.x - on.x, u.z - on.z) > REACH.help(u, on.def.radius)) {
      const stop = u.def.build!.range * 0.85 + on.def.radius * 0.7;
      if (on === v) this.follow(u, v, stop); else this.go(u, on.x, on.z, stop);
    } else { u.hasGoal = false; u.job = { kind, id: on.id }; }
    return true;
  }
  /** What a builder finds to do at a unit of its own side: on the unit itself, or on what that one is building. */
  need(v: Unit): { kind: "site" | "repair" | "factory"; on: Unit } | null {
    if (v.progress < 1) return { kind: "site", on: v };
    if (v.hp < v.def.hp - 1) return { kind: "repair", on: v };
    if (v.making) return { kind: "factory", on: v };
    const on = v.job && (v.job.kind === "site" || v.job.kind === "factory") ? this.get(v.job.id) : undefined;
    return on ? { kind: v.job!.kind as "site" | "factory", on } : null;
  }

  private engage(u: Unit, v: Unit): void {
    const w = u.def.weapon!;
    if (u.def.cls === "air") return this.go(u, v.x, v.z, 0);
    if (dist(u.x - v.x, u.z - v.z) > REACH.attack(u, v.def.radius)) this.go(u, v.x, v.z, w.range * 0.85 + v.def.radius * 0.7);
    else if (dist(u.x - v.x, u.z - v.z) < REACH.tooNear(u)) {
      const to = backOff(u, v, this.world);
      this.go(u, to.x, to.z, 4);
    } else u.hasGoal = false;
  }

  private idle(u: Unit): void {
    if (u.def.build) {
      // lend a hand to anything unfinished or damaged within reach, without walking off
      if ((this.tick + u.id) % 5 === 0 || u.target) {
        let best: Unit | undefined;
        this.near(u.x, u.z, u.def.build.range + 40, (v) => {
          if (v.owner !== u.owner || v === u || gap(u, v) > u.def.build!.range) return;
          if (v.progress < 1 || (v.hp < v.def.hp - 1 && this.tick - v.lastHit > 30)) if (!best || v.progress < best.progress) best = v;
        });
        u.pass = best ? best.id : 0;
      }
      const v = this.get(u.pass);
      if (v && (v.progress < 1 || v.hp < v.def.hp - 1) && gap(u, v) <= u.def.build.range) u.job = { kind: v.progress < 1 ? "site" : "repair", id: v.id };
      u.hasGoal = false;
      return;
    }
    if (!u.def.weapon) return;
    const v = this.get(u.target);
    if (u.def.cls === "air") { if (v) this.go(u, v.x, v.z, 0); else u.hasGoal = false; return; }
    if (v && dist(v.x - u.ax, v.z - u.az) < u.def.weapon.range + 150) this.engage(u, v);
    else if (dist(u.x - u.ax, u.z - u.az) > 40) this.go(u, u.ax, u.az, 12);
    else u.hasGoal = false;
  }

  /** Where a builder at work looks: at what it works on. */
  private workAt(u: Unit): number | null {
    const on = u.job && (u.job.kind === "reclaim" ? this.wrecks.get(u.job.id) : this.get(u.job.id));
    return on ? Math.atan2(on.x - u.x, on.z - u.z) : null;
  }
  /** Turn the upper body, or the arm, to its work. With none: the way the unit walks. */
  private lookAhead(u: Unit): void {
    const work = this.workAt(u);
    u.turret = work === null ? turnTo(u.turret, u.heading, 3 * TICK) : turnTo(u.turret, work, 5 * TICK);
  }

  // ------------------------------------------------------------------ weapons

  /** The best target within `r`, of those that pass `only`. */
  private acquire(u: Unit, r: number, only?: (v: Unit) => boolean): number {
    let best = 0, score = Infinity;
    this.near(u.x, u.z, r + 45, (v) => {
      if (v.owner === u.owner || !canHit(u, v) || (only && !only(v))) return;
      const g = gap(u, v);
      if (g > r || (u.def.weapon!.minRange && g < u.def.weapon!.minRange)) return;
      if (!this.detects(u.owner, v)) return;
      const s = (g + 25) * (v.def.weapon && v.def.id !== "scout" ? 1 : 1.7) * (v.progress < 1 ? 1.4 : 1);
      if (s < score) { score = s; best = v.id; }
    });
    return best;
  }

  private stepWeapon(u: Unit): void {
    const w = u.def.weapon!, o = u.orders[0];
    u.reload -= TICK;
    if (u.overcharge > 0) u.overcharge -= TICK;
    let v = this.get(u.target);
    const forced = o?.t === "attack" && o.target === u.target, roams = u.def.cls !== "building" && (!o || o.t === "attackMove" || o.t === "patrol" || o.t === "guard");
    const keep = roams ? Math.max(w.range, u.def.vision) * 1.15 : w.range;
    if (v && !forced) {
      if (gap(u, v) > keep || !this.detects(u.owner, v) || !canHit(u, v)) { v = undefined; u.target = 0; }
    } else if (!v) u.target = 0;
    // what does less to units goes for a building in reach first, also with a unit in range
    const wrecker = w.toUnits !== undefined && w.toUnits < w.damage;
    if (wrecker && w.kind === "bomb" && !forced && (!roams || o?.t === "guard")) {
      // on the way somewhere, or on guard, it flies to no target. A building it is about to cross comes before a unit within reach: the next bomb is 8 s away
      u.target = this.acquire(u, w.range, (b) => isBuilding(b) && this.below(u, b))
        || this.acquire(u, w.range + u.def.speed * KEEP_BOMB, (b) => isBuilding(b) && this.crosses(u, b))
        || this.acquire(u, w.range, (b) => this.below(u, b));
      return this.stepBomber(u, this.get(u.target));
    }
    if (!forced && (this.tick + u.id) % 4 === 0) {
      if (wrecker && !isBuilding(v)) { const b = this.acquire(u, keep, isBuilding); if (b) { u.target = b; v = this.get(b); } }
      // something already in range beats something further out
      const inRange = v && gap(u, v) <= w.range && !(w.minRange && gap(u, v) < w.minRange);
      if (!inRange) {
        let t = this.acquire(u, w.range, wrecker && isBuilding(v) ? isBuilding : undefined);
        if (!t && !v && roams && !u.def.build) t = this.acquire(u, Math.max(w.range, u.def.cls === "air" ? u.def.vision * 1.4 : u.def.vision));
        if (t) { u.target = t; v = this.get(t); }
      }
    }
    if (w.kind === "bomb") return this.stepBomber(u, v);
    if (!v) { if (u.def.cls !== "building") this.lookAhead(u); return; }
    const d = dist(v.x - u.x, v.z - u.z), want = Math.atan2(v.x - u.x, v.z - u.z);
    if (u.def.cls === "air") u.turret = u.heading;
    else u.turret = turnTo(u.turret, want, 5 * TICK);
    if (u.reload > 0 || gap(u, v) > w.range || (w.minRange && d < w.minRange)) return;
    if (Math.abs(angleDiff(u.turret, want)) > (u.def.cls === "air" ? 0.6 : 0.2)) return;
    if (!this.detects(u.owner, v)) return;
    u.reload = w.reload * this.rng.range(0.94, 1.06);
    this.fire(u, v);
  }

  /** Whether it is within a bomb's reach. The bomb falls where it is now, so what moves can get away. */
  private below(u: Unit, v: Unit): boolean { return dist(v.x - u.x, v.z - u.z) <= bombReach(u, v); }
  /** Whether a bomber passes over it within `KEEP_BOMB`, on its heading or on the line to where it flies: in a turn the heading misses what it will cross. */
  private crosses(u: Unit, v: Unit): boolean {
    const x = v.x - u.x, z = v.z - u.z;
    const on = (a: number) => {
      const sin = Math.sin(a), cos = Math.cos(a), ahead = x * sin + z * cos;
      // top speed: one that circles what it guards is slower, and speeds up when it leaves
      return ahead > 0 && ahead <= u.def.speed * KEEP_BOMB && Math.abs(x * cos - z * sin) <= bombReach(u, v);
    };
    return on(u.heading) || (u.hasGoal && on(Math.atan2(u.gx - u.x, u.gz - u.z)));
  }
  private stepBomber(u: Unit, v: Unit | undefined): void {
    u.turret = u.heading;
    if (!v || u.reload > 0 || !this.below(u, v)) return;
    u.reload = u.def.weapon!.reload;
    u.pass = 1.9;
    this.fire(u, v);
  }

  private fire(u: Unit, v: Unit): void {
    const w = u.def.weapon!, sin = Math.sin(u.turret), cos = Math.cos(u.turret), r = u.def.radius;
    const x = u.x + sin * r * 1.2, z = u.z + cos * r * 1.2;
    const y = u.y + (u.def.cls === "air" ? 0 : u.def.height * 0.8), ty = v.y + v.def.height * 0.45;
    const big = Math.min(2.2, 0.35 + w.damage / 260);
    this.fx.push({ k: "muzzle", by: u.id, kind: w.kind, x, y, z, big });
    if (w.kind === "laser") {
      this.fx.push({ k: "beam", by: u.id, owner: u.owner, x0: x, y0: y, z0: z, x1: v.x, y1: ty, z1: v.z, big });
      if (w.splash) this.splash(u, v.x, v.z, w.splash, w.damage, w.hits, v);
      else this.hurt(v, w.damage, u.owner, u);
      return;
    }
    let tx = v.x, tz = v.z;
    const d = dist(tx - x, tz - z), flight = w.kind === "bomb" ? 0.8 : Math.max(0.1, d / w.speed);
    if (w.kind === "shell" || w.kind === "arty") {
      // lead a moving target; artillery also scatters
      const lead = w.kind === "arty" ? 0.7 : 0.95;
      tx += Math.sin(v.heading) * v.speed * flight * lead;
      tz += Math.cos(v.heading) * v.speed * flight * lead;
      const s = w.kind === "arty" ? 13 : 3;
      tx += this.rng.range(-s, s); tz += this.rng.range(-s, s);
    }
    const p: Projectile = {
      id: this.nextId++, kind: w.kind, owner: u.owner, x, y, z, px: x, py: y, pz: z, sx: x, sy: y, sz: z, tx, ty, tz,
      t: 0, dur: flight, speed: w.speed, target: w.kind === "missile" ? v.id : 0, damage: w.damage, toUnits: w.toUnits ?? w.damage, splash: w.splash, hits: w.hits, dead: false, by: u,
    };
    this.projectiles.push(p);
    this.watch?.({ e: "fired", p, at: v });
  }

  private stepProjectiles(): void {
    for (const p of this.projectiles) {
      p.px = p.x; p.py = p.y; p.pz = p.z;
      p.t += TICK;
      if (p.kind === "missile") {
        const v = this.get(p.target);
        if (v) { p.tx = v.x; p.ty = v.y + v.def.height * 0.4; p.tz = v.z; }
        const dx = p.tx - p.x, dy = p.ty - p.y, dz = p.tz - p.z, d = Math.hypot(dx, dy, dz), s = p.speed * TICK;
        if (d <= s || p.t > 5) {
          p.x = p.tx; p.y = p.ty; p.z = p.tz;
          p.dead = true;
          if (d <= s) { if (p.splash) this.splash(p.by, p.x, p.z, p.splash, p.damage, p.hits, v); else if (v) this.hurt(v, p.damage, p.owner, p.by); }
          this.fx.push({ k: "boom", x: p.x, y: p.y, z: p.z, big: 0.5 });
        } else { p.x += (dx / d) * s; p.y += (dy / d) * s; p.z += (dz / d) * s; }
        continue;
      }
      const k = Math.min(1, p.t / p.dur);
      p.x = p.sx + (p.tx - p.sx) * k;
      p.z = p.sz + (p.tz - p.sz) * k;
      const range = dist(p.tx - p.sx, p.tz - p.sz), arc = p.kind === "arty" ? range * 0.42 : p.kind === "shell" ? range * 0.05 : 0;
      p.y = p.kind === "bomb" ? p.sy + (p.ty - p.sy) * k * k : p.sy + (p.ty - p.sy) * k + arc * 4 * k * (1 - k);
      if (k >= 1) {
        p.dead = true;
        this.fx.push({ k: "boom", x: p.x, y: p.y, z: p.z, big: Math.min(2.2, 0.4 + p.damage / 210) });
        this.splash(p.by, p.x, p.z, Math.max(8, p.splash), p.damage, p.hits, undefined, p.toUnits);
      }
    }
  }

  /** Area damage, full in the centre and half at the rim. Never hits your own side. */
  private splash(by: Unit, x: number, z: number, r: number, dmg: number, hits: "ground" | "air" | "both", direct?: Unit, toUnits = dmg): void {
    const hit: [Unit, number][] = [];
    this.near(x, z, r + 45, (v) => {
      if (v.owner === by.owner || (hits !== "both" && (hits === "air") !== (v.def.cls === "air"))) return;
      const g = dist(v.x - x, v.z - z) - v.def.radius, full = v.def.cls === "building" ? dmg : toUnits;
      if (v === direct) hit.push([v, full]);
      else if (g <= r) hit.push([v, full * (1 - 0.5 * Math.max(0, g) / r)]);
    });
    for (const [v, d] of hit) this.hurt(v, d, by.owner, by);
  }

  /** @param by the side it is to the credit of, or -1. from: who fired, or what blew up */
  private hurt(v: Unit, dmg: number, by: number, from?: Unit): void {
    if (v.dead || (this.over && v.def.id === "commander")) return;
    v.hp -= dmg;
    if (this.tick - v.lastHit > 80) this.tell(v.owner, "attacked", v, `${v.def.id} under attack`);
    v.lastHit = this.tick;
    if (v.hp <= 0) this.kill(v, by, from);
  }

  private kill(v: Unit, by: number, from?: Unit): void {
    if (v.dead) return;
    v.dead = true;
    v.hp = 0;
    const p = this.players[v.owner]!, big = v.def.cls === "building" ? 0.8 + v.def.size * 0.45 : 0.7 + v.def.radius / 9;
    this.fx.push({ k: "boom", x: v.x, y: v.y + v.def.height * 0.4, z: v.z, big, owner: v.owner });
    if (v.cells) this.nav.setOccupied(v.cells, 0);
    if (v.spot) this.spotTaken.delete(v.spot);
    p.stats.lost++;
    this.tell(v.owner, "lost", v, `lost ${v.def.id}`);
    this.watch?.({ e: "lost", u: v, by: from, blast: by < 0 });
    const k = this.players[by];
    if (k && by !== v.owner) {
      k.stats.killed++;
      k.stats.metalKilled += worth(v.def) * v.progress;
      if (this.detects(by, v)) this.tell(by, "killed", v, `destroyed enemy ${v.def.id}`);
    }
    const metal = worth(v.def) * WRECK_SHARE * v.progress;
    if (v.def.cls !== "air" && v.def.id !== "commander" && metal >= 12) {
      const id = this.nextId++;
      this.wrecks.set(id, { id, def: v.def, x: v.x, z: v.z, heading: v.heading, metal, full: metal });
    }
    if (v.def.id === "fusion" && v.progress >= 1) this.blast(v, 130, 1600);
    if (v.def.id === "commander") {
      this.fx.push({ k: "boom", x: v.x, y: v.y + 10, z: v.z, big: 7, owner: v.owner });
      this.blast(v, 120, 1500);
      p.alive = false;
      for (const q of this.players) this.tell(q.id, "end", v, `${p.name}'s commander is destroyed`);
      for (const u of this.units) if (u.owner === v.owner && !u.dead) {
        u.dead = true;
        this.watch?.({ e: "fell", u });
        if (u.cells) this.nav.setOccupied(u.cells, 0);
        if (u.spot) this.spotTaken.delete(u.spot);
        this.fx.push({ k: "boom", x: u.x, y: u.y + 4, z: u.z, big: 0.6 + u.def.radius / 14, owner: u.owner });
      }
    }
  }

  /** Hurts both sides. Commanders are spared, so one explosion cannot decide the match twice. */
  private blast(what: Unit, r: number, dmg: number): void {
    const { x, z } = what, hit: Unit[] = [];
    this.near(x, z, r + 45, (v) => { if (v.def.cls !== "air" && v.def.id !== "commander" && dist(v.x - x, v.z - z) - v.def.radius < r) hit.push(v); });
    for (const v of hit) this.hurt(v, dmg, -1, what);
  }

  private tell(player: number, kind: NewsKind, at: { x: number; z: number; def?: UnitDef }, text: string): void {
    const n = this.players[player]!.news;
    n.push({ tick: this.tick, kind, def: at.def?.id, x: at.x, z: at.z, text });
    if (n.length > 400) n.splice(0, 100);
  }

  // ----------------------------------------------------------------- movement

  private moveGround(u: Unit): void {
    const nav = this.nav;
    if (u.hasGoal && !u.arrived) {
      const d = dist(u.gx - u.x, u.gz - u.z);
      if (d <= u.stop) { u.arrived = true; u.speed = 0; }
      else {
        if (!u.hasWay || (this.tick + u.id) % 3 === 0) this.steer(u, d);
        if ((this.tick + u.id) % 10 === 0) {
          // on the way around a lake the goal can get farther off, so there it is the way left that has to get shorter
          const gain = u.way && u.lastWay ? u.lastWay - u.way : u.lastD - d;
          if (gain < 2.5) u.stuck++; else u.stuck = Math.max(0, u.stuck - 1);
          u.lastD = d; u.lastWay = u.way;
          // close to a crowded goal, or going nowhere for a long time: call it done
          if ((u.stuck >= 3 && d < 90 + u.stop) || u.stuck >= 25) u.arrived = true;
        }
        const want = Math.atan2(u.wx - u.x, u.wz - u.z), off = Math.abs(angleDiff(u.heading, want));
        u.heading = turnTo(u.heading, want, u.def.turn * TICK);
        const top = u.def.speed * (off > 1.7 ? 0 : Math.max(0.15, Math.cos(off))) * Math.min(1, 0.35 + d / 40);
        u.speed += Math.max(-u.def.speed * 4 * TICK, Math.min(u.def.speed * 2 * TICK, top - u.speed));
      }
    } else u.speed = Math.max(0, u.speed - u.def.speed * 4 * TICK);
    if (u.speed > 0.01) {
      const nx = u.x + Math.sin(u.heading) * u.speed * TICK, nz = u.z + Math.cos(u.heading) * u.speed * TICK;
      this.shift(u, nx, nz);
    } else if (u.job) u.heading = turnTo(u.heading, this.workAt(u) ?? u.heading, u.def.turn * TICK); // once it stands: turning before that would change where it stops
    if (nav.blockedAt(u.x, u.z)) {
      // a building went up on top of us: walk out
      const c = nav.nearestFree(u.x, u.z);
      if (c >= 0) { const p = this.nav.center(c), d = dist(p.x - u.x, p.z - u.z) || 1, s = Math.min(d, 60 * TICK); u.x += ((p.x - u.x) / d) * s; u.z += ((p.z - u.z) / d) * s; }
    }
    u.y = this.height(u.x, u.z);
  }

  private steer(u: Unit, d: number): void {
    const nav = this.nav;
    if (!u.hasWay) u.lastWay = 0; // off to a new goal
    u.hasWay = true;
    u.way = 0;
    if (d < 300 && nav.clear(u.x, u.z, u.gx, u.gz)) { u.wx = u.gx; u.wz = u.gz; return; }
    let goal = this.nav.cell(u.fx, u.fz);
    if (nav.blocked(goal)) goal = nav.nearestFree(u.fx, u.fz);
    const w = goal >= 0 ? nav.waypoint(nav.field(goal, nav.cell(u.x, u.z)), u.x, u.z) : null;
    const ahead = w ? dist(w.x - u.x, w.z - u.z) : 0;
    if (w && ahead > 3) {
      u.wx = w.x; u.wz = w.z;
      if (w.left) u.way = ahead + w.left; // with the last cell in sight the distance counts again: a goal in a lake lies beyond it
    }
    else if (w || nav.blockedAt(u.x, u.z)) { u.wx = u.gx; u.wz = u.gz; }
    else u.arrived = true; // no way there
  }

  /** Move with wall sliding. */
  private shift(u: Unit, nx: number, nz: number): void {
    nx = clampW(nx, this.world); nz = clampW(nz, this.world);
    const nav = this.nav;
    if (!nav.blockedAt(nx, nz) || nav.blockedAt(u.x, u.z)) { u.x = nx; u.z = nz; }
    else if (!nav.blockedAt(nx, u.z)) { u.x = nx; u.speed *= 0.9; }
    else if (!nav.blockedAt(u.x, nz)) { u.z = nz; u.speed *= 0.9; }
    else u.speed *= 0.3;
  }

  private moveAir(u: Unit): void {
    if (u.progress < 1) return;
    let want: number | null = null, top = u.def.speed;
    if (!u.def.build && u.pass > 0) u.pass -= TICK;
    else if (u.hasGoal && !u.arrived) {
      const d = dist(u.gx - u.x, u.gz - u.z);
      if (u.stop > 0 && d <= u.stop) { u.arrived = true; u.ax = u.gx; u.az = u.gz; }
      else want = Math.atan2(u.gx - u.x, u.gz - u.z);
      if (d < 45 && u.stop === 0 && u.def.weapon?.kind === "missile") u.pass = 0.7;
    } else {
      top *= 0.55; // hold: circle the anchor
      const d = dist(u.ax - u.x, u.az - u.z);
      want = d > 75 ? Math.atan2(u.ax - u.x, u.az - u.z) : u.heading + 1;
    }
    if (u.x < 30 || u.z < 30 || u.x > this.world - 30 || u.z > this.world - 30) { want = Math.atan2(this.world / 2 - u.x, this.world / 2 - u.z); u.pass = 0; }
    if (want !== null) u.heading = turnTo(u.heading, want, u.def.turn * TICK);
    u.speed += Math.max(-60 * TICK, Math.min(90 * TICK, top - u.speed));
    u.x = clampW(u.x + Math.sin(u.heading) * u.speed * TICK, this.world);
    u.z = clampW(u.z + Math.cos(u.heading) * u.speed * TICK, this.world);
    const alt = this.height(u.x, u.z) + (u.def.weapon?.kind === "bomb" ? 62 : 74);
    u.y += Math.max(-35 * TICK, Math.min(35 * TICK, alt - u.y));
  }

  /** Push overlapping units apart. Standing units make way for moving ones. */
  private separate(): void {
    this.rebuildGrid();
    for (const u of this.units) {
      if (u.dead || u.def.cls === "building") continue;
      let dx = 0, dz = 0;
      const air = u.def.cls === "air";
      this.near(u.x, u.z, u.def.radius + 22, (v) => {
        if (v === u || v.def.cls !== u.def.cls) return;
        const ox = u.x - v.x, oz = u.z - v.z, min = (u.def.radius + v.def.radius) * (air ? 1.3 : 1.02), d2 = ox * ox + oz * oz;
        if (d2 >= min * min) return;
        const d = Math.sqrt(d2), share = v.def.radius ** 2 / (u.def.radius ** 2 + v.def.radius ** 2);
        const push = (min - d) * share * (u.speed < 2 && v.speed > 2 ? 0.9 : 0.55);
        if (d > 0.01) { dx += (ox / d) * push; dz += (oz / d) * push; }
        else { const a = u.id * 2.4; dx += Math.sin(a) * push; dz += Math.cos(a) * push; }
      });
      if (!dx && !dz) continue;
      const L = dist(dx, dz), cap = (air ? 25 : 45) * TICK, k = L > cap ? cap / L : 1;
      const nx = clampW(u.x + dx * k, this.world), nz = clampW(u.z + dz * k, this.world);
      if (air || !this.nav.blockedAt(nx, nz)) { u.x = nx; u.z = nz; }
      if (!u.orders.length && !u.hasGoal && !air) { u.ax = u.x; u.az = u.z; }
    }
  }

  /** Fingerprint of the match state, for the determinism test. */
  hash(): string {
    let h = 2166136261;
    const add = (n: number) => { h = Math.imul(h ^ Math.round(n * 1000), 16777619) >>> 0; };
    for (const u of this.units) { add(u.id); add(u.x); add(u.z); add(u.hp); add(u.progress); }
    for (const p of this.players) { add(p.metal); add(p.energy); }
    return `${this.tick}:${this.units.length}:${h.toString(16)}`;
  }
}

/** Is a factory making one of these, or about to? */
export const onOrder = (f: Unit, def: DefId): boolean => f.making?.def === def || f.queue.some((q) => q.def === def);

export function canHit(u: Unit, v: Unit): boolean {
  const h = u.def.weapon?.hits;
  return h === "both" || (h === "air") === (v.def.cls === "air");
}
const clampW = (v: number, world: number) => Math.min(world - 18, Math.max(18, v));
const gridCell = (x: number, z: number, gw: number) =>
  Math.min(gw - 1, Math.max(0, Math.floor(z / GRID))) * gw + Math.min(gw - 1, Math.max(0, Math.floor(x / GRID)));
