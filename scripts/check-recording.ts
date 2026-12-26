/**
 * Is a recording true to the match? Script against script on each map, played three times: without the recorder,
 * with it, and again from the orders in the recording. All three must end the same. Then what happened, what was in
 * store, what stands on the map, and all that is drawn, must be in the recording as it was. Then the same for five
 * minutes with orders that no script gives.
 *   bun scripts/check-recording.ts               maps 1-20
 *   bun scripts/check-recording.ts --maps 21-40  other maps
 *   bun scripts/check-recording.ts --size large  on large maps
 *   bun scripts/check-recording.ts --outset economy  with a small economy from the start
 */
import { gzipSync } from "node:zlib";
import { SkirmishAI, levelIncome, type Level } from "../src/ai/skirmish.ts";
import { BARE, DEFS, OUTSETS, SIZES, TICK, USUAL, isOutset, isSize, type OutsetName, type SizeName, type UnitDef } from "../src/sim/defs.ts";
import { Sim, type Command, type Fx, type Happening, type Order, type Projectile, type Unit } from "../src/sim/sim.ts";
import { playAgain, stateOf } from "../src/record/again.ts";
import { readDrawing, type DrawnShot, type DrawnUnit } from "../src/record/drawing.ts";
import { readLog, type Line } from "../src/record/log.ts";
import { Recorder } from "../src/record/recorder.ts";

const AT_ONCE = 6, LEVELS: Level[] = ["easy", "normal", "hard"];
/** How far a unit may be from the straight line between two samples. A scout that turned at full speed was 12 from it, the most on 104 maps. */
const OFF = { ground: 15, air: 25 };

/** A match between two scripts, up to `limit` ticks. Goes on for a while after it has been decided, as in the browser. `also` may give orders of its own before each step. */
export function play(seed: number, limit: number, record: boolean, also: (sim: Sim) => void = () => {}, size?: SizeName, outset?: OutsetName): { sim: Sim; rec: Recorder | null; most: number } {
  const levels = [LEVELS[seed % 3]!, LEVELS[(seed >> 1) % 3]!], sim = new Sim(seed, levels.map((l) => ({ name: l, incomeMul: levelIncome(l) })), size, outset), ai = levels.map((l, i) => new SkirmishAI(sim, i, l));
  const rec = record ? new Recorder(sim, { version: "test", seed, wait: false, players: levels.map((l) => ({ name: l, who: "script", level: l, incomeMul: levelIncome(l) })) }) : null;
  let most = 0;
  for (let after = 0; sim.tick < limit && after < 26; ) {
    for (const a of ai) a.tick();
    also(sim);
    sim.step();
    rec?.note();
    sim.fx.length = 0;
    most = Math.max(most, sim.units.length);
    if (sim.over) after++;
  }
  rec?.end(sim.over ? "over" : "limit");
  return { sim, rec, most };
}

const near = (a: number, b: number, off: number) => Math.abs(a - b) <= off + 1e-6;
const turned = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) <= Math.PI / 1024 + 1e-6;
const orderSame = (a: Order, b: Order) => a.t === b.t && ("target" in a && "target" in b ? a.target === b.target
  : a.t === "build" && b.t === "build" ? a.def === b.def && (a.site ?? 0) === (b.site ?? 0) && near(a.x, b.x, 1 / 16) && near(a.z, b.z, 1 / 16)
  : "fx" in a && "x" in b && near(a.x, b.x, 1 / 16) && near(a.z, b.z, 1 / 16) && near(a.fx!, ("fx" in b && b.fx) || b.x, 1 / 16) && near(a.fz!, ("fz" in b && b.fz) || b.z, 1 / 16)); // the point where a patrol began has no goal of its own

