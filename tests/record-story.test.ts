import { describe, expect, test } from "bun:test";
import { play } from "../scripts/check-recording.ts";
import { LlmCommander } from "../src/llm/commander.ts";
import { parseReply, type Unread } from "../src/llm/schema.ts";
import { glance } from "../src/record/glance.ts";
import { readLog, type Line } from "../src/record/log.ts";
import { Recorder } from "../src/record/recorder.ts";
import { filterOrders, filterTurns, kindOf, lastAt, lifeOf, lostTo, saidIn, tell, typeName, type Story } from "../src/record/story.ts";
import { DEFS } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";
import { History } from "../src/ui/graphs.ts";

const text = (r: Recorder) => new TextDecoder().decode(r.log.from()), read = (r: Recorder) => tell(readLog(text(r)));
/** What the last screen says must be what the units add up to. */
function agrees(s: Story): void {
  const end = s.lines.find((l) => l.e === "end")!;
  s.tallies.forEach(({ sum }, i) => {
    expect({ built: sum.finished + sum.upgraded, lost: sum.lost, killed: sum.destroyed }).toEqual((({ built, lost, killed }) => ({ built, lost, killed }))(end.stats[i]!));
    expect(Math.abs(sum.metal.destroyed - end.stats[i]!.metalKilled)).toBeLessThan(1); // the log has a thousandth of each site
  });
}
const PLAYERS = [{ name: "Haiku 5.5", who: "model" as const, model: "claude-haiku-5-5", incomeMul: 1 }, { name: "You", who: "person" as const, incomeMul: 1 }];
/** A match with a model on side 0, that answers when it is told to. */
function talk() {
  const sim = new Sim(7, [{ name: "A" }, { name: "B" }]), rec = new Recorder(sim, { version: "test", seed: 7, wait: false, players: PLAYERS }), model = new LlmCommander(sim, 0);
  const step = (n = 1) => { while (n--) { sim.step(); rec.note(); sim.fx.length = 0; } };
  const turn = (answer: string) => {
    rec.report(0, (model.report(), model.turn), `report ${model.turn}`);
    step(5);
    const unread: Unread[] = [], reply = parseReply(answer, unread);
    rec.answer(0, model.turn, { text: answer, ms: 500, inTokens: 10, outTokens: 5, costUsd: 0.01 });
    model.execute(reply, unread);
    rec.orders(0, model.turn, model.outcomes, unread);
    step();
  };
  return { sim, rec, turn, step };
}

