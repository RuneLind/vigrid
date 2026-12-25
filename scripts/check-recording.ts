/**
 * Is a recording true to the match? Script against script on each map, played three times: without the recorder,
 * with it, and again from the orders in the recording. All three must end the same. Then what stands on the map,
 * and all that is drawn, must be in the recording as it was.
 *   bun scripts/check-recording.ts               maps 1-20
 *   bun scripts/check-recording.ts --maps 21-40  other maps
 */
import { gzipSync } from "node:zlib";
import { SkirmishAI, levelIncome, type Level } from "../src/ai/skirmish.ts";
import { TICK } from "../src/sim/defs.ts";
import { Sim, type Fx, type Order, type Projectile, type Unit } from "../src/sim/sim.ts";
import { playAgain, stateOf } from "../src/record/again.ts";
import { readDrawing, type DrawnShot, type DrawnUnit } from "../src/record/drawing.ts";
import { readLog, type Line } from "../src/record/log.ts";
import { Recorder } from "../src/record/recorder.ts";

const AT_ONCE = 6, LEVELS: Level[] = ["easy", "normal", "hard"];
/** How far a unit may be from the straight line between two samples. */
const OFF = { ground: 10, air: 25 };

/** A match between two scripts, up to `limit` ticks. Goes on for a while after it has been decided, as in the browser. */
export function play(seed: number, limit: number, record: boolean): { sim: Sim; rec: Recorder | null; most: number } {
  const levels = [LEVELS[seed % 3]!, LEVELS[(seed >> 1) % 3]!], sim = new Sim(seed, levels.map((l) => ({ name: l, incomeMul: levelIncome(l) }))), ai = levels.map((l, i) => new SkirmishAI(sim, i, l));
  const rec = record ? new Recorder(sim, { version: "test", seed, wait: false, players: levels.map((l) => ({ name: l, who: "script", level: l, incomeMul: levelIncome(l) })) }) : null;
  let most = 0;
  for (let after = 0; sim.tick < limit && after < 26; ) {
    for (const a of ai) a.tick();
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
  : "x" in a && "x" in b && "fx" in a && "fx" in b && near(a.x, b.x, 1 / 16) && near(a.z, b.z, 1 / 16) && near(a.fx!, b.fx!, 1 / 16) && near(a.fz!, b.fz!, 1 / 16));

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
export function standing(lines: Line[]): Map<number, number[]> {
  const on = new Set<number>(), out = new Map<number, number[]>();
  for (const l of lines) {
    if (l.e === "started" || (l.e === "finished" && l.factory !== undefined)) { if (on.has(l.id)) throw new Error(`#${l.id} came twice`); on.add(l.id); }
    else if (l.e === "lost" || l.e === "fell") { if (!on.delete(l.id)) throw new Error(`#${l.id} is gone, but never stood there`); }
    else if (l.e === "economy") out.set(l.tick, [...on].sort((a, b) => a - b));
  }
  return out;
}

export interface Checked { seed: number; ticks: number; units: number; samples: number; faults: string[]; off: { ground: number; air: number }; kb: { log: number; drawing: number }; raw: { log: number; drawing: number } }

/** Plays a map and compares. `spoil` may change the recording first, for the test of this test. */
export function check(seed: number, limit = 15_000, spoil: (lines: Line[]) => void = () => {}): Checked {
  const faults: string[] = [], fault = (s: string) => { if (faults.length < 10) faults.push(s); };
  const bare = play(seed, limit, false), { sim, rec, most } = play(seed, limit, true), end = stateOf(sim);
  if (stateOf(bare.sim) !== end) fault("the recorder changed the match");
  const log = rec!.log.from(), drawing = rec!.drawing.from(), { lines, whole } = readLog(new TextDecoder().decode(log));
  if (!whole) fault("the log is not whole");
  spoil(lines);

  const stands = standing(lines), drawn = readDrawing(drawing), off = { ground: 0, air: 0 }, happened = new Map<number, { fx: Fx[]; shots: DrawnShot[] }>(), flying = new Map<Projectile, number>();
  let samples = 0, was = new Map<number, DrawnUnit>(), between: Map<number, [number, number]>[] = [], land = false, wrecks = 0;
  const next = () => { for (let d = drawn.next().value; d; d = drawn.next().value) if (d.k === "events") happened.set(d.tick, d); else return d; };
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
      if (a && b) { const cls = s.byId.get(id)!.def.cls === "air" ? "air" : "ground"; off[cls] = Math.max(off[cls], Math.hypot(a.x + (b.x - a.x) * k - x, a.z + (b.z - a.z) * k - z)); }
    } });
    was = now; between = [];
  };
  const first = drawn.next().value;
  if (first?.k === "land") {
    const { map } = sim;
    land = first.heights.every((h, i) => near(h, map.heights[i]!, 1 / 128)) && [first.blocked, first.water].every((c, i) => c.every((v, k) => v === (i ? map.water : map.blocked)[k])) && JSON.stringify([first.head.spots, first.head.starts]) === JSON.stringify([map.spots, map.starts]);
  }
  if (!land) fault("the land");
  const effects: [number, Fx[]][] = [], shots: [number, Projectile, number][] = [];
  let begun = false;
  const again = playAgain(lines, (s) => {
    if (!begun) { begun = true; next(); } // the sample of the start
    for (const p of s.projectiles) if (!flying.has(p)) flying.set(p, s.tick);
    if (s.fx.length) effects.push([s.tick, [...s.fx]]);
    for (const [p, at] of flying) if (p.dead) { shots.push([s.tick, p, at]); flying.delete(p); }
    const count = stands.get(s.tick);
    if (s.tick % 10 === 0 && JSON.stringify(count) !== JSON.stringify(s.units.map((u) => u.id))) fault(`what stands at ${s.tick}`);
    if (s.tick % 5 === 0 || s.tick === sim.tick) compare(s); else between.push(new Map(s.units.map((u) => [u.id, [u.x, u.z]])));
  });
  next();
  for (const [tick, fx] of effects) { const got = happened.get(tick)?.fx ?? []; if (got.length !== fx.length || !got.every((f, i) => fxSame(f, fx[i]!))) fault(`shots and explosions at ${tick}`); }
  for (const [tick, p, at] of shots) {
    const d = happened.get(tick)?.shots.find((q) => q.by === p.by.id && q.fired === at && near(q.from[0], p.sx, 1 / 16) && near(q.from[2], p.sz, 1 / 16));
    if (!d || d.kind !== p.kind || d.owner !== p.owner || !d.landed || d.damage !== p.damage || ![p.tx, p.ty, p.tz].every((v, i) => near(d.to[i]!, v, 1 / 16)) || (p.target && d.target !== p.target) || !near(d.seconds, p.kind === "missile" ? p.t : p.dur, 0.0005)) fault(`a ${p.kind} that landed at ${tick}`);
  }
  if (stateOf(again) !== end) faults.unshift("the orders, given again, end in another state");
  if (off.ground > OFF.ground || off.air > OFF.air) fault(`${off.ground.toFixed(1)} on the ground and ${off.air.toFixed(1)} in the air from the straight line`);
  if (!samples || !effects.length || (sim.tick > 3000 && (!shots.length || !wrecks))) fault("nothing was compared");
  const kb = (b: Uint8Array) => Math.round(gzipSync(b).length / 1024);
  return { seed, ticks: sim.tick, units: most, samples, faults, off, kb: { log: kb(log), drawing: kb(drawing) }, raw: { log: log.length >> 10, drawing: drawing.length >> 10 } };
}

