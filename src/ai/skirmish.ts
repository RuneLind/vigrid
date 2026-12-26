import { BIG_WORKS, DEFS, starts, wasOnce, worth, type DefId, type UnitDef } from "../sim/defs.ts";
import { gap, onOrder, type Ghost, type Order, type Player, type Sim, type Unit } from "../sim/sim.ts";
import { Rng } from "../sim/rng.ts";

export type Level = "easy" | "normal" | "hard";

/** `help`: ticks a builder helps a factory before it looks for something better to do. Much less, and solar arrays and towers eat up the army. `upgrade`, `deepen`, `air`: metal per second that is enough to upgrade a land factory, to upgrade extractors, and to go for aircraft. What comes from wrecks counts only for aircraft after an upgrade. */
const LEVELS: Record<Level, { every: number; engineers: number; wave: number; income: number; help: number; upgrade: number; deepen: number; air: number }> = {
  easy: { every: 40, engineers: 3, wave: 1.5, income: 0.75, help: 600, upgrade: 28, deepen: 25, air: 22 },
  normal: { every: 10, engineers: 9, wave: 1, income: 1, help: 600, upgrade: 28, deepen: 25, air: 40 },
  hard: { every: 5, engineers: 12, wave: 1, income: 1.35, help: 2400, upgrade: 28, deepen: 25, air: 40 },
};
/** Fighting units it wants before a factory stands still for an upgrade, how near to a land factory an enemy stops one, how many dots on the radar are an army, and how many builders help at most. */
const UPGRADE = { army: 7, near: 400, dots: 3, crew: 3 };
/** The least share of full speed the building runs at when it starts to upgrade an extractor, and how near something that can move, or a dot on the radar, stops that. */
const DEEPEN = { eff: 0.85, near: 330 };
/**
 * When the air factory is upgraded: `income`, metal per second without wrecks; `first`, the aircraft there are before that; `metal`, the share of the store that is full.
 * `energy`: with less than this share stored the air factory starts no upgrade and makes nothing but fighters, and those only while the enemy aircraft it has seen lately are worth more metal than its own fighters. Aircraft take more than twice as much energy for their metal as tanks, and with an empty store everything slows down.
 * `early`: metal per second that is enough for an air factory once a bomber has been seen. `ticks`: how long an aircraft counts after it was last seen. `spare`: the share of fighters when none are needed.
 */
const AIR = { income: 40, first: 2, metal: 0.2, energy: 0.4, early: 20, ticks: 300, spare: 0.1 };
/** How many Fafnirs it wants, which is also how many go together, what a unit of distance takes off the worth of a target, and how far from the first target the second may be. */
const RAID = { size: 2, far: 0.5, next: 330 };
/** How near a Berserk has to be for a gun of the attack to follow it. */
const FOLLOW = 300;
export const levelIncome = (l: Level) => LEVELS[l].income;

/**
 * When a Sindre starts a fusion plant, and once that stands a Forge: `income`, metal per second; `metal`, what is in store. They cost matches when begun with little in store, or with the Forge first.
 * `flow`: metal per second that is enough whatever is in store. Metal from wrecks counts here, as in `income`. Who spends all it earns never has much there, and would never begin a Forge.
 * `sindre`: metal per second without wrecks that is enough to make one. Making it earlier won nothing, but that was tried when a bastion did not take one. `room`: how far from home it looks for a place, because by then the base is full.
 * A model is told these numbers too, all but `room`.
 */
export const BIG = { sindre: 40, income: 45, metal: 700, flow: 90, room: 600 };
/**
 * A Forge makes a Jotun when what is in store and this many seconds of income, metal from wrecks too, pay for it, else a Fenrir, which is there sooner.
 * It wins no matches: on 740 large maps, at normal and at hard, it won 692 of 1447 against the script that always made a Jotun, and that one won 705 of 1457 against itself.
 * But more sides get a giant, 90 of 160 instead of 73, and one sees both kinds. With a Fenrir always, 394 of 820 on 420 of the maps, where this won 403 of 817.
 */
const GIANT = 30;
/** Metal per second without what comes from wrecks, which is gone in a moment. */
const lasting = (p: Player) => p.incM - p.wreckM;

const d2 = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * Scripted opponent. Plays by the same rules as everyone: orders go through
 * sim.issue and it only looks at what its own fog of war shows.
 */