/** The first field of a drawn unit that is not as it is in the match, or nothing. */
export function unlike(d: DrawnUnit, u: Unit): string | undefined {
  const same: Record<keyof DrawnUnit, boolean> = {
    id: d.id === u.id, owner: d.owner === u.owner, type: d.type === u.def.id, x: near(d.x, u.x, 1 / 16), z: near(d.z, u.z, 1 / 16), y: near(d.y, u.y, 1 / 16), heading: turned(d.heading, u.heading), turret: turned(d.turret, u.turret),
    hp: d.hp === Math.ceil(u.hp), progress: near(d.progress, u.progress, 0.001) && (d.progress === 1) === (u.progress >= 1), lastHit: d.lastHit === u.lastHit, target: d.target === u.target,
    job: JSON.stringify(d.job) === JSON.stringify(u.job), making: d.making?.def === u.making?.def && near(d.making?.progress ?? 0, u.making?.progress ?? 0, 0.001), repeat: d.repeat === u.repeat,
    rally: !d.rally === !u.rally && (!d.rally || (near(d.rally.x, u.rally!.x, 1 / 16) && near(d.rally.z, u.rally!.z, 1 / 16))), queue: JSON.stringify(d.queue) === JSON.stringify(u.queue),
    orders: d.orders.length === u.orders.length && d.orders.every((o, i) => orderSame(o, u.orders[i]!)),
  };
  return (Object.keys(same) as (keyof DrawnUnit)[]).find((k) => !same[k]);
}
const fxSame = (a: Fx, b: Fx) => a.k === b.k && Object.keys(b).every((k) => { const v = (a as unknown as Record<string, unknown>)[k], w = (b as unknown as Record<string, unknown>)[k]; return typeof w === "number" ? near(v as number, w, k === "big" ? 0.005 : 1 / 16) : v === w; });

/** What stands on the map according to the log, after each step it has economy for. */
export function standing(lines: Line[], fault: (s: string) => void): Map<number, number[]> {
  const on = new Set<number>(), out = new Map<number, number[]>();
  for (const l of lines) {
    if (l.e === "started" || (l.e === "finished" && l.factory !== undefined)) { if (on.has(l.id)) fault(`#${l.id} came twice`); on.add(l.id); }
    else if (l.e === "lost" || l.e === "fell") { if (!on.delete(l.id)) fault(`#${l.id} is gone, but never stood there`); }
    else if (l.e === "economy") out.set(l.tick, [...on].sort((a, b) => a - b));
  }
  return out;
}

/** What the log must say of something that happened, worked out without the recorder. */
function told(h: Exclude<Happening, { e: "fired" }>): object {
  const thing = (u: { id: number; def: UnitDef; owner: number }) => ({ id: u.id, type: u.def.id, side: u.owner }), { e } = h;
  switch (h.e) {
    case "command": return { e, side: h.player, cmd: h.cmd, refused: h.answer ?? undefined, took: h.took ?? undefined };
    case "started": return { e, ...thing(h.u), x: h.u.x, z: h.u.z, built: h.u.progress };
    case "making": return { e, factory: h.f.id, type: h.f.making!.def, side: h.f.owner };
    case "finished": return { e, ...thing(h.u), x: h.u.x, z: h.u.z, factory: h.f?.id };
    case "upgraded": return { e, ...thing(h.u), was: h.was.id };
    case "calledOff": return { e, factory: h.f.id, type: h.def.id, side: h.f.owner, built: h.progress, metal: h.metal, energy: h.energy };
    case "lost": case "fell": return { e, ...thing(h.u), x: h.u.x, z: h.u.z, built: h.u.progress, making: h.u.making ? { type: h.u.making.def, built: h.u.making.progress } : undefined, ...(h.e === "lost" && { by: h.by && thing(h.by), blast: h.blast || undefined }) };
    case "saw": return { e, by: h.player, ...thing(h.g), x: h.g.x, z: h.g.z, was: h.was?.id };
    case "foundGone": return { e, by: h.player, ...thing(h.g) };
  }
}
/** What the log must say of the economy. */
const economy = (s: Sim): object[] => s.players.map((p) => ({ metal: p.metal, energy: p.energy, metalRoom: p.capM, energyRoom: p.capE, metalIn: p.incM, energyIn: p.incE, metalWanted: p.useM, energyWanted: p.useE, eff: p.eff, fromWrecks: p.wreckM, stats: { ...p.stats } }));
/** The first field of a line that is not as it must be, or nothing. Numbers are rounded in the log. */
export function wrong(line: object, must: object, path = ""): string | undefined {
  const a = line as Record<string, unknown>, b = must as Record<string, unknown>;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const v = a[k], w = b[k], name = path + k;
    if (v && w && typeof v === "object" && typeof w === "object") { const deep = wrong(v, w, `${name}.`); if (deep) return deep; }
    else if (typeof v === "number" && typeof w === "number" ? !near(v, w, k === "built" || k === "eff" ? 0.0005 : 0.05) : v !== w) return `${name} is ${JSON.stringify(v) ?? "missing"}, not ${JSON.stringify(w) ?? "there"}`;
  }
}
/** The first thing about a shell, missile or bomb that is not as it was, or nothing. */
export function missed(d: DrawnShot, p: Projectile, fired: number, at: number): string | undefined {
  const same: Partial<Record<keyof DrawnShot, boolean>> = {
    fired: d.fired === fired, by: d.by === p.by.id, kind: d.kind === p.kind, owner: d.owner === p.owner, landed: d.landed === p.dead, damage: d.damage === Math.round(p.damage), target: d.target === at,
    from: [p.sx, p.sy, p.sz].every((v, i) => near(d.from[i]!, v, 1 / 16)), to: [p.tx, p.ty, p.tz].every((v, i) => near(d.to[i]!, v, 1 / 16)), seconds: near(d.seconds, p.kind === "missile" ? p.t : p.dur, 0.0005),
  };
  return Object.entries(same).find(([, ok]) => !ok)?.[0];
}

