import { WORLD, wasOnce, type DefId, type UnitDef } from "../sim/defs.ts";
import { gap, onOrder, type Ghost, type Player, type Sim, type Unit } from "../sim/sim.ts";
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
/** How near a Berserk has to be for a gun of the attack to follow it. */
const FOLLOW = 300;
export const levelIncome = (l: Level) => LEVELS[l].income;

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
  /** the factory that is being upgraded, or 0 */
  private upgrading = 0;
  /** when each builder at a factory has helped long enough */
  private helpUntil = new Map<number, number>();
  private home: { x: number; z: number };
  private foe: { x: number; z: number };

  constructor(private sim: Sim, readonly me: number, private level: Level) {
    this.rng = new Rng(sim.seed * 17 + me * 101 + 3);
    this.home = sim.map.starts[me]!;
    this.foe = sim.map.starts[1 - me]!;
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
    this.crew(ready);
    this.build(mine, ready, n, foes);
    this.produce(ready, n, foes);
    this.deepen(ready, foes);
    this.crew(ready); // an upgrade ordered or called off just now
    this.fight(ready, foes);
  }

  private build(mine: Unit[], ready: Unit[], n: (id: DefId) => number, foes: Unit[]): void {
    const { sim, me } = this, p = sim.players[me]!;
    // helping a factory never ends by itself
    const idle = ready.filter((u) => u.def.build && u.def.cls !== "building" && (!u.orders.length || (u.orders[0]!.t === "repair" && sim.tick >= (this.helpUntil.get(u.id) ?? 0))));
    const planned = (id: DefId) => ready.reduce((s, u) => s + u.orders.filter((o) => o.t === "build" && o.def === id && !o.site).length, 0);
    const danger = (at: { x: number; z: number }) => foes.some((f) => f.def.weapon && f.def.cls !== "air" && d2(f, at) < 260) || [...p.ghosts.values()].some((g) => g.def.weapon && d2(g, at) < 330);
    const upgrading = ready.find((u) => u.making?.def === "land_factory_2");
    for (const b of idle) {
      const has = (id: DefId) => n(id) + planned(id);
      const boss = b.def.id === "commander";
      const order = (id: DefId, x: number, z: number) => {
        const at = sim.findPlacement(id, x, z);
        return !!at && sim.issue(me, { c: "order", units: [b.id], order: { t: "build", def: id, x: at.x, z: at.z } }) === null;
      };
      const nearHome = (id: DefId) => order(id, this.home.x + this.rng.range(-70, 70), this.home.z + this.rng.range(-70, 70));
      const spot = () => {
        const taken = new Set(ready.flatMap((u) => u.orders.flatMap((o) => (o.t === "build" && o.def === "mex" ? [`${o.x},${o.z}`] : []))));
        const free = sim.map.spots
          .filter((s) => sim.spotOwner(s.id) === undefined && !taken.has(`${s.x},${s.z}`) && !danger(s))
          .filter((s) => d2(s, this.home) < (boss ? 330 : 5000) && d2(s, this.foe) > 300)
          .sort((a, c) => d2(a, b) + d2(a, this.home) * 0.5 - d2(c, b) - d2(c, this.home) * 0.5)[0];
        return !!free && sim.issue(me, { c: "order", units: [b.id], order: { t: "build", def: "mex", x: free.x, z: free.z } }) === null;
      };
      const lowE = p.incE < p.useE * p.eff * 1.15 + 10 || p.energy < p.capE * 0.25;
      // metal is gone and everything crawls: only extractors and power are worth starting
      const poor = p.metal < 80 && p.eff < 0.6;
      const factories = has("land_factory"), solars = has("solar"), mex = has("mex");

      if (mex < 3 && spot()) continue;
      if (solars < 2 && nearHome("solar")) continue;
      if (upgrading && d2(upgrading, b) < 400 && this.at(upgrading.id, ready).length < UPGRADE.crew) { this.assist(b, upgrading); continue; }
      if (factories < 1 && order("land_factory", this.home.x + (WORLD / 2 - this.home.x) * 0.13, this.home.z + (WORLD / 2 - this.home.z) * 0.13)) continue;
      if (p.incM > 34 && has("fusion") < 1 + Math.floor(p.incM / 70) && p.metal > 500 && nearHome("fusion")) continue;
      if (lowE && planned("solar") < (boss ? 2 : 1) && solars < 34 && nearHome("solar")) continue;
      if (!boss && (poor || this.rng.next() < 0.85) && spot()) continue;
      if (boss && mex < 5 && spot()) continue;
      if (poor && factories >= 1) { this.help(b, ready); continue; }
      // guard the outermost extractor that has no tower
      const outer = mine.filter((u) => wasOnce(u.def, "mex") && d2(u, this.home) > 260 && !mine.some((t) => t.def.id === "laser_tower" && d2(t, u) < 130));
      if (!boss && outer.length && p.metal > 160 && this.rng.next() < 0.5) {
        const m = outer[this.rng.int(outer.length)]!;
        if (order("laser_tower", m.x + (WORLD / 2 - m.x) * 0.05, m.z + (WORLD / 2 - m.z) * 0.05)) continue;
      }
      if (has("radar") < 1 && p.incM > 8 && nearHome("radar")) continue;
      if (foes.some((f) => f.def.cls === "air") && has("aa_tower") < 4 && nearHome("aa_tower")) continue;
      if (p.metal > p.capM * 0.5 && factories < 1 + Math.floor(p.incM / 17) && nearHome("land_factory")) continue;
      // with the income for an upgrade, that comes first: with both at once the army is too small for too long
      const { air, upgrade } = LEVELS[this.level];
      if ((has("land_factory_2") ? p.incM > air : lasting(p) > air && lasting(p) <= upgrade) && has("air_factory") < 1 && nearHome("air_factory")) continue;
      if (p.incM > 48 && has("forge") < 1 && nearHome("forge")) continue;
      if (p.metal > p.capM * 0.8 && has("silo") < 3 && nearHome("silo")) continue;
      if (p.incM > 15 && has("bastion") < 1 + p.incM / 25 && p.metal > 400 && order("bastion", this.home.x + (WORLD / 2 - this.home.x) * 0.24, this.home.z + (WORLD / 2 - this.home.z) * 0.24)) continue;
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
    const room = (f: Unit) => f.id !== this.upgrading || this.at(f.id, ready).filter((u) => u !== b).length < UPGRADE.crew;
    // an extractor upgrades itself alone, so that the builders go to the factories
    const f = ready.filter((u) => u.making && u.def.build && room(u)).sort((a, c) => d2(a, b) - d2(c, b))[0];
    if (!f || sim.players[me]!.eff <= 0.7) return;
    this.assist(b, f);
  }

  /** the builders that help this factory */
  private at(factory: number, ready: Unit[]): Unit[] { return ready.filter((u) => u.orders[0]?.t === "repair" && u.orders[0].target === factory); }

  /** Lets builders go: those whose upgrade is over, and those too many, who helped the factory with something else before. */
  private crew(ready: Unit[]): void {
    const f = ready.find((u) => onOrder(u, "land_factory_2")), go = f ? this.at(f.id, ready).sort((a, c) => d2(a, f) - d2(c, f)).slice(UPGRADE.crew) : [];
    if (this.upgrading !== (f?.id ?? 0)) go.push(...this.at(this.upgrading, ready));
    this.upgrading = f?.id ?? 0;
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

  /** One extractor at a time is upgraded, the one nearest home first, and none with danger close by. An armed building is that only where it can hit the extractor. */
  private deepen(ready: Unit[], foes: Unit[]): void {
    const { sim, me } = this, p = sim.players[me]!, old = [...p.ghosts.values()];
    if (lasting(p) < LEVELS[this.level].deepen || p.eff <= DEEPEN.eff || ready.some((u) => onOrder(u, "mex_2"))) return;
    const close = (u: Unit) => (f: { x: number; z: number }, d?: UnitDef) => (d?.cls === "building" ? !!d.weapon && gap(f, u) <= d.weapon.range : d2(f, u) < DEEPEN.near);
    const m = ready.filter((u) => u.def.id === "mex" && !this.danger(close(u), foes, old)).sort((a, b) => d2(a, this.home) - d2(b, this.home))[0];
    if (m) sim.issue(me, { c: "produce", factory: m.id, def: "mex_2", count: 1 });
  }

  private army(ready: Unit[]): Unit[] { return ready.filter((u) => u.def.weapon && u.def.cls !== "building" && u.def.id !== "commander" && u.def.id !== "scout"); }

  private produce(ready: Unit[], n: (id: DefId) => number, foes: Unit[]): void {
    const { sim, me } = this, p = sim.players[me]!;
    const next = this.upgrade(ready, foes);
    const airThreat = foes.filter((f) => f.def.cls === "air").length, planes = foes.filter((f) => f.def.cls === "air" && sim.sees(me, f)).length;
    for (const f of ready) {
      if (f.def.cls !== "building" || !f.def.build || f.queue.length || f.making) continue;
      const make = (def: DefId, count = 1) => sim.issue(me, { c: "produce", factory: f.id, def, count });
      if (!f.rally) sim.issue(me, { c: "rally", factory: f.id, x: this.home.x + (WORLD / 2 - this.home.x) * 0.3, z: this.home.z + (WORLD / 2 - this.home.z) * 0.3 });
      if (f.def.id === "forge") { make("jotun"); continue; }
      if (f.def.id === "air_factory") { make(airThreat > n("fighter") || this.rng.next() < 0.3 ? "fighter" : "bomber"); continue; }
      const eng = Math.min(LEVELS[this.level].engineers, 4 + Math.floor(n("mex") / 3)), few = n("engineer") < Math.min(eng, 4), short = (air: number) => air > 1 && n("flak") < air;
      // a factory is busy with its upgrade for a long time, so what cannot wait comes first: a few builders, and Skjolds against the aircraft in sight
      if (f === next) { make(few ? "engineer" : short(planes) ? "flak" : "land_factory_2"); continue; }
      if (few || (n("engineer") < eng && this.rng.next() < 0.5)) { make("engineer"); continue; }
      if (n("scout") < 1 && this.rng.next() < 0.5) { make("scout"); continue; }
      if (short(airThreat)) { make("flak"); continue; }
      if (f.def.id === "land_factory_2") {
        // an Ull is no use against anything but Berserks
        if (this.berserks > 0) { this.berserks--; make("sniper"); continue; }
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
}
