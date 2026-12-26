import type { DefId } from "../src/sim/defs.ts";
import type { Unit } from "../src/sim/sim.ts";
import { Stage, type Place } from "./stage.ts";

/** The great battle: both armies march out of the woods and meet in the open between their bases. */
export function war(seed: number, mid?: Place): Stage {
  const s = new Stage(seed, mid);
  for (const side of [0, 1]) s.base(side);
  const army = (side: number, front: number) => {
    const k = side ? 1 : -1, row = (def: DefId, n: number, back: number, across: number, wide: number, gap?: number) => s.draw(side, def, n, k * (front + back), across, wide, gap);
    const line = [...row("tank", 42, 0, 0, 14), ...row("heavy_tank", 9, 88, 0, 9, 44)], wings = [...row("raider", 14, -30, -290, 5), ...row("raider", 14, -30, 290, 5)];
    const guns = [...row("sniper", 8, 130, 0, 8, 44), ...row("artillery", 12, 185, 0, 12, 36)], flak = row("flak", 8, 155, 0, 8, 56), jotun = row("jotun", 1, 60, 200, 1);
    const bombers = row("bomber", 14, 520, -60, 7, 36), heavy = row("heavy_bomber", 6, 620, 80, 6, 52), fighters = [...row("fighter", 20, 430, 60, 7, 30), ...row("heavy_fighter", 6, 500, 0, 6, 40)];
    return { line, wings, guns, flak, jotun, bombers, heavy, fighters };
  };
  const armies = [army(0, 400), army(1, 400)];
  for (const [side, a] of armies.entries()) {
    const key = side ? "ember" : "fjord", all = (what: string, us: Unit[]) => us.forEach((u, i) => s.name(`${key} ${what} ${i}`, u));
    all("tank", a.line.filter((u) => u.def.id === "tank")); all("heavy", a.line.filter((u) => u.def.id === "heavy_tank")); all("raider", a.wings); all("gun", a.guns.filter((u) => u.def.id === "artillery")); all("sniper", a.guns.filter((u) => u.def.id === "sniper"));
    all("jotun", a.jotun); all("bomber", a.bombers); all("fafnir", a.heavy); all("fighter", a.fighters); all("flak", a.flak);
    s.when(0, () => { s.advance(a.line, 720); s.advance(a.wings, 760); s.advance(a.jotun, 760); s.advance(a.flak, 520, "move"); s.advance(a.guns, 470); });
    s.when(6, () => s.advance(a.fighters, 900));
    s.when(10, () => { const foe = armies[1 - side]!.line.filter((u) => !u.dead); a.bombers.forEach((b, i) => { const v = foe[(i * 3) % foe.length]; if (v) s.order([b], { t: "attackMove", x: v.x, z: v.z }); }); });
    s.when(26, () => s.order(a.heavy, { t: "attackMove", ...s.home(1 - side, 230) }));
  }
  return s;
}

/** The end: what is left of the orange side stands in its base, and all of the blue army is at the gate. */
export function siege(seed: number, mid?: Place): Stage {
  const s = new Stage(seed, mid), { sim } = s;
  for (const side of [0, 1]) s.base(side);
  // along the way between the bases, told from the orange commander
  const gate = Math.hypot(s.mid.x - sim.map.starts[1]!.x, s.mid.z - sim.map.starts[1]!.z), row = (side: number, def: DefId, n: number, front: number, across: number, wide: number, gap?: number) => s.draw(side, def, n, gate - front, across, wide, gap);
  const line = [...row(0, "tank", 36, 620, 0, 12), ...row(0, "heavy_tank", 9, 710, 0, 9, 44)], guns = [...row(0, "sniper", 8, 750, 0, 8, 44), ...row(0, "artillery", 12, 800, 0, 12, 36)], jotuns = [...row(0, "jotun", 1, 480, 120, 1), ...row(0, "jotun", 1, 500, -120, 1)], raiders = [...row(0, "raider", 12, 600, 260, 4), ...row(0, "raider", 12, 600, -260, 4)];
  const fafnir = row(0, "heavy_bomber", 10, 900, 60, 5, 56), valkyrie = row(0, "bomber", 14, 1000, -80, 7, 36), hugin = row(0, "fighter", 16, 820, 0, 8, 34);
  const guard = [...row(1, "tank", 27, 340, 0, 9), ...row(1, "heavy_tank", 6, 290, 0, 6, 50), ...row(1, "sniper", 5, 250, 0, 5, 60)], shield = row(1, "fighter", 14, 60, 0, 7, 32), jarl = sim.commander(1)!;
  const all = (what: string, us: Unit[]) => us.forEach((u, i) => s.name(`${what} ${i}`, u));
  all("fjord tank", line); all("fjord jotun", jotuns); all("fjord fafnir", fafnir); all("fjord bomber", valkyrie); all("fjord gun", guns.filter((u) => u.def.id === "artillery")); all("fjord fighter", hugin); all("ember tank", guard); all("fjord raider", raiders);
  // blue sees the whole base on its radar, so it can order strikes on it
  const eye = s.at(470, -330); sim["raise"]("radar", 0, eye.x, eye.z, 1);
  const power = [s.named.get("ember fusion 2")!, s.named.get("ember fusion")!], legs = [...line, ...jotuns];
  jarl.hp = 1e6; // not in this part of the film
  for (const p of power) s.end(p, () => s.burst(p, 5.5));
  s.when(0, () => { s.advance(line, 540); s.advance(raiders, 580); s.advance(jotuns, 600); s.advance(guns, 420); s.advance(hugin, 900); s.advance(shield, 500); });
  s.when(2, () => s.advance(fafnir, 820, "move"));
  s.when(10, () => power.forEach((p, i) => s.order(fafnir.filter((_, k) => k % 2 === i), { t: "attack", target: p.id })));
  s.when(6, () => valkyrie.forEach((b, i) => { const v = guard[(i * 2) % guard.length]!; if (!v.dead) s.order([b], { t: "attackMove", x: v.x, z: v.z }); }));
  s.when(18, () => s.order(legs, { t: "attack", target: jarl.id }));
  return s;
}

