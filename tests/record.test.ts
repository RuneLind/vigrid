import { describe, expect, test } from "bun:test";
import { check, play } from "../scripts/check-recording.ts";
import { LlmCommander } from "../src/llm/commander.ts";
import { readDrawing } from "../src/record/drawing.ts";
import { readLog, type Line } from "../src/record/log.ts";
import { pack, unpack } from "../src/record/pack.ts";
import { Recorder } from "../src/record/recorder.ts";
import type { DefId } from "../src/sim/defs.ts";
import { MAX_ORDERS, Sim, type Unit } from "../src/sim/sim.ts";

const text = (r: Recorder) => new TextDecoder().decode(r.log.from());
const read = (r: Recorder) => readLog(text(r)).lines;
const kind = <E extends Line["e"]>(lines: Line[], e: E) => lines.filter((l): l is Extract<Line, { e: E }> => l.e === e);
const INFO = { version: "test", wait: false, players: [{ name: "A", who: "person" as const, incomeMul: 1 }, { name: "B", who: "script" as const, incomeMul: 1 }] };
/** A match with nobody in it but the commanders, and its recorder. */
function duel(seed = 7) {
  let ms = 0;
  const s = new Sim(seed, INFO.players), rec = new Recorder(s, { ...INFO, seed }, () => ms);
  return { s, rec, step: (n = 1) => { for (let i = 0; i < n; i++) { s.step(); rec.note(); s.fx.length = 0; } }, wait: (t: number) => { ms += t; } };
}
/** Puts something on the map that the log knows of, as if it had been built. */
function put({ s, rec }: ReturnType<typeof duel>, def: DefId, owner: number, x: number, z: number): Unit {
  const u = s.spawn(def, owner, x, z, 1);
  rec["happened"]({ e: "finished", u, f: s.units[0] });
  return u;
}

describe("a recorded match", () => {
  for (const seed of [2, 20]) test(`map ${seed}: the recorder changes nothing, the orders give the same match again, and all that is drawn is there`, () => {
    const r = check(seed);
    expect(r.faults).toEqual([]);
    expect(r.samples).toBeGreaterThan(700);
  }, 60_000);

  test("a recording that lacks one order or one building is found out", () => {
    const without = (e: Line["e"], nth: number) => check(20, 1500, (lines) => { lines.splice(lines.findIndex((l) => l.e === e && !nth--), 1); }).faults;
    expect(check(20, 1500).faults).toEqual([]);
    expect(without("command", 3)[0]).toBe("the orders, given again, end in another state");
    expect(without("started", 2).join()).toContain("what stands at 10");
  }, 60_000);

  test("one that was cut off can be read up to there", () => {
    const { rec } = play(20, 600, true), log = text(rec!), drawing = rec!.drawing.from();
    expect(readLog(log).whole).toBe(true);
    const cut = readLog(log.slice(0, log.length - 50)), all = readLog(log).lines;
    expect(cut.whole).toBe(false);
    expect(cut.lines).toEqual(all.slice(0, -1));
    expect(readLog(`${log}{"tick":600,"e":"ans`)).toEqual({ lines: all, whole: false }); // while a late answer was written
    const last = (b: Uint8Array) => { let tick = -1; for (const d of readDrawing(b)) if (d.k === "sample") tick = d.tick; return tick; };
    expect([last(drawing), last(drawing.slice(0, -1)), last(new Uint8Array())]).toEqual([600, 595, -1]);
  });

  test("in one file, and out of it again", async () => {
    const { rec } = play(20, 300, true), file = await pack(rec!), back = await unpack(file);
    expect(back.log).toBe(text(rec!));
    expect(back.drawing).toEqual(rec!.drawing.from());
    expect(file.length).toBeLessThan(rec!.log.size + rec!.drawing.size);
  });

  test("it goes on after the match is decided, up to the last screen, and ends with its totals", () => {
    const d = duel(), { s, rec, step, wait } = d;
    step(12);
    s["hurt"](s.commander(1)!, 1e9, 0, s.commander(0)!);
    step(26);
    wait(9000);
    rec.end("over");
    s.players[0]!.stats.built = 99; // too late
    step(10);
    const lines = read(rec), end = lines.at(-1)!;
    expect(kind(lines, "over")).toEqual([{ tick: 13, e: "over", winner: 0 }]);
    expect(end).toMatchObject({ tick: 38, e: "end", how: "over", winner: 0, ms: 9000, stats: [{ built: 0, killed: 1 }, { lost: 1 }] });
    expect(kind(lines, "economy").map((l) => l.tick)).toEqual([10, 20, 30]);
    expect(rec.done).toBe(true);
  });

  test("one that is left says so", () => {
    const { rec, step } = duel();
    step(3); rec.close(); rec.close();
    expect(read(rec).at(-1)).toMatchObject({ e: "end", how: "left" });
    expect(read(rec).at(-1)).not.toHaveProperty("winner");
  });
});

