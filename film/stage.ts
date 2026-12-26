import { CELL, DEFS, TICK, type DefId } from "../src/sim/defs.ts";
import { Sim, type Order, type Unit } from "../src/sim/sim.ts";

export interface Place { x: number; z: number }
/** Something that happens at a time of the match, in seconds. */
export interface Cue { t: number; run: () => void }

/**
 * A battle that is set up, not grown: both bases stand, both armies are drawn up, and orders are given at times that are written down.
 * The match is the same every time, so a shot can be filmed again and again until it is right. Needs no browser.
 *
 * Places are told from the middle of the battlefield: `along` goes from Fjord, the blue side, to Ember, the orange one, and `across` to the right of that.
 */
export class Stage {
  readonly sim: Sim;
  readonly mid: Place;
  /** one step from Fjord to Ember */
  readonly way: Place;
  /** units that a shot can ask for by name */
  readonly named = new Map<string, Unit>();
  private cues: Cue[] = [];
  private ends: { u: Unit; run: () => void }[] = [];

  constructor(seed: number, mid: Place = { x: 1024, z: 1024 }) {
    this.sim = new Sim(seed, [{ name: "Fjord" }, { name: "Ember" }], "normal", "economy");
    this.mid = mid;
    const [a, b] = this.sim.map.starts as [Place, Place], far = Math.hypot(b.x - a.x, b.z - a.z);
    this.way = { x: (b.x - a.x) / far, z: (b.z - a.z) / far };
  }

  at(along: number, across = 0): Place { const { mid, way } = this; return { x: mid.x + way.x * along - way.z * across, z: mid.z + way.z * along + way.x * across }; }
  /** The way a side looks towards the other. */
  heading(side: number): number { const k = side ? -1 : 1; return Math.atan2(this.way.x * k, this.way.z * k); }
  /** A place in a base. front: how far from where the commander starts towards the enemy. right: to the right of that, for whoever looks at the enemy */
  home(side: number, front: number, right = 0): Place { const s = this.sim.map.starts[side]!, k = side ? -1 : 1, { way } = this; return { x: s.x + (way.x * front - way.z * right) * k, z: s.z + (way.z * front + way.x * right) * k }; }

  /** @param t seconds. An order for later */
  when(t: number, run: () => void): void { this.cues.push({ t, run }); this.cues.sort((a, b) => a.t - b.t); }
  name(name: string, u: Unit | undefined): Unit | undefined { if (u) this.named.set(name, u); return u; }

  /** Something that happens when it dies. */
  end(u: Unit | undefined, run: () => void): void { if (u) this.ends.push({ u, run }); }

  /** One tick. Nobody runs out of metal or energy here. */
  step(): void {
    const { sim } = this;
    while (this.cues.length && this.cues[0]!.t <= sim.time + 1e-6) this.cues.shift()!.run();
    for (const p of sim.players) { p.metal = Math.max(p.metal, p.capM * 0.8); p.energy = Math.max(p.energy, p.capE * 0.8); }
    sim.step();
    for (const e of this.ends.filter((x) => x.u.dead)) { this.ends.splice(this.ends.indexOf(e), 1); e.run(); }
  }

  /** An explosion for the eye only, `up` over the ground. */
  boom(at: Place, big: number, up = 8, owner = -1): void { this.sim.fx.push({ k: "boom", x: at.x, y: this.sim.height(at.x, at.z) + up, z: at.z, big, owner }); }
  /** One that goes on: a large one, and smaller ones around it in the next half second. */
  burst(at: Place, big: number, n = 6): void {
    this.boom(at, big, 10);
    for (let i = 0; i < n; i++) { const a = i * 2.4 + at.x, r = big * (5 + ((i * 37) % 11)); this.when(this.sim.time + 0.1 + i * 0.1, () => this.boom({ x: at.x + Math.sin(a) * r, z: at.z + Math.cos(a) * r }, big * (0.3 + ((i * 13) % 5) * 0.06), 6 + ((i * 7) % 5) * 5)); }
  }
  /**
   * A commander falls, and with it all that is on its side. In a match all of it explodes in the same tick.
   * For the film it runs outwards as fast as `speed`, in units a second, and leaves wrecks.
   */
  fall(side: number, speed: number): void {
    const { sim } = this, jarl = sim.commander(side)!, { x, z } = jarl, now = sim.time;
    jarl.dead = true; this.burst(jarl, 7, 9);
    for (const u of sim.units) if (u.owner === side && u !== jarl && !u.dead) this.when(now + 0.15 + Math.hypot(u.x - x, u.z - z) / speed, () => {
      if (u.dead) return;
      sim["kill"](u, 1 - side); const { size } = u.def;
      if (size >= 5) this.burst(u, 3.2 + size * 0.35, 7); else if (size) this.boom(u, 1.6 + size * 0.7, 12);
    });
  }

  /** A finished building, as near to the place as one fits. */
  build(side: number, def: DefId, front: number, right: number, progress = 1): Unit | undefined {
    const { sim } = this, p = this.home(side, front, right), from: DefId = def === "mex_2" ? "mex" : def, at = sim.findPlacement(from, p.x, p.z);
    if (!at) return undefined;
    const u = sim["raise"](from, side, at.x, at.z, progress); // nobody builds here, so what puts up the first buildings of a match does it
    if (def !== from) { u.def = DEFS[def]; u.hp = u.def.hp; }
    return u;
  }