/** When the orange commander falls, in seconds of `fall`. */
export const FALL = 9;
/** The last stand: the way into the base is open, the power is gone, and two giants come over the edge. All else in the base still stands, until its commander does not. */
export function fall(seed: number): Stage {
  const s = new Stage(seed), { sim } = s, jarl = sim.commander(1)!, gate = Math.hypot(s.mid.x - sim.map.starts[1]!.x, s.mid.z - sim.map.starts[1]!.z);
  for (const side of [0, 1]) s.base(side);
  const row = (def: DefId, n: number, front: number, across: number, wide: number, gap?: number) => s.draw(0, def, n, gate - front, across, wide, gap), gone = (u: Unit) => { if (u.def.id === "fusion") u.progress = 0.99; sim["kill"](u, 0); }; // half a plant does not blow up
  s.when(0.2, () => { for (const u of sim.units.filter((v) => v.owner === 1 && (v.def.weapon && v.def.cls === "building" && v.def.weapon.hits === "ground" || v.def.id === "fusion"))) gone(u); });
  const stand = s.home(1, 84, -4); jarl.x = jarl.px = stand.x; jarl.z = jarl.pz = stand.z; jarl.heading = jarl.turret = s.heading(1);
  for (const u of sim.units) if (u.owner === 1) u.hp = 1e6; // it takes every hit until the film says so
  const giants = [...row("jotun", 1, 330, 62, 1), ...row("jotun", 1, 345, -66, 1)], line = [...row("tank", 24, 330, 0, 8, 40), ...row("heavy_tank", 6, 300, 0, 6, 62)], over = [...row("fighter", 14, 620, 0, 7, 36), ...row("heavy_bomber", 6, 560, 40, 6, 60)];
  giants.forEach((u, i) => s.name(`giant ${i}`, u)); line.forEach((u, i) => s.name(`fjord tank ${i}`, u)); over.forEach((u, i) => s.name(`fjord wing ${i}`, u));
  s.when(0, () => { s.advance(giants, 150, "move"); s.advance(line, 130, "move"); s.advance(over, 900, "move"); });
  s.when(7.6, () => s.order(giants, { t: "attack", target: jarl.id }));
  s.when(FALL, () => s.fall(1, 170));
  return s;
}

/** When the orange giant falls, in seconds of `duel`. */
export const DOWN = 7;
/** Two giants, and the tanks around their feet. */
export function duel(seed: number): Stage {
  const s = new Stage(seed), { sim } = s, A = 165;
  for (const side of [0, 1]) s.base(side);
  const giants = [0, 1].map((side) => s.draw(side, "jotun", 1, side ? 150 : -150, A, 1)[0]!);
  for (const side of [0, 1]) {
    const k = side ? 1 : -1, key = side ? "ember" : "fjord", tanks = [...s.draw(side, "tank", 9, k * 190, A - 85, 3, 30), ...s.draw(side, "tank", 9, k * 200, A + 95, 3, 30), ...s.draw(side, "heavy_tank", 3, k * 240, A, 3, 50)];
    s.name(`${key} giant`, giants[side]); tanks.forEach((u, i) => s.name(`${key} tank ${i}`, u));
    s.draw(side, "sniper", 4, k * 330, A, 4, 60); s.advance(s.draw(side, "fighter", 9, k * 520, A, 5, 40), 900);
    s.when(0, () => { s.advance([giants[side]!], 60, "move"); s.advance(tanks, 160); });
    s.when(1.5, () => s.order([giants[side]!], { t: "attack", target: giants[1 - side]!.id }));
  }
  giants[1]!.hp = 1e6; s.when(DOWN, () => { const g = giants[1]!; sim["kill"](g, 0); s.burst(g, 4.2, 5); });
  return s;
}

export function tally(s: Stage): string { const n = (o: number, f: (u: Unit) => boolean) => s.sim.units.filter((u) => u.owner === o && !u.dead && f(u)).length; return [0, 1].map((o) => `${n(o, (u) => u.def.cls === "ground")}g ${n(o, (u) => u.def.cls === "air")}a ${n(o, (u) => u.def.cls === "building")}b`).join(" | "); }