/** Orders for the first side that no script gives: several kinds in a factory, called off, on repeat, and long rows of orders of every kind. Gives how many were refused. */
export function ownOrders(s: Sim): number {
  if (s.tick % 50) return 0;
  let refused = 0;
  const say = (cmd: Command) => { if (s.issue(0, cmd)) refused++; }, mine = s.units.filter((u) => u.owner === 0 && u.progress >= 1), ids = (f: (u: Unit) => unknown) => mine.filter(f).map((u) => u.id);
  const f = mine.find((u) => u.def.id === "land_factory"), b = s.commander(0), foe = s.units.find((u) => u.owner === 1 && s.sees(0, u)), [wreck] = s.wrecks.keys();
  if (foe) say({ c: "order", units: ids(() => true), order: { t: "attack", target: foe.id } });
  if (s.tick % 200 || !f || !b) return refused;
  for (const def of ["raider", "tank", "engineer", "bomber"] as const) say({ c: "produce", factory: f.id, def, count: 2 }); // it makes no bombers
  say({ c: "produce", factory: f.id, def: "raider", count: -1 });
  say({ c: "repeat", factory: f.id, on: s.tick % 400 > 0 });
  say({ c: "rally", factory: f.id, x: b.x + 100, z: b.z });
  for (const order of [{ t: "move", x: 900, z: 900 }, { t: "patrol", x: 1100, z: 1000 }, { t: "attackMove", x: 1024, z: 1024 }, { t: "guard", target: b.id }] as const) say({ c: "order", units: ids((u) => u.def.weapon && u.def.cls === "ground"), order, queue: true });
  for (const order of [{ t: "repair", target: f.id }, { t: "reclaim", target: wreck ?? 0 }] as const) say({ c: "order", units: ids((u) => u.def.id === "engineer"), order, queue: true });
  return refused;
}

export interface Checked { seed: number; /** of the map that was played */ size: SizeName; ticks: number; units: number; samples: number; faults: string[]; off: { ground: number; air: number }; kb: { log: number; drawing: number }; raw: { log: number; drawing: number } }