async function main(args: string[]): Promise<void> {
  if (args[0] === "--one") return console.log(JSON.stringify(check(Number(args[1])))); // one map, in a process of its own
  const [from, to] = (args[0] === "--maps" ? args[1]! : "1-20").split("-").map(Number) as [number, number], maps = Array.from({ length: to - from + 1 }, (_, i) => from + i);
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let seed = maps.shift(); seed !== undefined; seed = maps.shift()) {
      const p = Bun.spawn([process.execPath, import.meta.path, "--one", String(seed)], { stdout: "pipe", stderr: "inherit" }), out = await new Response(p.stdout).text();
      if (await p.exited) { console.log(`map ${seed}: stopped`); process.exitCode = 1; continue; }
      const r = JSON.parse(out) as Checked, min = (r.ticks * TICK) / 60;
      console.log(`map ${r.seed}: ${r.faults.length ? `FAILED: ${r.faults.join("; ")}` : "ok"}. ${min.toFixed(1)} min, ${r.units} units at most, ${r.samples} samples, off the line ${r.off.ground.toFixed(1)} on the ground and ${r.off.air.toFixed(1)} in the air, log ${r.kb.log} KB and drawing ${r.kb.drawing} KB gzipped (${r.raw.log} and ${r.raw.drawing} before)`);
      if (r.faults.length) process.exitCode = 1;
    }
  }));
}
if (import.meta.main) await main(process.argv.slice(2));