export class SkirmishAI {
  private rng: Rng;
  private attacking = new Set<number>();
  private waveAt: number;
  /** guns that follow a Berserk */
  private behind = new Set<number>();
  private aim: { x: number; z: number } | null = null;
  private scoutLeg = 0;
  /** enemy Berserks it has seen and still wants an Ull for */
  private berserks = 0;
  /** the factories that are being upgraded */
  private upgrading = new Set<number>();
  /** enemy aircraft it has seen lately, and when it last saw each */
  private planes = new Map<number, { d: UnitDef; at: number }>();
  /** whether it has ever seen a bomber */
  private bombers = false;
  /** when each builder at a factory has helped long enough */
  private helpUntil = new Map<number, number>();
  /** who was last sent to a plant or a Forge that was left. One who is free again before it is done cannot get there, and is not sent back */
  private sent = new Map<number, number>();
  private home: { x: number; z: number };
  private foe: { x: number; z: number };
  /** the middle of the map, along both edges */
  private mid: number;

  constructor(private sim: Sim, readonly me: number, private level: Level) {
    this.rng = new Rng(sim.seed * 17 + me * 101 + 3);
    this.home = sim.map.starts[me]!;
    this.foe = sim.map.starts[1 - me]!;
    this.mid = sim.map.size.world / 2;
    this.waveAt = 900 * LEVELS[level].wave;
  }

  tick(): void {
    const { sim, me } = this;
    if (sim.over || !sim.players[me]!.alive || (sim.tick + me * 3) % LEVELS[this.level].every !== 0) return;
    const mine = sim.units.filter((u) => u.owner === me && !u.dead);
    const ready = mine.filter((u) => u.progress >= 1);
    // an upgraded factory still counts as a land factory, or it would build a new one
    const n = (id: DefId) => mine.filter((u) => wasOnce(u.def, id)).length;
    const foes = sim.units.filter((u) => u.owner !== me && !u.dead && sim.detects(me, u));
    // radar shows where something is, not what it is
    const seen = foes.filter((f) => f.def.id === "heavy_tank" && sim.sees(me, f)).length;
    // Ordering an Ull settles one Berserk, also if the Ull is lost: it cannot know whether one out of sight still lives. The next it sees count again.
    this.berserks = Math.max(this.berserks, seen - n("sniper") - ready.filter((f) => onOrder(f, "sniper")).length);
    for (const f of foes) if (f.def.cls === "air" && sim.sees(me, f)) { this.planes.set(f.id, { d: f.def, at: sim.tick }); this.bombers ||= f.def.weapon!.hits !== "air"; }
    for (const [id, q] of this.planes) if (sim.tick - q.at > AIR.ticks) this.planes.delete(id);
    this.crew(ready);
    this.build(mine, ready, n, foes);
    this.produce(ready, n, foes);
    this.deepen(ready, foes);
    this.crew(ready); // an upgrade ordered or called off just now
    this.fight(ready, foes);
    this.raid(ready);
  }