/** Plays a map and compares. `spoil` may change the recording first, for the test of this test. `also`: as in `play`. */
export function check(seed: number, limit = 15_000, spoil: (lines: Line[]) => void = () => {}, also?: (sim: Sim) => void, size?: SizeName, outset?: OutsetName): Checked {
  const faults: string[] = [], fault = (s: string) => { if (faults.length < 10) faults.push(s); };
  const bare = play(seed, limit, false, also, size, outset), { sim, rec, most } = play(seed, limit, true, also, size, outset), end = stateOf(sim), changed = stateOf(bare.sim) !== end;
  const log = rec!.log.from(), drawing = rec!.drawing.from(), { lines, whole } = readLog(new TextDecoder().decode(log));
  if (!whole) fault("the log is not whole");
  spoil(lines);

  const stands = standing(lines, fault), drawn = readDrawing(drawing), off = { ground: 0, air: 0 }, happened = new Map<number, { fx: Fx[]; shots: DrawnShot[] }>(), flying = new Map<Projectile, { fired: number; at: number }>();
  let samples = 0, was = new Map<number, DrawnUnit>(), between: Map<number, [number, number]>[] = [], land = false, wrecks = 0;
  const next = () => { for (let d = drawn.next().value; d; d = drawn.next().value) if (d.k === "events") { const h = happened.get(d.tick); h?.fx.push(...d.fx); h?.shots.push(...d.shots); if (!h) happened.set(d.tick, d); } else return d; }; // two for the last tick: what is still in the air comes with the end
  const compare = (s: Sim) => {
    const d = next();
    if (d?.k !== "sample" || d.tick !== s.tick) return fault(`no sample for tick ${s.tick}`);
    samples++;
    if (d.units.length !== s.units.length) return fault(`${d.units.length} units drawn at ${s.tick}, and there are ${s.units.length}`);
    d.units.forEach((u, i) => { const k = unlike(u, s.units[i]!); if (k) fault(`${k} of #${u.id} at ${s.tick}`); });
    if (d.wrecks.length !== s.wrecks.size) fault(`${d.wrecks.length} wrecks drawn at ${s.tick}, and there are ${s.wrecks.size}`);
    for (const w of d.wrecks) { wrecks++; const v = s.wrecks.get(w.id); if (!v || v.def.id !== w.type || !near(v.x, w.x, 1 / 16) || !near(v.z, w.z, 1 / 16) || !turned(v.heading, w.heading) || !near(v.metal, w.metal, 0.05) || !near(v.full, w.full, 0.05)) fault(`wreck #${w.id} at ${s.tick}`); }
    const now = new Map(d.units.map((u) => [u.id, u]));
    between.forEach((places, i) => { for (const [id, [x, z]] of places) {
      const a = was.get(id), b = now.get(id), k = (i + 1) / (between.length + 1);
      if (a && b) { const cls = DEFS[a.type].cls === "air" ? "air" : "ground"; off[cls] = Math.max(off[cls], Math.hypot(a.x + (b.x - a.x) * k - x, a.z + (b.z - a.z) * k - z)); }
    } });
    was = now; between = [];
  };
  const first = drawn.next().value;
  if (first?.k === "land") {
    const { map } = sim;
    land = first.heights.every((h, i) => near(h, map.heights[i]!, 1 / 128)) && [first.blocked, first.water].every((c, i) => c.every((v, k) => v === (i ? map.water : map.blocked)[k])) && JSON.stringify([first.head.spots, first.head.starts]) === JSON.stringify([map.spots, map.starts]);
  }
  if (!land) fault("the land");
  const effects: [number, Fx[]][] = [], shots = new Map<number, { p: Projectile; fired: number; at: number }[]>(), tale: { tick: number; e: string }[] = [], stores: { tick: number; sides: object[] }[] = [];
  let begun = false;
  const again = playAgain(lines, (s) => {
    if (!begun) { begun = true; next(); } // the sample of the start
    if (s.fx.length) effects.push([s.tick, [...s.fx]]);
    for (const [p, f] of flying) if (p.dead || s.tick === sim.tick) { shots.set(s.tick, [...(shots.get(s.tick) ?? []), { p, ...f }]); flying.delete(p); }
    if (s.tick % 10 === 0) stores.push({ tick: s.tick, sides: economy(s) });
    const count = stands.get(s.tick);
    if (s.tick % 10 === 0 && JSON.stringify(count) !== JSON.stringify(s.units.map((u) => u.id))) fault(`what stands at ${s.tick}`);
    if (s.tick % 5 === 0 || s.tick === sim.tick) compare(s); else between.push(new Map(s.units.map((u) => [u.id, [u.x, u.z]])));
  }, (h, s) => {
    if (h.e === "fired") flying.set(h.p, { fired: s.tick, at: h.at.id }); // some land in the same step
    else tale.push(structuredClone({ tick: s.tick, ...told(h) }) as (typeof tale)[number]); // units go on changing
  });
  next();
  for (const [tick, fx] of effects) { const got = happened.get(tick)?.fx ?? []; if (got.length !== fx.length || !got.every((f, i) => fxSame(f, fx[i]!))) fault(`shots and explosions at ${tick}`); }
  for (const [tick, d] of happened) {
    const left = [...d.shots];
    for (const { p, fired, at } of shots.get(tick) ?? []) {
      const i = left.findIndex((q) => !missed(q, p, fired, at)), like = i < 0 ? left.findIndex((q) => q.by === p.by.id && q.fired === fired) : i;
      if (i < 0) fault(`the ${p.kind} that ended at ${tick}: ${like < 0 ? "it is not drawn" : `"${missed(left[like]!, p, fired, at)}" is wrong`}`);
      if (like >= 0) left.splice(like, 1);
    }
    for (const q of left) fault(`the ${q.kind} drawn at ${tick}: nobody fired it, or it is there twice`);
  }
  for (const [tick, all] of shots) if (!happened.has(tick)) fault(`the ${all[0]!.p.kind} that ended at ${tick}: it is not drawn`);
  // kind by kind, so that one that is missing is named
  const own = lines.filter((l) => l.tick > 0 || l.e !== "started"); // what stands there from the start
  for (const e of ["command", "started", "making", "finished", "upgraded", "calledOff", "lost", "fell", "saw", "foundGone"]) {
    const got = own.filter((l) => l.e === e), must = tale.filter((l) => l.e === e), i = must.findIndex((m, k) => got[k] && wrong(got[k], m));
    if (got.length !== must.length) fault(`the log has ${got.length} lines "${e}", and it happened ${must.length} times`);
    else if (i >= 0) fault(`"${e}" at ${must[i]!.tick} in the log: ${wrong(got[i]!, must[i]!)}`);
  }
  for (const { tick, sides } of stores) { const l = lines.find((o) => o.e === "economy" && o.tick === tick), k = l?.e === "economy" ? wrong(l.sides, sides) : "it is not there"; if (k) { fault(`"economy" at ${tick} in the log: ${k}`); break; } }
  if (stateOf(again) !== end) faults.unshift("the orders, given again, end in another state");
  if (changed) faults.unshift("the recorder changed the match"); // and then the rest need not hold either
  if (off.ground > OFF.ground || off.air > OFF.air) fault(`${off.ground.toFixed(1)} on the ground and ${off.air.toFixed(1)} in the air from the straight line`);
  if (!samples || !effects.length || (sim.tick > 3000 && (!shots.size || !wrecks))) fault("nothing was compared");
  const kb = (b: Uint8Array) => Math.round(gzipSync(b).length / 1024);
  return { seed: sim.map.seed, size: sim.map.size.name, ticks: sim.tick, units: most, samples, faults, off, kb: { log: kb(log), drawing: kb(drawing) }, raw: { log: log.length >> 10, drawing: drawing.length >> 10 } };
}