  /** Units in rows, the first row in front. across: where the middle of the rows is. Returns them row by row, from left to right. */
  draw(side: number, def: DefId, n: number, along: number, across: number, wide: number, gap = DEFS[def].radius * 3.1, deep = gap): Unit[] {
    const { sim } = this, k = side ? 1 : -1, h = this.heading(side);
    return Array.from({ length: n }, (_, i) => {
      const row = Math.floor(i / wide), inRow = Math.min(wide, n - row * wide), p = this.at(along + k * row * deep, across + ((i % wide) - (inRow - 1) / 2) * gap + (row % 2) * gap * 0.35);
      let { x, z } = p;
      if (DEFS[def].cls === "ground" && sim.nav.blockedAt(x, z)) ({ x, z } = sim.nav.center(sim.nav.nearestFree(x, z)));
      const u = sim.spawn(def, side, x, z, 1);
      u.heading = u.pheading = u.turret = u.pturret = h;
      return u;
    });
  }

  /** An order for those who are still alive. The game may refuse one, such as an attack on what nobody has seen. In a battle that is written down that is a mistake */
  order(units: Unit[], order: Order, queue = false): void {
    const us = units.filter((u) => !u.dead), no = us.length ? this.sim.issue(us[0]!.owner, { c: "order", units: us.map((u) => u.id), order, queue }) : null;
    if (no) throw new Error(`At ${this.sim.time.toFixed(1)} s the game refused ${JSON.stringify(order)}: ${no}`);
  }
  /** Everyone goes straight ahead and stays in line. */
  advance(all: Unit[], far: number, t: "move" | "attackMove" = "attackMove", aside = 0, queue = false): void {
    const units = all.filter((u) => !u.dead); if (!units.length) return;
    const { way } = this, k = units[0]!.owner ? -1 : 1, slots = units.map((u) => ({ x: u.x + (way.x * far - way.z * aside) * k, z: u.z + (way.z * far + way.x * aside) * k })), to = slots[0]!;
    this.sim.issue(units[0]!.owner, { c: "order", units: units.map((u) => u.id), order: { t, ...to }, slots, queue });
  }

  /** What a base has in the middle of a war. */
  base(side: number): void {
    const { sim } = this, b = (def: DefId, front: number, right: number) => this.build(side, def, front, right), key = side ? "ember" : "fjord";
    for (const u of [...sim.units]) if (u.owner === side && u.def.id === "mex") { u.def = DEFS.mex_2; u.hp = u.def.hp; }
    const land = [b("land_factory_2", 120, -105), b("land_factory_2", 120, 105)], air = [b("air_factory_2", 10, -200), b("air_factory", -20, 215)], forge = b("forge", -95, 95);
    this.name(`${key} forge`, forge); this.name(`${key} factory`, land[0]); this.name(`${key} factory 2`, land[1]); this.name(`${key} air`, air[0]);
    this.name(`${key} fusion`, b("fusion", -120, -60)); this.name(`${key} fusion 2`, b("fusion", -205, -10));
    for (const [f, r] of [[-60, -150], [-110, -170], [-160, -140]] as const) b("fabricator", f, r);
    b("silo", 20, -110); b("silo", 25, 120); b("radar", 60, 0);
    for (const [f, r] of [[-240, 90], [-240, 150], [-190, 170], [-180, 230], [-120, 240]] as const) b("solar", f, r);
    this.name(`${key} bastion`, b("bastion", 235, -40)); b("bastion", 225, 90); b("laser_tower", 230, -130); b("laser_tower", 215, 170); b("laser_tower", 250, 25);
    b("aa_tower", 160, 0); b("aa_tower", 40, 200); b("aa_tower", -60, -230);
    for (const [i, f] of land.entries()) if (f) {
      for (const [def, count] of (i ? [["heavy_tank", 1], ["tank", 2]] : [["tank", 2], ["artillery", 1]]) as [DefId, number][]) sim.issue(side, { c: "produce", factory: f.id, def, count });
      sim.issue(side, { c: "repeat", factory: f.id, on: true }); const to = this.home(side, 330, i ? 80 : -80); sim.issue(side, { c: "rally", factory: f.id, ...to });
    }
    for (const [i, f] of air.entries()) if (f) { sim.issue(side, { c: "produce", factory: f.id, def: i ? "fighter" : "bomber", count: 2 }); sim.issue(side, { c: "repeat", factory: f.id, on: true }); sim.issue(side, { c: "rally", factory: f.id, ...this.home(side, 120, i ? 260 : -260) }); }
    if (forge) { sim.issue(side, { c: "produce", factory: forge.id, def: "jotun", count: 1 }); forge.making = { def: "jotun", progress: 0.55 }; sim.issue(side, { c: "rally", factory: forge.id, ...this.home(side, 150, 20) }); }
    this.name(`${key} jarl`, sim.commander(side));
  }
}

/** Seconds as ticks. */
export const ticks = (seconds: number) => Math.round(seconds / TICK);
export { CELL };