  private build(mine: Unit[], ready: Unit[], n: (id: DefId) => number, foes: Unit[]): void {
    const { sim, me } = this, p = sim.players[me]!;
    // helping a factory never ends by itself
    const idle = ready.filter((u) => u.def.build && u.def.cls !== "building" && (!u.orders.length || (u.orders[0]!.t === "repair" && sim.tick >= (this.helpUntil.get(u.id) ?? 0))));
    const planned = (id: DefId) => ready.reduce((s, u) => s + u.orders.filter((o) => o.t === "build" && o.def === id && !o.site).length, 0);
    const danger = (at: { x: number; z: number }) => foes.some((f) => f.def.weapon && f.def.cls !== "air" && d2(f, at) < 260) || [...p.ghosts.values()].some((g) => g.def.weapon && d2(g, at) < 330);
    /** The same beside what only a Sindre can start, where only what can hurt it counts, as `danger` below has it. Aircraft are soon somewhere else, so those it can tell do not. */
    const unsafe = (at: { x: number; z: number }) => this.danger((f, d) => d?.cls !== "air" && d2(f, at) < (d?.cls === "building" ? 330 : 260), foes, [...p.ghosts.values()]);
    const upgrading = ready.filter((u) => u.def.build && u.making && DEFS[u.making.def].from);
    const plant = ready.some((u) => u.def.id === "fusion"), rich = p.incM > BIG.income && (p.metal > BIG.metal || p.incM > BIG.flow);
    for (const b of idle) {
      const has = (id: DefId) => n(id) + planned(id);
      const boss = b.def.id === "commander" || b.def.id === "engineer_2"; // these two take no far metal spots
      const order = (id: DefId, x: number, z: number, room?: number) => {
        const at = sim.findPlacement(id, x, z, room);
        return !!at && !(BIG_WORKS.includes(id) && unsafe(at)) && sim.issue(me, { c: "order", units: [b.id], order: { t: "build", def: id, x: at.x, z: at.z } }) === null;
      };
      const nearHome = (id: DefId, room?: number) => order(id, this.home.x + this.rng.range(-70, 70), this.home.z + this.rng.range(-70, 70), room);
      /** A plant or a Forge, if fewer than `most` stand or have a Sindre: one that was left goes before a new one. Left ones do not count, or one beside an enemy would keep it from beginning another. */
      const big = (id: DefId, most: number) => {
        const on = ready.flatMap((u) => u.orders.filter((o) => o.t === "build" && o.def === id)) as { x: number; z: number }[];
        if (!rich || !starts(b.def, id) || ready.filter((u) => u.def.id === id).length + on.length >= most) return false;
        const left = mine.filter((u) => u.def.id === id && u.progress < 1 && this.sent.get(u.id) !== b.id && !on.some((o) => d2(o, u) < 2) && !unsafe(u)).sort((a, c) => c.progress - a.progress)[0];
        if (!left) return nearHome(id, BIG.room);
        this.sent.set(left.id, b.id);
        return sim.issue(me, { c: "order", units: [b.id], order: { t: "build", def: id, x: left.x, z: left.z } }) === null;
      };
      const spot = () => {
        const taken = new Set(ready.flatMap((u) => u.orders.flatMap((o) => (o.t === "build" && o.def === "mex" ? [`${o.x},${o.z}`] : []))));
        const free = sim.map.spots
          .filter((s) => sim.spotOwner(s.id) === undefined && !taken.has(`${s.x},${s.z}`) && !danger(s))
          .filter((s) => d2(s, this.home) < (boss ? 330 : Infinity) && d2(s, this.foe) > 300)
          .sort((a, c) => d2(a, b) + d2(a, this.home) * 0.5 - d2(c, b) - d2(c, this.home) * 0.5)[0];
        return !!free && sim.issue(me, { c: "order", units: [b.id], order: { t: "build", def: "mex", x: free.x, z: free.z } }) === null;
      };
      const lowE = p.incE < p.useE * p.eff * 1.15 + 10 || p.energy < p.capE * 0.25;
      // metal is gone and everything crawls: only extractors and power are worth starting
      const poor = p.metal < 80 && p.eff < 0.6;
      const factories = has("land_factory"), solars = has("solar"), mex = has("mex");

      if (mex < 3 && spot()) continue;
      if (solars < 2 && nearHome("solar")) continue;
      const up = upgrading.find((f) => d2(f, b) < 400 && this.at(f.id, ready).length < UPGRADE.crew);
      if (up) { this.assist(b, up); continue; }
      if (factories < 1 && order("land_factory", this.home.x + (this.mid - this.home.x) * 0.13, this.home.z + (this.mid - this.home.z) * 0.13)) continue;
      if (plant && big("forge", 1)) continue;
      if (big("fusion", 1 + Math.floor(p.incM / 70))) continue;
      if (lowE && planned("solar") < (boss ? 2 : 1) && solars < 34 && nearHome("solar")) continue;
      if (!boss && (poor || this.rng.next() < 0.85) && spot()) continue;
      if (boss && mex < 5 && spot()) continue;
      if (poor && factories >= 1) { this.help(b, ready); continue; }
      // guard the outermost extractor that has no tower
      const outer = mine.filter((u) => wasOnce(u.def, "mex") && d2(u, this.home) > 260 && !mine.some((t) => t.def.id === "laser_tower" && d2(t, u) < 130));
      if (!boss && outer.length && p.metal > 160 && this.rng.next() < 0.5) {
        const m = outer[this.rng.int(outer.length)]!;
        if (order("laser_tower", m.x + (this.mid - m.x) * 0.05, m.z + (this.mid - m.z) * 0.05)) continue;
      }
      if (has("radar") < 1 && p.incM > 8 && nearHome("radar")) continue;
      if (this.planes.size && has("aa_tower") < 4 && nearHome("aa_tower")) continue;
      if (p.metal > p.capM * 0.5 && factories < 1 + Math.floor(p.incM / 17) && nearHome("land_factory")) continue;
      // with the income for an upgrade, that comes first: with both at once the army is too small for too long. Bombers do not wait, so once it has seen one a small income is enough, before that upgrade and after it
      const { air, upgrade } = LEVELS[this.level];
      if (((this.bombers && p.incM > AIR.early) || (has("land_factory_2") ? p.incM > air : lasting(p) > air && lasting(p) <= upgrade)) && has("air_factory") < 1 && nearHome("air_factory")) continue;
      if (p.metal > p.capM * 0.8 && has("silo") < 3 && nearHome("silo")) continue;
      if (starts(b.def, "bastion") && p.incM > 15 && has("bastion") < 1 + p.incM / 25 && p.metal > 400 && order("bastion", this.home.x + (this.mid - this.home.x) * 0.24, this.home.z + (this.mid - this.home.z) * 0.24)) continue;
      if (p.energy > p.capE * 0.9 && p.incE > p.useE + 100 && has("fabricator") < 10 && nearHome("fabricator")) continue;
      const wreck = [...sim.wrecks.values()].filter((w) => sim.sees(me, { owner: -1, x: w.x, z: w.z }) && d2(w, b) < 420 && !danger(w)).sort((a, c) => d2(a, b) - d2(c, b))[0];
      if (!boss && wreck && sim.issue(me, { c: "order", units: [b.id], order: { t: "reclaim", target: wreck.id } }) === null) continue;
      this.help(b, ready);
    }
  }