describe("the totals of the units are those of the last screen", () => {
  for (const seed of [14, 13]) test(`map ${seed}, to the end, and the graphs are those of the match`, () => {
    let h: History | undefined;
    const { sim, rec } = play(seed, 12_000, true, (s) => { h ??= new History(s); if (s.tick) h.note(); }), s = read(rec!);
    expect(sim.over).not.toBeNull();
    const count = (f: (t: string) => boolean) => s.tallies.reduce((n, t) => n + [...t.types].filter(([k]) => f(k)).reduce((m, [, c]) => m + c.finished + c.upgraded, 0), 0);
    expect(count((t) => DEFS[t as "tank"].cls === "air")).toBeGreaterThan(0);
    expect(count((t) => DEFS[t as "tank"].level === 2 && DEFS[t as "tank"].cls !== "building")).toBeGreaterThan(0);
    expect(count((t) => !!DEFS[t as "tank"].from)).toBeGreaterThan(0);
    agrees(s);
    // those that fell stand apart, and the loser had some
    expect(s.tallies.map((t) => t.sum.fell)).toEqual([0, 1].map((side) => [...s.units.values()].filter((u) => u.side === side && u.gone?.how === "fell").length));
    expect(s.tallies[1 - s.winner!]!.sum.fell).toBeGreaterThan(0);
    // the start, before the first step, is no point of a graph
    const live = h!;
    expect(s.graphs.times).toEqual(live.times);
    s.graphs.values.forEach((m, i) => m.forEach((side, p) => side.forEach((v, k) => { if (Math.abs(v - live.values[i]![p]![k]!) > 0.11) throw new Error(`graph ${i} of side ${p} is ${v} and not ${live.values[i]![p]![k]} at ${live.times[k]} s`); })));
  }, 60_000);

  test("a site, a blast, a unit in a factory, an upgrade and the commander", () => {
    const { sim, rec, step } = talk(), [a, b] = [sim.commander(0)!, sim.commander(1)!], near = (x: number) => ({ x: b.x + x, z: b.z });
    const f = sim.spawn("land_factory", 1, near(80).x, b.z, 0.999), site = sim.spawn("solar", 1, near(-300).x, b.z, 0.5), far = sim.spawn("solar", 1, near(-400).x, b.z, 1), mine = sim.spawn("tank", 0, near(40).x, b.z, 1);
    for (const u of [f, site, far, mine]) sim.watch!({ e: "started", u });
    f.progress = 1.001; step();
    f.making = { def: "tank", progress: 0.4 };
    f.hp = mine.hp = 1;
    sim["hurt"](site, 1e9, 0, a);
    sim["hurt"](b, 1e9, 0, a); // its blast takes the tank of side 0, and the factory with the tank in it. The other solar array falls
    step(3); rec.end("over");
    const s = read(rec), [mineSum, theirs] = s.tallies.map((t) => t.sum) as [Story["tallies"][0]["sum"], Story["tallies"][0]["sum"]];
    agrees(s);
    expect(theirs).toMatchObject({ finished: 1, lost: 3, sites: 1, fell: 1, inFactory: 1, destroyed: 0 });
    expect(mineSum).toMatchObject({ lost: 1, destroyed: 2, metal: { destroyed: DEFS.commander.metal + DEFS.solar.metal * 0.5 } });
    expect(s.winner).toBe(0);
    expect([...s.tallies[0]!.types.get("tank")!.to.values()]).toEqual([{ type: "commander", blast: true, n: 1 }]);
    expect(lostTo(s, s.units.get(mine.id)!.gone!, 0)).toBe(`the blast of Jarl #${b.id}`);
    expect(lostTo(s, s.units.get(b.id)!.gone!, 1)).toBe(`Jarl #${a.id} of Fjord`);
    expect(lifeOf(s, f.id).map((e) => e.text).at(-1)).toStartWith(`Lost to the blast of Jarl #${b.id} in `);
    expect(lifeOf(s, f.id).map((e) => e.text).at(-1)).toEndWith("with Huskarl 40% made");
    expect(lifeOf(s, a.id).map((e) => e.text).at(-1)).toStartWith(`Destroyed Jarl #${b.id}`);
  });
});

