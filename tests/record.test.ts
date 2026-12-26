import { describe, expect, test } from "bun:test";
import { check, ownOrders, play } from "../scripts/check-recording.ts";
import { LlmCommander } from "../src/llm/commander.ts";
import { ORDER_KINDS, parseReply, type Unread } from "../src/llm/schema.ts";
import { readDrawing } from "../src/record/drawing.ts";
import { readLog, type Line } from "../src/record/log.ts";
import { pack, unpack } from "../src/record/pack.ts";
import { Recorder } from "../src/record/recorder.ts";
import { DEFS, type DefId } from "../src/sim/defs.ts";
import { MAX_ORDERS, Sim, type Unit } from "../src/sim/sim.ts";
import { clock } from "../src/ui/clock.ts";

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
    expect(r.samples).toBeGreaterThan(600);
  }, 60_000);

  test("the same on a large map, which is also the one that was played", () => {
    const r = check(7, 3000, undefined, undefined, "large");
    expect([r.faults, r.size, r.seed]).toEqual([[], "large", 7]);
  }, 60_000);

  test("the same with orders that no script gives: several kinds in a factory, called off, on repeat, and long rows of orders of every kind", () => {
    const seen = { queue: 0, orders: new Set<string>(), refused: 0 };
    const also = (sim: Sim) => {
      seen.refused += ownOrders(sim);
      if (sim.tick % 5 === 0) for (const u of sim.units) { seen.queue = Math.max(seen.queue, u.queue.length); for (const o of u.orders) seen.orders.add(o.t); }
    };
    expect(check(20, 3000, undefined, also).faults).toEqual([]);
    expect(seen.queue).toBeGreaterThan(2);
    expect(seen.refused).toBeGreaterThan(5);
    expect([...seen.orders].sort()).toEqual(["attack", "attackMove", "build", "guard", "move", "patrol", "reclaim", "repair"]);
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

  test("the economy is there once for every second, and never in between", () => {
    const { rec } = play(20, 1500, true);
    expect(kind(read(rec!), "economy").map((l) => l.tick)).toEqual(Array.from({ length: 150 }, (_, i) => 10 * (i + 1)));
  }, 60_000);

  test("one that is left says so", () => {
    const { rec, step } = duel();
    step(3); rec.close(); rec.close();
    expect(read(rec).at(-1)).toMatchObject({ e: "end", how: "left" });
    expect(read(rec).at(-1)).not.toHaveProperty("winner");
  });

  test("one that is left after it was decided is over, also when nobody won", () => {
    for (const [dead, winner] of [[[1], 0], [[0, 1], -1]] as const) {
      const { s, rec, step } = duel();
      step(3);
      for (const p of dead) s["hurt"](s.commander(p)!, 1e9, 1 - p);
      step(3); rec.close();
      expect(read(rec).at(-1)).toMatchObject({ e: "end", how: "over", winner });
    }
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

test("a missile ends where its target has flown, and not where that was when it was fired", () => {
  const d = duel(), v = put(d, "bomber", 1, 1100, 1024), aim = () => [v.x, v.y + v.def.height * 0.4, v.z];
  put(d, "flak", 0, 1024, 1024);
  d.s.issue(1, { c: "order", units: [v.id], order: { t: "move", x: 1100, z: 1600 } });
  const { s, rec } = d, seen: { fired: number[]; landed: number[] }[] = [];
  for (let i = 0; i < 100 && seen.length < 2; i++) {
    const before = s.projectiles.length;
    d.step();
    if (s.projectiles.length > before) seen.push({ fired: aim(), landed: [] });
    if (s.projectiles.length < before) seen.at(-1)!.landed = aim();
  }
  const [shot] = [...readDrawing(rec.drawing.from())].flatMap((e) => (e.k === "events" ? e.shots : [])), { fired, landed } = seen[0]!;
  const off = (a: number[]) => Math.hypot(...a.map((n, i) => n - shot!.to[i]!));
  expect(shot).toMatchObject({ kind: "missile", target: v.id, landed: true });
  expect(off(landed)).toBeLessThan(5);
  expect(off(fired)).toBeGreaterThan(10);
});

test("what became of each order of a model, in its place", () => {
  const d = duel(), { s, rec } = d, b = s.commander(0)!, f = put(d, "land_factory", 0, 1024, 1024), c = new LlmCommander(s, 0), c2 = `#${b.id}`;
  const unread: Unread[] = [{ at: 1, order: { do: "dance" }, why: "no such order" }];
  c.report();
  c.execute({ plan: "", orders: [
    { do: "stop", who: c2 },
    { do: "stop", who: `${c2},#999` },
    { do: "repeat", who: `#${f.id},${c2}`, what: "on" }, // the second makes nothing
    { do: "squad", who: "army", what: "alpha" },
    { do: "produce", who: `#${f.id},#998`, what: "tank" },
    ...Array.from({ length: 21 }, () => ({ do: "stop" as const, who: c2 })),
  ] }, unread);
  rec.orders(0, c.turn, c.outcomes, unread);
  const [{ turn, orders }] = kind(read(rec), "orders") as [Extract<Line, { e: "orders" }>];
  expect(turn).toBe(1);
  expect(orders.slice(0, 6).map((o) => [o.got, o.why])).toEqual([
    ["taken", undefined], ["unreadable", "no such order"], ["part", "not taken by #999: no such unit on this side"], ["part", `not taken by ${c2}: not your factory`],
    ["refused", `nobody matches "army"`], ["part", "not taken by #998: not your factory"],
  ]);
  expect(orders.slice(6).map((o) => o.got)).toEqual([...Array(19).fill("taken"), "too many", "too many"]);
  expect(kind(read(rec), "command").every((l) => l.from?.turn === 1)).toBe(true);
  expect(kind(read(rec), "command").slice(0, 4).map((l) => l.from!.order)).toEqual([0, 2, 3, 3]);
});

/** A match with one of each, and a way to give a model's answer to it. Gives the verdict on each order, as it is in the log. */
function answers() {
  const d = duel(), { s, rec } = d, b = s.commander(0)!, at = (def: DefId, x: number, owner = 0) => put(d, def, owner, b.x + x, b.z + 60), c = new LlmCommander(s, 0), n = (u: Unit) => `#${u.id}`;
  const say = (orders: unknown) => {
    const unread: Unread[] = [], r = parseReply(JSON.stringify({ plan: "", orders }), unread);
    c.report(); c.execute(r, unread); rec.orders(0, c.turn, c.outcomes, unread);
    const lines = read(rec), last = kind(lines, "orders").at(-1)!;
    return { fates: last.orders, got: last.orders.map((o) => ("why" in o ? [o.got, o.why] : [o.got])), commands: kind(lines, "command").filter((l) => l.from!.turn === c.turn) };
  };
  return { ...d, c, b, n, say, one: (o: object) => say([o]).got[0], e: at("engineer", 20), e2: at("engineer", 40), t: at("tank", 60), t2: at("tank", 80), scout: at("scout", 100), foe: at("tank", 120, 1) };
}
/** The remark on items of the text that the game found nobody for, and the one on whom it picked itself. */
const nobody = (...items: string[]) => `matched nobody: ${items.map((i) => `"${i}"`).join(", ")}`, picked = (...us: Unit[]) => `the game picked ${us.map((u) => `#${u.id}`).join(", ")}`;
const full = (u: Unit) => { u.orders = Array.from({ length: MAX_ORDERS }, () => ({ t: "move" as const, x: 1, z: 1 })); };

test("a command says which order in the answer it came from, whatever else is in there", () => {
  const { n, say, b, t, t2 } = answers(), who = n(b);
  for (const orders of [
    [{ do: "dance" }, { do: "stop", who }, { do: "move", who, where: "home" }],
    [{ do: "stop", who }, null, "stop", { do: "squad", who: "reserve", what: "alpha" }, { do: "stop" }, 7, { do: "attack", who: `${n(t)},${n(t2)}`, where: "M7" }, { do: "dance" }, { do: "move", who: "alpha", where: "home" }, { do: "dance" }],
    Array.from({ length: 60 }, (_, i) => (i % 3 ? { do: i % 2 ? "stop" : "move", who, where: "M7" } : { do: "dance", count: i })),
  ]) {
    const { fates, commands } = say(orders);
    expect(fates.map((f) => f.order)).toEqual(orders);
    expect(commands.length).toBeGreaterThan(1);
    for (const { cmd, from } of commands) expect((fates[from!.order]!.order as { do: string }).do).toBe(cmd.c === "stop" ? "stop" : cmd.c === "order" && cmd.order.t === "attackMove" ? "attack" : "move");
    expect(new Set(commands.map((l) => l.from!.order)).size).toBe(fates.filter((f) => f.got === "taken" && (f.order as { do: string }).do !== "squad").length);
  }
});

describe("taken, in part, or refused", () => {
  test("whom the commander itself leaves out", () => {
    const { n, one, e, t, t2, scout, b, foe, s } = answers(), both = `${n(e)},${n(t)}`;
    s.wrecks.set(9999, { id: 9999, def: t.def, x: b.x, z: b.z, heading: 0, metal: 50, full: 50 } as never);
    expect(one({ do: "build", who: both, what: "solar", where: "home" })).toEqual(["part", `not taken by ${n(t)}: not a builder`]);
    expect(one({ do: "assist", who: both, what: n(b) })).toEqual(["part", `not taken by ${n(t)}: not a builder`]);
    expect(one({ do: "reclaim", who: both, where: "home" })).toEqual(["part", `not taken by ${n(t)}: not a builder`]);
    expect(one({ do: "squad", who: both, what: "alpha" })).toEqual(["part", `not taken by ${n(e)}: not a fighting unit`]);
    expect(one({ do: "squad", who: `${n(t)},${n(scout)}`, what: "alpha", type: "tank" })).toEqual(["part", `not taken by ${n(scout)}: not a tank`]);
    expect(one({ do: "squad", who: `${n(t)},${n(t2)}`, what: "alpha", count: 1 })).toEqual(["part", `not taken by ${n(t2)}: only 1 taken`]);
    expect(one({ do: "overcharge", who: `${n(b)},${n(t)}`, what: n(foe) })).toEqual(["taken", picked(b)]);
    expect(one({ do: "focus", who: both, what: n(foe) })).toEqual(["part", `not taken by ${n(e)}: cannot do that`]);
    for (const o of [{ do: "build", who: n(e), what: "solar", where: "home" }, { do: "assist", who: "builders", what: n(b) }, { do: "squad", who: "alpha", what: "beta" }, { do: "overcharge", who: "commander", what: n(foe) }, { do: "focus", who: "army", what: n(foe) }]) expect([o, one(o)]).toEqual([o, ["taken"]]);
    expect(one({ do: "squad", what: "alpha", type: "tank", count: 1 })).toEqual(["taken", picked(t2)]); // the other is in a squad
    expect(one({ do: "overcharge", what: n(foe) })).toEqual(["taken", picked(b)]);
  });

  test("builders who cannot start a fusion plant: only those named by id did not take it", () => {
    const d = answers(), { n, one, b, e, e2, t } = d, two = put(d, "engineer_2", 0, b.x + 60, b.z + 90), fusion = { do: "build", what: "fusion", where: "home" }, takes = `only an engineer_2 can start a fusion: you have ${n(two)}. Any builder can assist one that has begun`;
    expect(one({ ...fusion, who: `${n(b)},${n(two)},${n(e)}` })).toEqual(["part", `not taken by ${n(b)}, ${n(e)}: cannot start a fusion`]);
    expect(one({ ...fusion, who: `${n(two)},${n(t)},${n(e)}` })).toEqual(["part", `not taken by ${n(t)}: not a builder; not taken by ${n(e)}: cannot start a fusion`]);
    expect(one({ ...fusion, who: "builders" })).toEqual(["taken"]);
    expect(one({ ...fusion, who: `builders, ${n(e2)}` })).toEqual(["part", `not taken by ${n(e2)}: cannot start a fusion`]);
    expect(one({ ...fusion, who: n(e) })).toEqual(["refused", takes]);
    expect(one(fusion)).toEqual(["refused", takes]);
  });

  test("a word for a group that has nobody in it named nobody", () => {
    const d = answers(), { n, one, b, e, e2, t, foe } = d, move = { do: "move", where: "M7" };
    const rows = (busy: boolean): [object, string[]][] => [
      [{ ...move, who: `engineer_2, ${n(t)}` }, ["taken", nobody("engineer_2")]], [{ ...move, who: `${n(t)}, Sindre , gamma,` }, ["taken", nobody("Sindre", "gamma")]], [{ ...move, who: "engineer_2" }, ["refused", 'nobody matches "engineer_2"']],
      [{ ...move, who: `idle, ${n(t)}` }, ["taken", ...(busy ? [nobody("idle")] : [])]], ...(busy ? [[{ ...move, who: "idle" }, ["refused", 'nobody matches "idle"']] as [object, string[]]] : []),
      [{ do: "overcharge", who: "idle", what: n(foe) }, ["taken", `${busy ? `${nobody("idle")}; ` : ""}${picked(b)}`]], [{ do: "overcharge", who: "commander, idle", what: n(foe) }, ["taken", ...(busy ? [nobody("idle")] : [picked(b)])]],
      [{ do: "build", what: "fusion", who: "gamma", where: "home" }, ["refused", 'nobody matches "gamma", and only an engineer_2 can start a fusion: a land_factory_2 makes one. Any builder can assist one that has begun']],
    ];
    const all = [false, true].flatMap((busy) => rows(busy).map(([o, want]) => ({ busy, o, want })));
    expect(all.map(({ busy, o }) => { for (const u of [b, e, e2]) u.orders = busy ? [{ t: "move", x: 1, z: 1 }] : []; return { busy, o, want: one(o) }; })).toEqual(all);
  });

  test("a squad of a type that is not there, or of more than there are", () => {
    const { one } = answers();
    expect(one({ do: "squad", who: "reserve", what: "alpha", type: "tanke" })).toEqual(["taken", 'no unit called "tanke", so all types were taken']);
    expect(one({ do: "squad", who: "alpha", what: "beta", type: "tank", count: 5 })).toEqual(["part", "only 2 of 5"]);
    expect(one({ do: "squad", who: "beta", what: "alpha", type: "bomber" })).toEqual(["refused", 'nobody matches "beta"']);
  });

  test("an order that nobody took, and a unit that took only some of the commands", () => {
    const { n, one, e, e2, t, t2, foe, say } = answers(), move = { do: "move", where: "M7", queue: true }, room = "has no room for more orders";
    expect(one({ do: "assist", who: n(e), what: n(e) })).toEqual(["refused", `not taken by ${n(e)}: cannot do that to itself`]);
    expect(one({ do: "assist", who: `${n(e)},${n(e2)}`, what: n(e) })).toEqual(["part", `not taken by ${n(e)}: cannot do that to itself`]);
    full(t); full(e);
    expect(one({ ...move, who: n(t) })).toEqual(["refused", `not taken by ${n(t)}: ${room}`]);
    expect(one({ ...move, who: `${n(t)},${n(t2)}` })).toEqual(["part", `not taken by ${n(t)}: ${room}`]);
    const build = { do: "build", who: n(e), what: "solar", where: "home", count: 3 };
    expect(one({ ...build, queue: true })).toEqual(["refused", `not taken by ${n(e)}: ${room}`]);
    e.orders.pop();
    expect(one({ ...build, queue: true })).toEqual(["part", `only 1 of 3; taken only in part by ${n(e)}: ${room}`]);
    // the tank has an order from this answer already, so the two get a command each: one is refused, the other is not
    const { got, commands } = say([{ do: "move", who: n(t), where: "M7" }, { do: "focus", who: `${n(t)},${n(e2)}`, what: n(foe) }]);
    expect(commands.length).toBe(3);
    expect(got).toEqual([["taken"], ["part", `not taken by ${n(e2)}: those units cannot attack`]]);
  });

  test("builders who have the metal spot on order already, and fewer buildings than were asked for", () => {
    const { n, one, e, e2, s, b } = answers(), spot = s.map.spots.filter((m) => s.spotOwner(m.id) === undefined).sort((p, q) => Math.hypot(p.x - b.x, p.z - b.z) - Math.hypot(q.x - b.x, q.z - b.z))[0]!, mex = { do: "build", what: "mex", where: spot.id, queue: true };
    expect(one({ ...mex, who: n(e) })).toEqual(["taken"]);
    expect(one({ ...mex, who: `${n(e)},${n(e2)}` })).toEqual(["part", `not taken by ${n(e)}: has ${spot.id} on order already`]);
    expect(one({ ...mex, who: n(e) })).toEqual(["refused", `${spot.id} is already on order`]);
    expect(one({ do: "build", who: n(e), what: "solar", where: "home", count: 8 })).toEqual(["part", "only 6 of 8"]);
    expect(one({ do: "build", who: n(e), what: "solar", where: "home", count: 6 })).toEqual(["taken"]);
    const find = s.findPlacement.bind(s); let left = 2;
    s.findPlacement = (...a) => (left-- > 0 ? find(...a) : null);
    expect(one({ do: "build", who: n(e), what: "solar", where: "home", count: 3 })).toEqual(["part", "room for only 2 of 3 beside what is on order"]);
  });

  test("factories", () => {
    const d = answers(), { n, one, b, t } = d, f = put(d, "land_factory", 0, 1000, 1024), f2 = put(d, "land_factory", 0, 1100, 1024), two = `${n(f)},${n(f2)}`, make = { do: "produce", what: "tank" };
    expect(one({ do: "repeat", who: `${n(f)},${n(b)},${n(f2)}`, what: "on" })).toEqual(["part", `not taken by ${n(b)}: not your factory; not taken by ${n(f2)}: did not get the order`]);
    expect(one({ do: "rally", who: `${n(f)},${n(t)}`, where: "home" })).toEqual(["part", `not taken by ${n(t)}: not your factory`]);
    expect(one({ do: "rally", who: "all", where: "home" })).toEqual(["taken"]);
    expect(one({ do: "stop", who: `${n(t)},${n(f)}` })).toEqual(["part", `not taken by ${n(f)}: cannot do that`]);
    for (const [who, why] of [[undefined, picked(f)], [n(f)], [two], [`land_factory ${n(f)}`, nobody("land_factory")], ["land factory", `${nobody("land", "factory")}; ${picked(f)}`], ["all", `${nobody("all")}; ${picked(f)}`]]) expect([who, one({ ...make, who })]).toEqual([who, ["taken", ...(why ? [why] : [])]]);
    expect(one({ ...make, who: n(f), count: 60 })).toEqual(["part", `${n(f)} only 50 of 60`]);
    f.queue = [{ def: "tank", n: 95 }];
    expect(one({ ...make, who: two, count: 10 })).toEqual(["part", `${n(f)} only 4 of 10`]);
    expect(one({ ...make, who: n(f) })).toEqual(["refused", `not taken by ${n(f)}: has no room for more tank`]);
    f.queue = []; f2.queue = [{ def: "tank", n: 2 }];
    expect(one({ do: "cancel", what: "tank", who: n(f) })).toEqual(["refused", `not taken by ${n(f)}: has no tank on order`]);
    expect(one({ do: "cancel", what: "tank", who: two })).toEqual(["part", `not taken by ${n(f)}: has no tank on order`]);
    expect(one({ do: "cancel", what: "tank", who: n(f2), count: 5 })).toEqual(["part", `${n(f2)} only 1 of 5`]);
    const up = { do: "produce", what: "land_factory_2" };
    expect(one({ ...up, who: "all" })).toEqual(["taken", `${nobody("all")}; ${picked(f2)}`]);
    expect(one({ ...up, who: "all", count: 60 })).toEqual(["part", `only 1 of 60; ${nobody("all")}; ${picked(f)}`]);
    expect(one({ ...up, do: "cancel", who: "factories", count: 2 })).toEqual(["taken", `${nobody("factories")}; ${picked(f2, f)}`]);
    expect(one({ do: "produce", what: "land_factory_2", who: n(f), count: 3 })).toEqual(["taken"]);
    expect(one({ do: "cancel", what: "land_factory_2", who: two })).toEqual(["part", `not taken by ${n(f2)}: land_factory_2 is not on order there`]);
    expect(one({ do: "produce", what: "land_factory_2", who: n(f) })).toEqual(["taken"]);
    expect(one({ do: "produce", what: "land_factory_2", who: two })).toEqual(["part", `not taken by ${n(f)}: land_factory_2 is already on order there`]);
  });

  test("all extractors, when one has the upgrade on order", () => {
    const d = answers(), { n, one } = d, [a, m] = d.s.map.spots.slice(0, 2).map((p) => put(d, "mex", 0, p.x, p.z)) as [Unit, Unit], up = { do: "produce", what: "mex_2" };
    expect(one({ ...up, who: n(a) })).toEqual(["taken"]);
    expect(one({ ...up, who: "all" })).toEqual(["part", `not taken by ${n(a)}: has mex_2 on order already`]);
    expect(one({ ...up, do: "cancel", who: n(m) })).toEqual(["taken"]);
    expect(one({ ...up, who: "extractors" })).toEqual(["part", `not taken by ${n(a)}: has mex_2 on order already`]);
    expect(one({ ...up, do: "cancel", who: n(m) })).toEqual(["taken"]);
    expect(one({ ...up, who: `${n(m)} mex with mex_2 on order, M99` })).toEqual(["part", "not taken by M99: no extractor of yours has that name"]);
    expect(one({ ...up, do: "cancel", who: n(m) })).toEqual(["taken"]);
    expect(one({ ...up, do: "cancel", who: "all" })).toEqual(["taken"]);
  });
});

describe("whom the text in `who` names, and what the verdict makes of it", () => {
  /**
   * x: who can do it, "its": the word for its kind. Of side 0 there is also a squad alpha, a half-built land factory, an extractor
   * at m1 and an air factory. Third in each row: the items the game finds nobody for, when it carries out the order all the same.
   */
  const WHO: [string, (x: string, its: string, d: ReturnType<typeof field>) => string, ((its: string[], kind: string) => string[])?][] = [
    ["its id", (x) => x], ["its kind and id", (x, its) => `${its} ${x}`, (its) => its], ["its kind", (_, its) => its, (its) => its], ["the and its kind", (_, its) => `the ${its}`, (its) => ["the", ...its]], ["all of its kind", (_x, _i, d) => d.many, () => ["factories"]],
    ["a word", () => "gamma", () => ["gamma"]], ["a word and its id", (x) => `gamma, ${x}`, () => ["gamma"]],
    ["a foreign id", (x, _, d) => `${x}, ${d.n(d.foe)}`], ["a dead id", (x, _, d) => `${x}, #${d.dead}`], ["a half-built one", (x, _, d) => `${x}, ${d.n(d.half)}`],
    ["a squad", () => "alpha", (_, k) => (k === "overcharge" ? [] : ["alpha"])], ["its id and a squad", (x) => `${x}, alpha`, (_, k) => (k === "overcharge" ? [] : ["alpha"])],
    ["all", () => "all", (_, k) => (k === "overcharge" ? [] : ["all"])], ["both, its kind and id", (x, its) => `both ${its} ${x}`, (its) => ["both", ...its]], ["both", () => "both", () => ["both"]],
    ["its id at a sector", (x) => `${x} at M1`, () => ["at", "M1"]], ["its id at a spot", (x) => `${x} at m1`, () => ["at", "m1"]], ["a group and its id", (x) => `commander, ${x}`, () => ["commander"]], ["its id and a spot", (x) => `${x}, m1`, () => ["m1"]],
  ];
  /** t: taken, w: taken with a remark, p: part, r: refused */
  const SAYS: Record<string, string> = {
    //          i k,i k the all w w,i for dead half s i,s all both both at at g,i spot
    build:      "t w t r t r w p p p r p r w r w w t w",
    assist:     "t w t r t r w p p p r p r w r w w p w",
    reclaim:    "t w t r t r w p p p r p r w r w w t w",
    move:       "t w r r t r w p p p t t t w r w w t w",
    attack:     "t w r r t r w p p p t t t w r w w t w",
    patrol:     "t w r r t r w p p p t t t w r w w t w",
    focus:      "t w r r t r w p p p t t t w r w w t w",
    stop:       "t w r r t r w p p p t t t w r w w t w",
    squad:      "t w r r t r w p p p t t t w r w w p w",
    overcharge: "t w t w t w w w w w w w w w w w w t w",
    produce:    "t w w w w w w p p p w w w w w w w w w",
    cancel:     "t w w w w w w p p p w w w w w w w w w",
    repeat:     "t w r r r r w p p p r p r w r w w r w",
    rally:      "t w r r t r w p p p r p t w r w w r w",
  };
  const field = (kind: string) => {
    const d = answers(), { s, n, b, e, t, t2, foe } = d, m1 = s.map.spots.find((m) => m.id === "m1")!, f = put(d, "land_factory", 0, 1000, 1024), half = s.spawn("land_factory", 0, 1200, 1024, 0.4), gone = put(d, "tank", 0, 1100, 900);
    put(d, "air_factory", 0, 1100, 1024); put(d, "mex", 0, m1.x, m1.z);
    s["hurt"](gone, 1e9, 1); s.step();
    d.c.squads.set("alpha", new Set([t2.id]));
    f.queue = [{ def: "tank", n: 5 }];
    s.wrecks.set(9999, { id: 9999, def: t.def, x: b.x, z: b.z, heading: 0, metal: 50, full: 50 } as never);
    const [x, its, many, o] = ({
      build: [e, "engineer", "engineers", { what: "solar", where: "home" }], assist: [e, "engineer", "builders", { what: n(b) }], reclaim: [e, "engineer", "engineers", { where: "home" }],
      move: [t, "tank", "army", { where: "home" }], attack: [t, "tank", "army", { where: "home" }], patrol: [t, "tank", "army", { where: "home" }], focus: [t, "tank", "army", { what: n(foe) }], stop: [t, "tank", "army", {}], squad: [t, "tank", "reserve", { what: "delta" }],
      overcharge: [b, "commander", "commander", { what: n(foe) }], produce: [f, "land factory", "factories", { what: "tank" }], cancel: [f, "land factory", "factories", { what: "tank" }], repeat: [f, "land factory", "factories", {}], rally: [f, "land factory", "factories", { where: "home" }],
    } as Record<string, [Unit, string, string, object]>)[kind]!;
    return { ...d, f, half, dead: gone.id, x, its, many, o: { do: kind, ...o } };
  };
  test("every kind of order is in the table", () => expect(Object.keys(SAYS).sort()).toEqual([...ORDER_KINDS].sort()));
  for (const [kind, says] of Object.entries(SAYS)) test(kind, () => {
    const got = WHO.map(([name, who]) => {
      const d = field(kind), text = who(d.n(d.x), d.its, d), [v, why] = d.one({ ...d.o, who: text });
      return [name, v === "taken" ? (why ? "w" : "t") : v![0], v === "taken" && !why ? "" : `${text}: ${why}`, text, why, d.n(d.x)] as const;
    });
    if (process.env.TABLE) console.log(got.map(([a, v, w]) => `${kind} | ${a} | ${v} | ${w}`).join("\n"));
    const want = says.split(" ");
    expect(got.filter(([, v], i) => v !== want[i]).map(([a, v, w]) => `${a}: ${v}, not ${want[got.findIndex((g) => g[0] === a)]}. ${w}`)).toEqual([]);
    for (const [i, [name, v, , text, why, x]] of got.entries()) if (v === "w") {
      const left = WHO[i]![2]?.(field(kind).its.split(" "), kind) ?? [], own = kind === "overcharge" ? !/alpha/.test(text) && text.includes(x) && !/#.*#/.test(text) : !["produce", "cancel"].includes(kind) || text.includes(x);
      expect([name, why]).toEqual([name, [...(left.length ? [nobody(...left)] : []), ...(own ? [] : [`the game picked ${x}`])].join("; ")]);
    }
  });

  test("words that a model puts around an id, a kind or a squad", () => {
    const { n, one, b, e, e2, t, t2, c, f, foe } = field("move"), what = "solar", where = "home", make = { do: "produce", what: "tank" };
    for (const [o, why] of [
      [{ do: "build", who: `both engineers: ${n(e)}, ${n(e2)}`, what, where }, nobody("both", "engineers:")], [{ do: "stop", who: `${n(e)} and ${n(t)} and ${n(t2)}` }, nobody("and")],
      [{ do: "move", who: `COMMANDER ${n(b)}`, where }, nobody("COMMANDER")], [{ do: "move", who: "the alpha squad", where }, nobody("the", "squad")], [{ do: "move", who: "commander and alpha", where }, nobody("commander", "and")],
      [{ do: "build", who: `army and ${n(e)}`, what, where }, nobody("army", "and")], [{ do: "move", who: `${n(t)};${n(t2)}, ${n(e)}`, where }, nobody(`${n(t)};${n(t2)}`)],
      [{ ...make, who: "idle land factory" }, `${nobody("idle", "land", "factory")}; ${picked(f)}`], [{ ...make, who: `all of ${n(f)};` }, nobody("all", "of")], [{ do: "overcharge", who: `the ${n(b)}`, what: n(foe) }, nobody("the")],
    ] as const) expect([o, one(o)]).toEqual([o, ["taken", why]]);
    c.squads.set("hit-and-run", new Set([t.id]));
    expect(one({ do: "move", who: "hit-and-run", where })).toEqual(["taken"]);
  });

  test("a squad that is empty or gone, a squad with the name of a group, a range, punctuation and capital letters", () => {
    const { n, one, say, t, t2, e, scout, foe, dead, c } = field("move"), move = { do: "move", where: "home" };
    c.squads.set("empty", new Set()); c.squads.set("gone", new Set([dead])); c.squads.set("engineers", new Set([scout.id]));
    for (const [who, ...left] of [
      [`${n(t)}, Empty, GONE`, "Empty", "GONE"], [`Alpha, ${n(t)}`], ["ALPHA"], ["Army"], ["reserve"], [`army, ${n(t)}`], ["army, alpha"], ["all of alpha", "all", "of"], [`engineers, ${n(t)}`],
      [`${n(t)}, 9-12`, "9-12"], [`${n(t)} ${n(t2)}-${n(e)}`, `${n(t2)}-${n(e)}`], [`${n(t)} & (${n(t2)}) / M7`, "&", `(${n(t2)})`, "/", "M7"], [`gamma, ${n(t)}, gamma`, "gamma"],
    ] as [string, ...string[]][]) expect([who, one({ ...move, who })]).toEqual([who, ["taken", ...(left.length ? [nobody(...left)] : [])]]);
    expect(one({ ...move, who: "Empty" })).toEqual(["refused", 'nobody matches "Empty"']);
    for (const who of ["engineers", `engineers, ${n(e)}`]) expect([who, one({ do: "build", what: "solar", where: "home", who })]).toEqual([who, ["taken"]]); // the group, and not the squad
    expect(one({ ...move, who: `Alpha, ${n(foe)}, nobody` })).toEqual(["part", `not taken by ${n(foe)}: no such unit on this side; ${nobody("nobody")}`]);
    expect(say([{ do: "squad", who: "Alpha", what: "beta" }, { ...move, who: `Alpha, ${n(t)}` }, { ...move, who: "Alpha, Beta" }, { ...move, who: "Alpha" }]).got).toEqual([["taken"], ["taken", nobody("Alpha")], ["taken", nobody("Alpha")], ["refused", 'nobody matches "Alpha"']]);
  });

  test("whom the game picks when the text says nothing, or something else", () => {
    const { n, one, b, t, t2, scout, f, foe } = field("move"), over = { do: "overcharge", what: n(foe) };
    expect(one({ do: "rally", where: "home" })[1]).toMatch(new RegExp(`^${picked(f)}, #\\d+$`)); // the air factory is the other
    expect(one({ do: "rally", who: "Factories", where: "home" })).toEqual(["taken"]);
    expect(one({ do: "squad", what: "delta" })[1]).toBe(picked(t, scout)); // the reserve: the other tank is in a squad
    expect(one({ do: "squad", what: "delta", who: n(t2) })).toEqual(["taken"]);
    expect(one({ ...over, who: n(b) })).toEqual(["taken"]);
    for (const who of [`${n(b)}, #997`, n(t), "army", ""]) expect([who, one({ ...over, who })]).toEqual([who, ["taken", picked(b)]]);
    f.queue = [{ def: "tank", n: 99 }];
    expect(one({ do: "produce", what: "tank", who: "Land Factory" })).toEqual(["refused", `not taken by ${n(f)}: has no room for more tank; ${nobody("Land", "Factory")}; ${picked(f)}`]);
    expect(one({ do: "produce", what: "tank", who: "factories 997-998" })).toEqual(["refused", "refused by #997, #998: not your factory"]); // here the game reads two ids
  });

  test("why somebody who was named did not do it", () => {
    const { n, one, t, foe, half, dead } = field("move"), move = { do: "move", where: "home" }, none = "no such unit on this side";
    expect(one({ ...move, who: `${n(t)}, ${n(foe)}, #${dead}, #997, ${n(half)}` })).toEqual(["part", `not taken by ${n(foe)}, #${dead}, #997: ${none}; not taken by ${n(half)}: still being built`]);
    for (const spot of ["m1", "m2", "m99"]) expect(one({ ...move, who: `${n(t)}, ${spot}` })).toEqual(["taken", nobody(spot)]); // only an upgrade reads spots
  });

  test("factories: two of a kind, and a kind that cannot make it", () => {
    const d = answers(), { n, one } = d, f = put(d, "land_factory", 0, 1000, 1024), make = { do: "produce", what: "tank" };
    put(d, "air_factory", 0, 1100, 1024); put(d, "land_factory_2", 0, 1200, 1024);
    for (const who of ["air_factory", "land_factory_2"]) expect([who, one({ ...make, who })]).toEqual([who, ["taken", `${nobody(who)}; ${picked(f)}`]]);
    const kind = `${nobody("a", "land", "factory")}; ${picked(f)}`;
    expect(one({ ...make, who: "both land factories" })).toEqual(["taken", `${nobody("both", "land", "factories")}; ${picked(f)}`]);
    expect(one({ do: "produce", what: "land_factory_2", who: "a land factory" })).toEqual(["taken", kind]);
    expect(one({ do: "cancel", what: "land_factory_2", who: "all" })).toEqual(["taken", `${nobody("all")}; ${picked(f)}`]);
    f.queue = [{ def: "tank", n: 1 }];
    expect(one({ do: "cancel", what: "tank", who: "a land factory" })).toEqual(["taken", kind]);
    expect(one({ do: "cancel", what: "tank", who: "a land factory" })).toEqual(["refused", `not taken by ${n(f)}: has no tank on order; ${kind}`]);
    expect(one({ ...make, who: "extractors" })).toEqual(["taken", `${nobody("extractors")}; ${picked(f)}`]);
    expect(f.queue.some((q) => q.def === "land_factory_2")).toBe(false);
  });

  test("a squad order picks from a squad, so only an id can be left out", () => {
    const { n, one, t, t2, scout, c } = answers(), squad = { do: "squad", what: "delta" };
    const again = () => { c.squads.clear(); c.squads.set("alpha", new Set([t.id, t2.id])); c.squads.set("beta", new Set([scout.id])); };
    again(); expect(one({ ...squad, who: "alpha", count: 1 })).toEqual(["taken"]);
    again(); expect(one({ ...squad, who: "alpha, beta", type: "tank" })).toEqual(["taken"]);
    again(); expect(one({ ...squad, who: `alpha, ${n(scout)}`, type: "tank" })).toEqual(["part", `not taken by ${n(scout)}: not a tank`]);
    again(); expect(one({ ...squad, who: `alpha, ${n(t2)}`, count: 1 })).toEqual(["part", `not taken by ${n(t2)}: only 1 taken`]);
  });

  test("a squad of all types, and of more than the game takes at a time", () => {
    const d = answers(), { n, one, t, t2, scout } = d, squad = { do: "squad", what: "alpha" };
    for (const type of ["all", "any", "All"]) expect([type, one({ ...squad, who: "army", type })]).toEqual([type, ["taken"]]);
    expect(one({ ...squad, who: "army", type: "tanke" })).toEqual(["taken", 'no unit called "tanke", so all types were taken']);
    const more = Array.from({ length: 57 }, (_, i) => put(d, "scout", 0, 900 + (i % 10) * 12, 900 + Math.floor(i / 10) * 12)), ids = [t, t2, scout, ...more].map(n);
    expect(one({ ...squad, who: ids.join(), count: 60 })).toEqual(["part", `only 50 of 60; not taken by ${ids.slice(50).join(", ")}: only 50 taken`]);
  });

  test("nobody has both done it and not done it, whatever the model is told", () => {
    const d = answers(), { n, one, c, foe, e, b } = d, f = put(d, "land_factory", 0, 1000, 1024), two = `${n(f)},${n(foe)}`;
    f.queue = [{ def: "tank", n: 99 }];
    expect(one({ do: "produce", what: "tank", who: two })).toEqual(["refused", `not taken by ${n(f)}: has no room for more tank; not taken by ${n(foe)}: not your factory`]);
    expect(c.failed).toEqual([`produce tank by ${two}: taken by ${n(f)}, refused by ${n(foe)}: not your factory`]); // what it reads, right or wrong
    f.queue = [];
    expect(one({ do: "cancel", what: "tank", who: two })).toEqual(["refused", `not taken by ${n(f)}: has no tank on order; not taken by ${n(foe)}: not your factory`]);
    expect(c.failed).toEqual([`cancel tank by ${two}: taken by ${n(f)}, refused by ${n(foe)}: not your factory`]);
    e.orders = Array.from({ length: MAX_ORDERS - 1 }, () => ({ t: "move" as const, x: 1, z: 1 }));
    expect(one({ do: "build", who: `${n(e)},${n(b)}`, what: "solar", where: "home", count: 2, queue: true })).toEqual(["part", `taken only in part by ${n(e)}: has no room for more orders`]);
  });

  test("calling off the unit that is being made right now", () => {
    const d = answers(), { n, one, s } = d, f = put(d, "land_factory", 0, 1000, 1024), cancel = { do: "cancel", what: "tank", who: n(f) };
    expect(one({ do: "produce", what: "tank", who: n(f) })).toEqual(["taken"]);
    for (let i = 0; i < 20; i++) s.step();
    expect([f.making?.def, f.queue.length]).toEqual(["tank", 0]);
    expect(one(cancel)).toEqual(["taken"]);
    expect(f.making).toBeNull();
    expect(one(cancel)).toEqual(["refused", `not taken by ${n(f)}: has no tank on order`]);
  });
});

test("orders that are not a list are in the log as they were", () => {
  const { say } = answers();
  for (const orders of [{ do: "stop" }, "stop all", 7]) expect(say(orders).fates).toEqual([{ order: orders, got: "unreadable", why: "orders is not a list" }]);
  for (const none of [undefined, null, []]) expect(say(none).fates).toEqual([]);
});

test("a pause is what the person did, whether or not a model is thinking", () => {
  const { rec, wait } = duel(), saw: unknown[] = [], by = { paused: false, help: false, waiting: false };
  const frame = (now: Partial<typeof by>) => { wait(100); const { run, paused } = clock(Object.assign(by, now)); saw.push(run); rec.look({ selected: new Set(), cam: { x: 0, z: 0, dist: 1 }, viewer: 0, paused, speed: 1 }); };
  frame({}); frame({ waiting: true });
  frame({ paused: true }); frame({ paused: false }); // before the answer
  frame({ paused: true }); frame({ waiting: false }); frame({ waiting: true }); frame({ paused: false });
  frame({ help: true }); frame({ paused: true }); frame({ help: false }); frame({ paused: false, waiting: false });
  expect(kind(read(rec), "paused").map((l) => [l.ms, l.on])).toEqual([[300, true], [400, false], [500, true], [800, false], [900, true], [1200, false]]);
  expect(saw.map((run, i) => (run ? i + 1 : 0)).filter(Boolean)).toEqual([1, 12]);
});

test("the first line has all there is to know of every type, as it is", () => {
  const { types } = kind(read(duel().rec), "match")[0]!;
  expect(types).toEqual(DEFS); // also: nothing in it that JSON cannot carry
  // what a new field has to do too: nobody lists the fields
  const def = DEFS.tank as unknown as Record<string, unknown>;
  try { def.novel = { deep: [1] }; expect(kind(read(duel().rec), "match")[0]!.types.tank).toMatchObject({ novel: { deep: [1] } }); } finally { delete def.novel; }
});

test("the script that checks recordings refuses maps it cannot read, or it would say that all is well after none", async () => {
  const run = async (...maps: string[]) => { const p = Bun.spawn([process.execPath, `${import.meta.dir}/../scripts/check-recording.ts`, "--maps", ...maps], { stdout: "pipe", stderr: "pipe" }), [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); return [await p.exited, out, err.includes("maps: a range such as 1-20")]; };
  expect(await Promise.all([run(), run("3-1"), run("7-"), run("1-2-3"), run("0-1"), run("some"), run("1.5-3")])).toEqual(Array<[number, string, boolean]>(7).fill([1, "", true]) as never);
}, 20_000);