  private help(b: Unit, ready: Unit[]): void {
    const { sim, me } = this;
    const wreck = [...sim.wrecks.values()].filter((w) => sim.sees(me, { owner: -1, x: w.x, z: w.z }) && d2(w, b) < 300).sort((a, c) => d2(a, b) - d2(c, b))[0];
    if (wreck) { sim.issue(me, { c: "order", units: [b.id], order: { t: "reclaim", target: wreck.id } }); return; }
    const room = (f: Unit) => !this.upgrading.has(f.id) || this.at(f.id, ready).filter((u) => u !== b).length < UPGRADE.crew;
    // an extractor upgrades itself alone, so that the builders go to the factories
    const f = ready.filter((u) => u.making && u.def.build && room(u)).sort((a, c) => d2(a, b) - d2(c, b))[0];
    if (!f || sim.players[me]!.eff <= 0.7) return;
    this.assist(b, f);
  }

  /** the builders that help this factory */
  private at(factory: number, ready: Unit[]): Unit[] { return ready.filter((u) => u.orders[0]?.t === "repair" && u.orders[0].target === factory); }

  /** Lets builders go: those whose upgrade is over, and those too many, who helped the factory with something else before. */
  private crew(ready: Unit[]): void {
    const now = ready.filter((u) => onOrder(u, "land_factory_2") || onOrder(u, "air_factory_2")), go = now.flatMap((f) => this.at(f.id, ready).sort((a, c) => d2(a, f) - d2(c, f)).slice(UPGRADE.crew));
    for (const id of this.upgrading) if (!now.some((f) => f.id === id)) go.push(...this.at(id, ready));
    this.upgrading = new Set(now.map((f) => f.id));
    if (go.length) this.sim.issue(this.me, { c: "stop", units: go.map((u) => u.id) });
  }

  private assist(b: Unit, f: Unit): void {
    this.helpUntil.set(b.id, this.sim.tick + LEVELS[this.level].help);
    this.sim.issue(this.me, { c: "order", units: [b.id], order: { t: "repair", target: f.id } });
  }

  /**
   * Is there an enemy where `close` says it is too close? What it sees, or remembers as a building, counts if it has a weapon that hits the ground.
   * A scout does not: it does next to no damage, and is soon somewhere else.
   * Any other dot on the radar can be anything: one or two may be a scout or a Hugin, and could hold an upgrade up for a whole match, but three or more are taken for an army.
   * `old`: buildings to count even if nothing detects them now.
   */
  private danger(close: (f: { x: number; z: number }, d?: UnitDef) => boolean, foes: Unit[], old: Ghost[] = []): boolean {
    const { sim, me } = this, { ghosts } = sim.players[me]!, known = foes.map((f) => ({ f, d: sim.sees(me, f) ? f.def : ghosts.get(f.id)?.def })).filter(({ f, d }) => close(f, d)).map(({ d }) => d);
    return [...known, ...old.filter((g) => close(g, g.def)).map((g) => g.def)].some((d) => d?.weapon && d.weapon.hits !== "air" && d.id !== "scout") || known.filter((d) => !d).length >= UPGRADE.dots;
  }