describe("an order and its turn", () => {
  /** In the last answer the third order is refused by the match itself, and two that cannot be read stand before it. */
  function mixed(): Recorder {
    const { rec, turn } = talk();
    turn(JSON.stringify({ plan: "first", orders: [{ do: "stop", who: "commander" }] }));
    turn(JSON.stringify({ plan: "second", notes: "n", orders: [{ do: "dance" }, "nonsense", { do: "focus", who: "commander", what: "#9999" }, { do: "build", who: "commander", what: "castle", where: "home" }, { do: "stop", who: "commander" }] }));
    rec.end("left");
    return rec;
  }
  /** The refused orders, each with what its turn has at the place it leads to. */
  const refused = (s: Story) => filterOrders(s, { kind: "refused" }).map((r) => [r.turn!.turn, r.place, r.turn!.asked[r.place!]!.text, r.turn!.asked[r.place!]!.got, r.why === r.turn!.asked[r.place!]!.why]);
  const MUST = [[2, 0, '{"do":"dance"}', "unreadable", true], [2, 1, "nonsense", "unreadable", true], [2, 2, "focus #9999 by commander", "refused", true], [2, 3, "build castle by commander at home", "refused", true]];

  test("a refused order leads to its turn and its place there, also after some that cannot be read", () => {
    const s = read(mixed()), t = s.turns[1]!;
    expect(refused(s)).toEqual(MUST);
    // and back: what each order of the turn became
    expect(t.asked.map((a) => a.rows.map((r) => r.cmd && r.what))).toEqual([[], [], ["Attack"], [], ["Stop"]]);
    expect(filterOrders(s, { turn: t, place: 2 }).map((r) => [r.target, r.why])).toEqual([[9999, "no such enemy in sight"]]);
    expect(filterTurns(s, { state: "refused" })).toEqual([t]);
    expect([t.state, t.report, saidIn(t.text)]).toEqual(["answered", "report 2", { plan: "second", notes: "n", say: undefined }]);
  });

  test("in a recording of the first version, which counted only the orders it could read", () => {
    const lines = readLog(text(mixed())).lines.map((l): Line => (l.e === "command" && l.from?.turn === 2 ? { ...l, from: { turn: 2, order: l.from.order - 2 } }
      : l.e === "match" ? { ...l, types: Object.fromEntries(Object.entries(l.types).map(([k, { role: _, weapon, build: __, ...t }]) => [k, { ...t, range: weapon?.range }])) as unknown as typeof l.types } : l));
    expect(refused(tell({ lines, whole: true }))).toEqual(MUST);
  });

  test("more orders than the game takes", () => {
    const { rec, turn } = talk();
    turn(JSON.stringify({ plan: "", orders: Array.from({ length: 30 }, () => ({ do: "move", who: "commander", where: "home", queue: true })) }));
    const s = read(rec), [t] = s.turns;
    expect(t!.asked.map((a) => a.got)).toEqual([...Array(24).fill("taken"), ...Array(6).fill("too many")]);
    expect([s.orders.length, s.orders.filter((r) => kindOf(r) === "refused").length, s.orders.at(-1)!.place]).toEqual([30, 6, 29]);
  });

  test("the orders of everyone, by side and by unit", () => {
    const { sim, rec, step } = talk(), [a, b] = [sim.commander(0)!, sim.commander(1)!], tank = sim.spawn("tank", 1, b.x + 60, b.z, 1);
    sim.watch!({ e: "started", u: tank });
    step();
    sim.issue(1, { c: "order", units: [b.id, tank.id], order: { t: "build", def: "solar", ...sim.findPlacement("solar", b.x + 100, b.z)! } });
    sim.issue(1, { c: "order", units: [tank.id], order: { t: "attack", target: a.id } });
    sim.issue(0, { c: "stop", units: [a.id] });
    const s = read(rec), whats = (f: Parameters<typeof filterOrders>[1]) => filterOrders(s, f).map((r) => r.what);
    expect(s.orders.map((r) => [r.side, r.who, r.got, r.took])).toEqual([[1, "person", "part", [b.id]], [1, "person", "refused", undefined], [0, "model", "taken", undefined]]);
    expect([whats({ side: 0 }), whats({ unit: `#${a.id}` }), whats({ unit: "huskarl" }), whats({ unit: "solar" }), whats({ kind: "taken" }), whats({ unit: "nothing" })]).toEqual([["Stop"], ["Attack", "Stop"], ["Build Solar array", "Attack"], ["Build Solar array"], ["Stop"], []]);
  });
});