describe("what is lost", () => {
  /** The losses when something of side 0 stands at the place of something of side 1. */
  const losses = (killer: DefId, victim: DefId, far: number) => {
    const d = duel(), at = { x: 1024, z: 1024 }, a = put(d, killer, 0, at.x, at.z), v = put(d, victim, 1, at.x + far, at.z);
    v.hp = 1;
    for (let i = 0; i < 200 && !v.dead; i++) d.step();
    return { a, v, lost: kind(read(d.rec), "lost") };
  };
  test("names the unit that did it: with a laser, a shell, a splash, a missile and a bomb", () => {
    for (const [by, of, far] of [["raider", "tank", 60], ["tank", "raider", 60], ["artillery", "solar", 140], ["jotun", "tank", 90], ["fighter", "bomber", 60], ["flak", "bomber", 90], ["bomber", "tank", 20]] as const) {
      const { a, v, lost } = losses(by, of, far);
      expect([by, lost.map((l) => [l.id, l.type, l.side, l.by, l.built])]).toEqual([by, [[v.id, of, 1, { id: a.id, type: by, side: 0 }, 1]]]);
    }
  });

  test("a shot that lands after its gun is gone is still from that gun", () => {
    const d = duel(), gun = put(d, "artillery", 0, 1024, 1024), v = put(d, "solar", 1, 1170, 1024);
    v.hp = 1;
    for (let i = 0; i < 100 && !d.s.projectiles.length; i++) d.step();
    d.s["hurt"](gun, 1e9, 1);
    for (let i = 0; i < 60 && !v.dead; i++) d.step();
    expect(kind(read(d.rec), "lost").at(-1)).toMatchObject({ id: v.id, by: { id: gun.id, type: "artillery", side: 0 } });
  });

  test("names what blew up, on both sides, and what falls with a commander", () => {
    const d = duel(), { s } = d, boss = s.commander(1)!, plant = put(d, "fusion", 1, 1024, 1024), own = put(d, "tank", 1, 1080, 1024), foe = put(d, "raider", 0, 960, 1024), far = put(d, "solar", 1, 300, 1500);
    d.step();
    s["hurt"](plant, 1e9, 0, foe); d.step();
    const lost = kind(read(d.rec), "lost");
    expect(lost.map((l) => [l.id, l.by?.id, !!l.blast]).sort()).toEqual([[plant.id, foe.id, false], [own.id, plant.id, true], [foe.id, plant.id, true]]);
    s["hurt"](boss, 1e9, 0, s.commander(0)!); d.step();
    expect(kind(read(d.rec), "fell").map((l) => l.id)).toEqual([far.id]);
  });

  test("a factory takes along the unit in it, and a unit called off says how far it was", () => {
    const d = duel(), { s } = d, f = put(d, "land_factory", 0, 1024, 1024);
    s.issue(0, { c: "produce", factory: f.id, def: "tank", count: 1 });
    d.step(30);
    s.issue(0, { c: "produce", factory: f.id, def: "tank", count: -1 });
    s.issue(0, { c: "produce", factory: f.id, def: "raider", count: 1 });
    d.step(20);
    const built = f.making!.progress;
    s["hurt"](f, 1e9, 1); d.step();
    const lines = read(d.rec);
    expect(kind(lines, "making").map((l) => [l.factory, l.type])).toEqual([[f.id, "tank"], [f.id, "raider"]]);
    expect(kind(lines, "calledOff")).toMatchObject([{ factory: f.id, type: "tank", side: 0, metal: 0 }]);
    expect(kind(lines, "calledOff")[0]!.built).toBeGreaterThan(0.1);
    expect(kind(lines, "lost")[0]!.making).toEqual({ type: "raider", built: Math.round(built * 1000) / 1000 });
  });
});

test("an upgrade, and what the other side knows of it", () => {
  const d = duel(), { s } = d, at = s.map.spots.at(-1)!, m = put(d, "mex", 1, at.x, at.z), spy = put(d, "scout", 0, at.x + 60, at.z), home = { x: s.commander(0)!.x, z: s.commander(0)!.z };
  s.players[1]!.metal = s.players[1]!.energy = 1000;
  d.step(8);
  Object.assign(spy, home); // it no longer looks when the upgrade is finished
  s.issue(1, { c: "produce", factory: m.id, def: "mex_2", count: 1 });
  for (let i = 0; i < 900 && m.def.id === "mex"; i++) d.step();
  Object.assign(spy, { x: at.x + 60, z: at.z }); spy.orders = [];
  d.step(8);
  s["hurt"](m, 1e9, 0, spy); d.step(8);
  const lines = read(d.rec), saw = kind(lines, "saw").filter((l) => l.id === m.id);
  expect(kind(lines, "upgraded")).toMatchObject([{ id: m.id, type: "mex_2", was: "mex", side: 1 }]);
  expect(saw.map((l) => [l.by, l.type, l.was])).toEqual([[0, "mex", undefined], [0, "mex_2", "mex"]]);
  expect(kind(lines, "foundGone").filter((l) => l.id === m.id)).toMatchObject([{ by: 0, type: "mex_2" }]);
});