  /** One land factory at a time is upgraded, once there is an army, wherever it is, and with nobody near. If it is the only one and somebody comes early on, the army matters more. */
  private upgrade(ready: Unit[], foes: Unit[]): Unit | undefined {
    const { sim, me } = this, p = sim.players[me]!, land = ready.filter((u) => wasOnce(u.def, "land_factory")), busy = land.find((u) => u.making?.def === "land_factory_2");
    const danger = this.danger((f) => land.some((u) => d2(u, f) < UPGRADE.near), foes);
    if (busy && danger && land.length === 1 && busy.making!.progress < 0.5) sim.issue(me, { c: "produce", factory: busy.id, def: "land_factory_2", count: -1 });
    if (busy || danger || lasting(p) <= LEVELS[this.level].upgrade || this.army(ready).filter((u) => u.def.cls === "ground").length < UPGRADE.army) return;
    return land.find((u) => u.def.id === "land_factory" && !u.making && !u.queue.length);
  }

  /** The air factory is upgraded after a land factory and never starts beside one, with nobody near, and out of what is in store: paid for out of the income alone it costs the army too much. */
  private lift(ready: Unit[], foes: Unit[]): Unit | undefined {
    const p = this.sim.players[this.me]!;
    if (lasting(p) <= AIR.income || p.metal < p.capM * AIR.metal || ready.some((u) => onOrder(u, "land_factory_2") || onOrder(u, "air_factory_2"))) return;
    if (!ready.some((u) => u.def.id === "land_factory_2") || ready.filter((u) => u.def.cls === "air").length < AIR.first) return;
    const f = ready.find((u) => u.def.id === "air_factory" && !u.making && !u.queue.length);
    return f && !this.danger((q) => d2(q, f) < UPGRADE.near, foes) ? f : undefined;
  }

  /** One extractor at a time is upgraded, the one nearest home first, and none with danger close by. An armed building is that only where it can hit the extractor. */
  private deepen(ready: Unit[], foes: Unit[]): void {
    const { sim, me } = this, p = sim.players[me]!, old = [...p.ghosts.values()];
    if (lasting(p) < LEVELS[this.level].deepen || p.eff <= DEEPEN.eff || ready.some((u) => onOrder(u, "mex_2"))) return;
    const close = (u: Unit) => (f: { x: number; z: number }, d?: UnitDef) => (d?.cls === "building" ? !!d.weapon && gap(f, u) <= d.weapon.range : d2(f, u) < DEEPEN.near);
    const m = ready.filter((u) => u.def.id === "mex" && !this.danger(close(u), foes, old)).sort((a, b) => d2(a, this.home) - d2(b, this.home))[0];
    if (m) sim.issue(me, { c: "produce", factory: m.id, def: "mex_2", count: 1 });
  }

  private army(ready: Unit[]): Unit[] { return ready.filter((u) => u.def.weapon && u.def.cls !== "building" && u.def.id !== "commander" && u.def.id !== "scout" && u.def.id !== "heavy_bomber"); }