describe("the turns of a log", () => {
  const first = { tick: 0, e: "match", format: 1, started: "2026-12-25T10:00:00.000Z", version: "v", seed: 3, wait: false, players: PLAYERS, types: DEFS };
  const log = (...lines: object[]) => [first, ...lines].map((l) => JSON.stringify(l)).join("\n") + "\n", of = (...lines: object[]) => tell(readLog(log(...lines)));
  const end = { tick: 100, e: "end", ms: 1, how: "left", stats: [0, 1].map(() => ({ built: 0, lost: 0, killed: 0, metalMade: 0, metalKilled: 0 })) };

  test("answers after the end do not make the match longer", () => {
    const lines = [{ tick: 90, e: "report", side: 0, turn: 1, text: "r" }, end, { tick: 140, e: "answer", side: 0, turn: 1, text: "{}", ms: 1, inTokens: 1, outTokens: 1, costUsd: 0.5 }, { tick: 140, e: "unused", side: 0, turn: 1, why: "the match ended first" }], s = of(...lines);
    expect([s.length, s.how, s.whole, s.sides[0]!.cost]).toEqual([100, "left", true, 0.5]);
    expect(s.turns).toMatchObject([{ state: "answered", back: 140, unused: "the match ended first", asked: [] }]);
    expect(glance(log(...lines))).toMatchObject({ length: 100, how: "left", cost: 0.5 });
  });

  test("what was said, new conversations, and turns that failed, with and without a report", () => {
    const s = of({ tick: 0, e: "brief", side: 0, text: "the brief" }, { tick: 3, e: "said", to: 0, text: "hello" }, { tick: 4, e: "failed", side: 0, why: "no server" }, { tick: 5, e: "conversation", side: 0, turn: 1, why: "before the report" }, { tick: 5, e: "report", side: 0, turn: 1, text: "r1" }, { tick: 9, e: "failed", side: 0, turn: 1, why: "bad", text: "raw", ms: 2, costUsd: 0.1 },
      { tick: 20, e: "report", side: 0, turn: 2, text: "r2" }, { tick: 25, e: "conversation", side: 0, turn: 2, why: "with the answer" }, { tick: 25, e: "answer", side: 0, turn: 2, text: "{}", ms: 1, inTokens: 1, outTokens: 1, costUsd: null }, { tick: 26, e: "said", to: 0, text: "too late" }, { tick: 30, e: "report", side: 0, turn: 3, text: "r3 " });
    expect(s.turns.map((t) => [t.turn, t.state, t.why, t.fresh, t.text])).toEqual([[undefined, "failed", "no server", undefined, undefined], [1, "failed", "bad", "before the report", "raw"], [2, "answered", undefined, "with the answer", "{}"], [3, "none", undefined, undefined, undefined]]);
    expect([s.sides[0]!.brief, s.turns[1]!.heard.map((h) => h.text), s.turns[3]!.heard.map((h) => h.text), s.sides[0]!.cost]).toEqual(["the brief", ["hello"], ["too late"], 0.1]);
    expect(filterTurns(s, { state: "failed" }).length).toBe(2);
    expect([0, 4, 19, 20, 99].map((t) => lastAt(s.turns, t))).toEqual([0, 0, 1, 2, 3]);
  });

  test("a log that stops anywhere is read up to there, and one that is no log is refused", () => {
    const { rec } = play(20, 900, true), all = text(rec!), full = tell(readLog(all));
    expect(glance(all)).toMatchObject({ length: full.length, how: full.how, seed: 20 });
    let last = -1;
    for (let i = all.indexOf("\n") + 1; i < all.length; i += 7919) {
      const s = tell(readLog(all.slice(0, i))), g = glance(all.slice(0, i))!;
      expect([s.how, g.how, g.length]).toEqual([undefined, undefined, s.length]);
      expect(s.length).toBeGreaterThanOrEqual(last);
      last = s.length;
    }
    expect(last).toBeGreaterThan(800);
    for (const bad of ["", "{}\n", "null\n5\n", "no log at all", '{"tick":0,"e":"match"}\n', '{"tick":0,"e":"over","winner":0}\n', all.slice(0, 300)]) { expect(() => tell(readLog(bad))).toThrow("this is not the log of a match"); expect(glance(bad)).toBeNull(); }
    // a type nobody knows, a line of a kind from later on, and a line that is no object
    expect(of({ tick: 1, e: "finished", id: 5, type: "dragon", side: 0, x: 0, z: 0 }, { tick: 2, e: "sang", side: 0 }, end).tallies[0]!.types.get("dragon" as "tank")!.finished).toBe(1);
    const odd = of({ tick: 1, e: "started", id: 5, type: "constructor", side: 0, x: 0, z: 0, built: 0 });
    expect([odd.units.size, typeName(odd, "constructor")]).toEqual([1, "constructor"]);
  });

  test("the graphs end before the match is decided, when all that the loser had is gone at once", () => {
    const economy = (tick: number, metalMade: number) => ({ tick, e: "economy", sides: [0, 1].map(() => ({ energyIn: 30, stats: { ...end.stats[0], metalMade } })) }), over = { tick: 40, e: "over", winner: 0 };
    expect(of(economy(10, 5), economy(20, 10), economy(30, 20), economy(40, 50), economy(60, 60)).graphs).toMatchObject({ times: [2, 4, 6], values: [[[5, 20, 5], [5, 20, 5]], {}, {}, {}] });
    expect(of(economy(20, 10), economy(40, 50), over, economy(60, 60)).graphs).toMatchObject({ times: [2], values: [[[5], [5]], [[30], [30]], [[0], [0]], [[0], [0]]] });
  });
});