test("orders of people: the answer to each, and who did not take it", () => {
  const d = duel(), { s, rec } = d, b = s.commander(0)!, e = put(d, "engineer", 0, b.x + 60, b.z), t = put(d, "tank", 0, b.x + 90, b.z), foe = put(d, "tank", 1, b.x + 100, b.z);
  d.step(4);
  s.issue(0, { c: "order", units: [e.id, t.id], order: { t: "attack", target: foe.id } });
  s.issue(0, { c: "order", units: [t.id], order: { t: "move", x: 500.123456789, z: 600 }, queue: true });
  s.issue(0, { c: "order", units: [e.id], order: { t: "attack", target: foe.id } });
  t.orders = Array.from({ length: MAX_ORDERS }, () => ({ t: "move" as const, x: 1, z: 1 }));
  s.issue(0, { c: "order", units: [e.id, t.id], order: { t: "move", x: 1, z: 1 }, queue: true });
  const got = kind(read(rec), "command");
  expect(got.pop()!.took).toEqual([e.id]); // the other has no room for more
  expect(got.map((l) => [l.tick, l.side, l.took, l.refused])).toEqual([[4, 0, [t.id], undefined], [4, 0, undefined, undefined], [4, 0, undefined, "those units cannot attack"]]);
  expect(got[1]!.cmd).toEqual({ c: "order", units: [t.id], order: { t: "move", x: 500.123456789, z: 600 }, queue: true });
});

test("what a person looks at: when it changes, and the camera once a second", () => {
  const { rec, wait } = duel(), selected = new Set([1]), cam = { x: 100, z: 200, dist: 300 }, v = { selected, cam, viewer: 0, paused: false, speed: 1 };
  const frames = (n: number, f: (i: number) => void = () => {}) => { for (let i = 0; i < n; i++) { f(i); wait(50); rec.look(v); } };
  frames(40);
  frames(40, () => { cam.x += 5; }); // two seconds
  frames(40);
  selected.add(2); frames(1); selected.delete(1); frames(1); selected.delete(2); selected.add(3); frames(1);
  v.paused = true; frames(3); v.paused = false; v.speed = 2; v.viewer = -2; frames(3);
  const lines = read(rec), at = kind(lines, "camera");
  expect(at.length).toBeGreaterThanOrEqual(3); expect(at.length).toBeLessThanOrEqual(5);
  expect([at[0]!.x, at.at(-1)!.x]).toEqual([100, 300]);
  expect(kind(lines, "selected").map((l) => l.units)).toEqual([[1], [1, 2], [2], [3]]);
  expect(kind(lines, "paused").map((l) => l.on)).toEqual([true, false]);
  expect(kind(lines, "speed").map((l) => l.speed)).toEqual([1, 2]);
  expect(kind(lines, "eyes").map((l) => l.viewer)).toEqual([0, -2]);
});

test("the list of shots may be emptied at any time, and each is written once", () => {
  const { s, rec } = duel(), boom = (x: number) => { s.fx.push({ k: "boom", x, y: 1, z: 1, big: 1 }); };
  for (const [n, empty] of [[2, false], [1, true], [1, true], [3, false], [0, true], [2, true]] as const) {
    s.step();
    for (let i = 0; i < n; i++) boom(100 * s.tick + i);
    rec.note();
    if (empty) s.fx.length = 0;
  }
  expect([...readDrawing(rec.drawing.from())].flatMap((d) => (d.k === "events" ? d.fx.map((f) => (f.k === "boom" ? f.x : 0)) : []))).toEqual([100, 101, 200, 300, 400, 401, 402, 600, 601]);
});

test("what became of each order of a model, in its place", () => {
  const d = duel(), { s, rec } = d, b = s.commander(0)!, f = put(d, "land_factory", 0, 1024, 1024), c = new LlmCommander(s, 0), c2 = `#${b.id}`;
  c.report();
  c.execute({ plan: "", orders: [
    { do: "stop", who: c2 },
    { do: "stop", who: `${c2},#999` },
    { do: "repeat", who: `#${f.id},${c2}`, what: "on" }, // the second makes nothing
    { do: "squad", who: "army", what: "alpha" },
    { do: "produce", who: `#${f.id},#998`, what: "tank" },
    ...Array.from({ length: 21 }, () => ({ do: "stop" as const, who: c2 })),
  ] });
  rec.orders(0, c.turn, c.outcomes, [{ at: 1, order: { do: "dance" }, why: "no such order" }]);
  const [{ turn, orders }] = kind(read(rec), "orders") as [Extract<Line, { e: "orders" }>];
  expect(turn).toBe(1);
  expect(orders.slice(0, 6).map((o) => [o.got, o.why])).toEqual([
    ["taken", undefined], ["unreadable", "no such order"], ["part", "nobody goes by #999"], ["part", "not your factory"],
    ["refused", `nobody matches "army"`], ["part", `taken by #${f.id}, refused by #998: not your factory`],
  ]);
  expect(orders.slice(6).map((o) => o.got)).toEqual([...Array(19).fill("taken"), "too many", "too many"]);
  expect(kind(read(rec), "command").every((l) => l.from?.turn === 1)).toBe(true);
  expect(kind(read(rec), "command").slice(0, 4).map((l) => l.from!.order)).toEqual([0, 1, 2, 2]);
});
