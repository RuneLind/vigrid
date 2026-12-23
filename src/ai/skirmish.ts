import { DEFS, WORLD, type DefId } from "../sim/defs.ts";
import type { Sim, Unit } from "../sim/sim.ts";
import { Rng } from "../sim/rng.ts";

export type Level = "easy" | "normal" | "hard";

/** `help`: ticks a builder helps a factory before it looks for something better to do. Much less, and solar arrays and towers eat up the army. */
const LEVELS: Record<Level, { every: number; engineers: number; wave: number; income: number; help: number }> = {
  easy: { every: 40, engineers: 3, wave: 1.5, income: 0.75, help: 600 },
  normal: { every: 10, engineers: 9, wave: 1, income: 1, help: 600 },
  hard: { every: 5, engineers: 12, wave: 1, income: 1.35, help: 2400 },
};
export const levelIncome = (l: Level) => LEVELS[l].income;

const d2 = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/**
 * Scripted opponent. Plays by the same rules as everyone: orders go through
 * sim.issue and it only looks at what its own fog of war shows.
 */
export class SkirmishAI {
  private rng: Rng;
  private attacking = new Set<number>();
  private waveAt: number;
  private aim: { x: number; z: number } | null = null;
  private scoutLeg = 0;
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
    const n = (id: DefId) => mine.filter((u) => u.def.id === id).length;
    const foes = sim.units.filter((u) => u.owner !== me && !u.dead && sim.detects(me, u));
    this.build(mine, ready, n, foes);
    this.produce(ready, n, foes);
    this.fight(ready, foes);
  }

  private build(mine: Unit[], ready: Unit[], n: (id: DefId) => number, foes: Unit[]): void {
    const { sim, me } = this, p = sim.players[me]!;
    // helping a factory never ends by itself
    const idle = ready.filter((u) => u.def.build && u.def.cls !== "building" && (!u.orders.length || (u.orders[0]!.t === "repair" && sim.tick >= (this.helpUntil.get(u.id) ?? 0))));
    const planned = (id: DefId) => ready.reduce((s, u) => s + u.orders.filter((o) => o.t === "build" && o.def === id && !o.site).length, 0);
    const danger = (at: { x: number; z: number }) => foes.some((f) => f.def.weapon && f.def.cls !== "air" && d2(f, at) < 260) || [...p.ghosts.values()].some((g) => g.def.weapon && d2(g, at) < 330);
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
      if (factories < 1 && order("land_factory", this.home.x + (WORLD / 2 - this.home.x) * 0.13, this.home.z + (WORLD / 2 - this.home.z) * 0.13)) continue;
      if (p.incM > 34 && has("fusion") < 1 + Math.floor(p.incM / 70) && p.metal > 500 && nearHome("fusion")) continue;
      if (lowE && planned("solar") < (boss ? 2 : 1) && solars < 34 && nearHome("solar")) continue;
      if (!boss && (poor || this.rng.next() < 0.85) && spot()) continue;
      if (boss && mex < 5 && spot()) continue;
      if (poor && factories >= 1) { this.help(b, ready); continue; }
      // guard the outermost extractor that has no tower
      const outer = mine.filter((u) => u.def.id === "mex" && d2(u, this.home) > 260 && !mine.some((t) => t.def.id === "laser_tower" && d2(t, u) < 130));
      if (!boss && outer.length && p.metal > 160 && this.rng.next() < 0.5) {
        const m = outer[this.rng.int(outer.length)]!;
        if (order("laser_tower", m.x + (WORLD / 2 - m.x) * 0.05, m.z + (WORLD / 2 - m.z) * 0.05)) continue;
      }
      if (has("radar") < 1 && p.incM > 8 && nearHome("radar")) continue;
      if (foes.some((f) => f.def.cls === "air") && has("aa_tower") < 4 && nearHome("aa_tower")) continue;
      if (p.metal > p.capM * 0.5 && factories < 1 + Math.floor(p.incM / 17) && nearHome("land_factory")) continue;
      if (p.incM > 22 && has("air_factory") < 1 && nearHome("air_factory")) continue;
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
    const f = ready.filter((u) => u.making).sort((a, c) => d2(a, b) - d2(c, b))[0];
    if (!f || sim.players[me]!.eff <= 0.7) return;
    this.helpUntil.set(b.id, sim.tick + LEVELS[this.level].help);
    sim.issue(me, { c: "order", units: [b.id], order: { t: "repair", target: f.id } });
  }

  private produce(ready: Unit[], n: (id: DefId) => number, foes: Unit[]): void {
    const { sim, me } = this, p = sim.players[me]!;
    const airThreat = foes.filter((f) => f.def.cls === "air").length;
    for (const f of ready) {
      if (f.def.cls !== "building" || !f.def.build || f.queue.length || f.making) continue;
      const make = (def: DefId, count = 1) => sim.issue(me, { c: "produce", factory: f.id, def, count });
      if (!f.rally) sim.issue(me, { c: "rally", factory: f.id, x: this.home.x + (WORLD / 2 - this.home.x) * 0.3, z: this.home.z + (WORLD / 2 - this.home.z) * 0.3 });
      if (f.def.id === "forge") { make("jotun"); continue; }
      if (f.def.id === "air_factory") { make(airThreat > n("fighter") || this.rng.next() < 0.3 ? "fighter" : "bomber"); continue; }
      const eng = Math.min(LEVELS[this.level].engineers, 4 + Math.floor(n("mex") / 3));
      if (n("engineer") < eng && (n("engineer") < 4 || this.rng.next() < 0.5)) { make("engineer"); continue; }
      if (n("scout") < 1 && this.rng.next() < 0.5) { make("scout"); continue; }
      if (airThreat > 1 && n("flak") < airThreat) { make("flak"); continue; }
      const r = this.rng.next(), late = p.incM > 14;
      make(late ? (r < 0.55 ? "tank" : r < 0.75 ? "artillery" : "raider") : r < 0.65 ? "raider" : "tank");
    }
  }

  private fight(ready: Unit[], foes: Unit[]): void {
    const { sim, me } = this;
    const army = ready.filter((u) => u.def.weapon && u.def.cls !== "building" && u.def.id !== "commander" && u.def.id !== "scout");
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
    const idle = wave.filter((u) => !u.orders.length && !u.target);
    if (this.aim && idle.length < wave.length * 0.6) return;
    const lead = wave[0]!, ghosts = [...sim.players[me]!.ghosts.values()].sort((a, b) => d2(a, lead) - d2(b, lead));
    this.aim = ghosts[0] ?? (d2(lead, this.foe) > 150 ? this.foe : sim.map.spots[this.rng.int(sim.map.spots.length)]!);
    sim.issue(me, { c: "order", units: wave.map((u) => u.id), order: { t: "attackMove", x: this.aim.x, z: this.aim.z } });
  }
}