  private produce(ready: Unit[], n: (id: DefId) => number, foes: Unit[]): void {
    const { sim, me } = this, p = sim.players[me]!;
    const airThreat = foes.filter((f) => f.def.cls === "air").length, planes = foes.filter((f) => f.def.cls === "air" && sim.sees(me, f)).length;
    const eng = Math.min(LEVELS[this.level].engineers, 4 + Math.floor(n("mex") / 3)), few = n("engineer") < Math.min(eng, 4);
    // a Skjold for each aircraft, or as much metal in Heimdalls. Those on order count too: two factories would make one each
    const guard = () => n("flak") * DEFS.flak.metal + (n("heavy_flak") + ready.filter((u) => onOrder(u, "heavy_flak")).length) * DEFS.heavy_flak.metal;
    const lack = (air: number) => air * DEFS.flak.metal - guard(), short = (air: number) => air > 1 && lack(air) > 0;
    // a factory is busy with its upgrade for a long time, so what cannot wait comes first: a few builders, and Skjolds against the aircraft in sight
    const next = this.upgrade(ready, foes), first: DefId = few ? "engineer" : short(planes) ? "flak" : "land_factory_2";
    const lift = next && first === "land_factory_2" ? undefined : this.lift(ready, foes); // not in the same look either
    for (const f of ready) {
      if (f.def.cls !== "building" || !f.def.build || f.queue.length || f.making) continue;
      const make = (def: DefId, count = 1) => sim.issue(me, { c: "produce", factory: f.id, def, count });
      if (!f.rally) sim.issue(me, { c: "rally", factory: f.id, x: this.home.x + (this.mid - this.home.x) * 0.3, z: this.home.z + (this.mid - this.home.z) * 0.3 });
      if (f.def.id === "forge") { make(p.metal + p.incM * GIANT < DEFS.jotun.metal ? "fenrir" : "jotun"); continue; }
      if (wasOnce(f.def, "air_factory")) {
        const heavy = f.def.id === "air_factory_2", fighter = heavy ? "heavy_fighter" : "fighter";
        // by metal, because a Munin does the work of several Hugins
        if ([...this.planes.values()].reduce((s, q) => s + q.d.metal, 0) > n("fighter") * DEFS.fighter.metal + n("heavy_fighter") * DEFS.heavy_fighter.metal) { make(fighter); continue; }
        if (p.energy < p.capE * AIR.energy) continue;
        if (f === lift) { make("air_factory_2"); continue; }
        if (this.rng.next() < AIR.spare) { make(fighter); continue; }
        make(heavy && n("heavy_bomber") < RAID.size && this.rng.next() < 0.5 ? "heavy_bomber" : "bomber"); continue;
      }
      if (f === next) { make(first); continue; }
      if (few || (n("engineer") < eng && this.rng.next() < 0.5)) { make("engineer"); continue; }
      if (n("scout") < 1 && this.rng.next() < 0.5) { make("scout"); continue; }
      // A Heimdall only when as much is missing as one costs: that won 667 of 1000 matches against early bombers, as good as with Skjolds alone (670), and one already for two aircraft 650. None before it has seen a bomber: fighters do an army no harm
      if (short(airThreat)) { make(this.bombers && f.def.id === "land_factory_2" && lack(airThreat) >= DEFS.heavy_flak.metal ? "heavy_flak" : "flak"); continue; }
      if (f.def.id === "land_factory_2") {
        // Ulls against Berserks only. Behind tanks they stop a Fenrir too, but the script does not make them for that
        if (this.berserks > 0) { this.berserks--; make("sniper"); continue; }
        if (n("engineer_2") + ready.filter((u) => onOrder(u, "engineer_2")).length < 1 && lasting(p) > BIG.sindre) { make("engineer_2"); continue; }
        const mix = this.rng.next();
        if (mix < 0.75) { make(mix < 0.6 ? "heavy_tank" : "artillery"); continue; }
      }
      const r = this.rng.next(), late = p.incM > 14;
      make(late ? (r < 0.55 ? "tank" : r < 0.75 ? "artillery" : "raider") : r < 0.65 ? "raider" : "tank");
    }
  }