async function main(args: string[]): Promise<void> {
  if (args[0] === "--one") { // one map, in a process of its own
    const seed = Number(args[1]), size = args[2] as SizeName, outset = args[3] as OutsetName, r = check(seed, undefined, undefined, undefined, size, outset);
    r.faults.push(...check(seed, 3000, undefined, ownOrders, size, outset).faults.map((f) => `with orders no script gives: ${f}`));
    return console.log(JSON.stringify(r));
  }
  const arg = (k: string, d: string) => { const i = args.indexOf(`--${k}`); return i < 0 ? d : args[i + 1] ?? ""; }, size = arg("size", USUAL), outset = arg("outset", BARE);
  if (!isSize(size)) throw new Error("size: " + Object.keys(SIZES).join(" "));
  if (!isOutset(outset)) throw new Error("outset: " + Object.keys(OUTSETS).join(" "));
  const [, from, to] = /^(\d+)-(\d+)$/.exec(arg("maps", "1-20"))?.map(Number) ?? [];
  if (!from || !to || to < from) throw new Error("maps: a range such as 1-20");
  const maps = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let seed = maps.shift(); seed !== undefined; seed = maps.shift()) {
      const p = Bun.spawn([process.execPath, import.meta.path, "--one", String(seed), size, outset], { stdout: "pipe", stderr: "inherit" }), out = await new Response(p.stdout).text();
      if (await p.exited) { console.log(`${size} map ${seed}: stopped`); process.exitCode = 1; continue; }
      const r = JSON.parse(out) as Checked, min = (r.ticks * TICK) / 60;
      console.log(`${r.size} map ${r.seed}: ${r.faults.length ? `FAILED: ${r.faults.join("; ")}` : "ok"}. ${min.toFixed(1)} min, ${r.units} units at most, ${r.samples} samples, off the line ${r.off.ground.toFixed(1)} on the ground and ${r.off.air.toFixed(1)} in the air, log ${r.kb.log} KB and drawing ${r.kb.drawing} KB gzipped (${r.raw.log} and ${r.raw.drawing} before)`);
      if (r.faults.length) process.exitCode = 1;
    }
  }));
}
if (import.meta.main) await main(process.argv.slice(2));