  private fight(ready: Unit[], foes: Unit[]): void {
    const { sim, me } = this;
    const army = this.army(ready);
    for (const s of ready) if (s.def.id === "scout" && !s.orders.length) {
      const spots = sim.map.spots;
      const t = spots[(this.scoutLeg += 5) % spots.length]!;
      sim.issue(me, { c: "order", units: [s.id], order: { t: "move", x: t.x, z: t.z } });
    }
    // anything near our buildings gets everyone who is not already out attacking
    const threat = foes.find((f) => f.def.weapon && f.def.id !== "scout" && ready.some((u) => u.def.cls === "building" && d2(u, f) < 260));
    const homeGuard = army.filter((u) => !this.attacking.has(u.id));
    if (threat) {
      const ids = homeGuard.filter((u) => !u.target && !u.orders.some((o) => o.t === "attackMove")).map((u) => u.id);
      if (ids.length) sim.issue(me, { c: "order", units: ids, order: { t: "attackMove", x: threat.x, z: threat.z } });
      const boss = sim.commander(me);
      if (boss && d2(threat, boss) < 125 && threat.def.metal >= 200 && sim.players[me]!.energy > 600 && threat.def.cls !== "air")
        sim.issue(me, { c: "order", units: [boss.id], order: { t: "overcharge", target: threat.id } });
    }
    for (const id of this.attacking) if (!sim.get(id)) this.attacking.delete(id);
    const worth = homeGuard.reduce((s, u) => s + u.def.metal, 0);
    if (worth > this.waveAt && !threat) {
      this.waveAt = Math.min(14000, this.waveAt * 1.3 + 250);
      for (const u of homeGuard) this.attacking.add(u.id);
      this.aim = null;
    }
    const wave = army.filter((u) => this.attacking.has(u.id));
    if (!wave.length) return;
    // Berserks are slower than anything else from a land factory: the long-range guns stay behind them, or they would meet the enemy first.
    // Only behind one close by, and not while they shoot: one that joins at home calls nobody back from the front.
    for (const u of wave) if (u.def.id === "artillery" || u.def.id === "sniper") {
      const o = u.orders[0];
      if (o?.t === "guard" && sim.get(o.target)) continue;
      const lead = u.target ? undefined : wave.filter((b) => b.def.id === "heavy_tank" && d2(b, u) < FOLLOW).sort((a, b) => d2(a, u) - d2(b, u))[0];
      if (lead) { this.behind.add(u.id); sim.issue(me, { c: "order", units: [u.id], order: { t: "guard", target: lead.id } }); }
      else if (this.behind.delete(u.id) && this.aim) sim.issue(me, { c: "order", units: [u.id], order: { t: "attackMove", x: this.aim.x, z: this.aim.z } }); // it lost the one it followed
    }
    const front = wave.filter((u) => !this.behind.has(u.id));
    const idle = front.filter((u) => !u.orders.length && !u.target);
    if (this.aim && idle.length < front.length * 0.6) return;
    const lead = front[0]!, ghosts = [...sim.players[me]!.ghosts.values()].sort((a, b) => d2(a, lead) - d2(b, lead));
    this.aim = ghosts[0] ?? (d2(lead, this.foe) > 150 ? this.foe : sim.map.spots[this.rng.int(sim.map.spots.length)]!);
    sim.issue(me, { c: "order", units: front.map((u) => u.id), order: { t: "attackMove", x: this.aim.x, z: this.aim.z } });
  }

  /**
   * Fafnirs stay out of the attacks: they hardly hurt what moves. They go together, for the building worth most for each bomb it takes, and those it does not take go for the next best close by.
   * No target lies in range of a missile tower it knows of, or behind one. One left over goes home and waits for the next.
   * A building it remembers may be gone. The order is then refused, and they take the next best. That tells the script more than a player gets to know: a click there only sends the aircraft to the place.
   */
  private raid(ready: Unit[]): void {
    const { sim, me } = this, us = ready.filter((u) => u.def.id === "heavy_bomber" && !u.orders.length), lead = us[0];
    if (!lead) return;
    const order = (who: Unit[], o: Order) => sim.issue(me, { c: "order", units: who.map((u) => u.id), order: o });
    const group = us.filter((u) => d2(u, lead) < 400);
    if (group.length >= RAID.size) {
      const known = [...sim.players[me]!.ghosts.values()], towers = known.filter((g) => g.def.id === "aa_tower"), bombs = (g: Ghost) => Math.ceil(g.def.hp / DEFS.heavy_bomber.weapon!.damage);
      const covered = (g: Ghost) => towers.some((t) => {
        const dx = g.x - lead.x, dz = g.z - lead.z, k = Math.max(0, Math.min(1, ((t.x - lead.x) * dx + (t.z - lead.z) * dz) / (dx * dx + dz * dz || 1)));
        return d2(t, { x: lead.x + dx * k, z: lead.z + dz * k }) < t.def.weapon!.range;
      });
      const score = (g: Ghost) => worth(g.def) / bombs(g) - d2(g, lead) * RAID.far;
      const list = known.filter((g) => !covered(g)).sort((a, b) => score(b) - score(a));
      let first: Ghost | undefined;
      for (const g of list) if (group.length && (!first || d2(g, first) < RAID.next) && order(group.slice(0, bombs(g)), { t: "attack", target: g.id }) === null) { first ??= g; group.splice(0, bombs(g)); }
      if (first) {
        if (group.length) order(group, { t: "attack", target: first.id });
        return;
      }
    }
    const away = us.filter((u) => d2(u, this.home) > 400);
    if (away.length) order(away, { t: "move", x: this.home.x, z: this.home.z });
  }
}
