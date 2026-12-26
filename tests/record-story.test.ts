import { describe, expect, test } from "bun:test";
import { play } from "../scripts/check-recording.ts";
import { SkirmishAI } from "../src/ai/skirmish.ts";
import { LlmCommander } from "../src/llm/commander.ts";
import { parseReply, type Unread } from "../src/llm/schema.ts";
import { glance } from "../src/record/glance.ts";
import { readLog, type Line } from "../src/record/log.ts";
import { Recorder } from "../src/record/recorder.ts";
import { filterOrders, filterTurns, kindOf, lastAt, lifeOf, lostTo, saidIn, tell, typeName, type Story } from "../src/record/story.ts";
import { DEFS } from "../src/sim/defs.ts";
import { MAX_ORDERS, Sim } from "../src/sim/sim.ts";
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
    const made: number[][] = [], { sim, rec } = play(seed, 12_000, true, (s) => { h ??= new History(s); if (s.tick) h.note(); made[s.tick] = s.players.map((p) => p.stats.metalMade); }), s = read(rec!);
    expect(sim.over).not.toBeNull();
    const count = (f: (t: string) => boolean) => s.tallies.reduce((n, t) => n + [...t.types].filter(([k]) => f(k)).reduce((m, [, c]) => m + c.finished + c.upgraded, 0), 0);
    expect(count((t) => DEFS[t as "tank"].cls === "air")).toBeGreaterThan(0);
    expect(count((t) => DEFS[t as "tank"].level === 2 && DEFS[t as "tank"].cls !== "building")).toBeGreaterThan(0);
    expect(count((t) => !!DEFS[t as "tank"].from)).toBeGreaterThan(0);
    agrees(s);
    // those that fell stand apart, and the loser had some
    expect(s.tallies.map((t) => t.sum.fell)).toEqual([0, 1].map((side) => [...s.units.values()].filter((u) => u.side === side && u.gone?.how === "fell").length));
    expect(s.tallies[1 - s.winner!]!.sum.fell).toBeGreaterThan(0);
    // the start, before the first step, is no point of a graph. Those of the match stop when it is decided, and these go on to the end
    const live = h!, { times, values } = s.graphs, end = s.lines.find((l) => l.e === "end")!, loser = 1 - s.winner!;
    expect(times.slice(0, live.times.length)).toEqual(live.times);
    live.values.forEach((m, i) => m.forEach((side, p) => side.forEach((v, k) => { if (Math.abs(v - values[i]![p]![k]!) > 0.11) throw new Error(`graph ${i} of side ${p} is ${values[i]![p]![k]} and not ${v} at ${live.times[k]} s`); })));
    const army = [0, 1].map((i) => sim.units.reduce((n, u) => n + (!u.dead && u.owner === i && u.def.weapon && !u.def.build && u.def.cls !== "building" ? u.def.metal : 0), 0)), last = values.map((m) => m.map((side) => side.at(-1)!));
    expect([times.at(-1), last[2], last[3]]).toEqual([sim.tick / 10, army, end.stats.map((e) => e.metalKilled)]);
    expect([last[0]![loser], last[1]![loser], last[2]![loser], last[1]![1 - loser]]).toEqual([0, 0, 0, Math.round(sim.players[1 - loser]!.incE * 10) / 10]);
    const from = Math.floor((sim.tick - 20) / 10) * 10, w = 1 - loser; // the last metal is what came in since then
    expect(Math.abs(last[0]![w]! - ((sim.players[w]!.stats.metalMade - made[from]![w]!) * 10) / (sim.tick - from))).toBeLessThan(0.11);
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
    expect(theirs).toMatchObject({ finished: 1, lost: 3, sites: 1, fell: 1, inFactory: { lost: 1, fell: 0 }, destroyed: 0 });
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

/** Each order of each turn has one verdict and one reason, wherever it is shown, and each row and each command is there once. */
function oneVerdict(s: Story): Set<string> {
  const seen = new Set<string>(), rows = new Set(s.orders);
  expect(rows.size).toBe(s.orders.length);
  expect(s.orders.filter((r) => r.cmd).length).toBe(s.lines.filter((l) => l.e === "command").length);
  const refused = new Set(filterOrders(s, { kind: "refused" })), taken = new Set(filterOrders(s, { kind: "taken" }));
  for (const t of s.turns) t.asked.forEach((a, place) => {
    const own = s.orders.filter((r) => r.turn === t && r.place === place);
    if (!own.length || (own.length > 1 && own.some((r) => !r.cmd)) || own.filter((r) => r.cmd).length !== a.rows.length || a.rows.some((r) => !own.includes(r))) throw new Error(`turn ${t.turn}: ${a.text} has ${own.length} rows`);
    for (const r of own) if (r.got !== a.got || r.why !== a.why || (a.got === "taken" ? !taken.has(r) : !refused.has(r))) throw new Error(`turn ${t.turn}: “${a.text}” is ${a.got} (${a.why}), and in the list of orders ${r.got} (${r.why})`);
    if (a.got !== "taken" && !a.why) throw new Error(`turn ${t.turn}: “${a.text}” is ${a.got} for no reason`);
    seen.add(a.got).add(own[0]!.cmd ? (own.length > 1 ? "some commands" : "one command") : "no command");
  });
  for (const r of s.orders) if (r.took && (!r.took.length ? r.got !== "part" : r.took.length >= new Set(r.units).size)) throw new Error(`taken by ${r.took.length} of ${r.units.length}, and ${r.got}`);
  return seen;
}

describe("one order, one verdict", () => {
  /** A model with a factory. In its turn: nothing to call off, a unit it does not have, a factory that is full, an order with a remark, one that some of its commands do not get through, and two factories of which one is not there. */
  function bad() {
    const t = talk(), { sim, turn } = t, a = sim.commander(0)!, f = sim.spawn("land_factory", 0, a.x + 120, a.z, 1), g = sim.spawn("land_factory", 0, a.x - 120, a.z, 1);
    for (const u of [f, g]) sim.watch!({ e: "started", u });
    f.queue = [{ def: "scout", n: 1 }, { def: "tank", n: 99 }];
    turn(JSON.stringify({ plan: "", orders: [{ do: "cancel", what: "raider", who: `#${f.id}` }, { do: "stop", who: `#${a.id}, #99999` }, { do: "produce", what: "tank", count: 2, who: `#${f.id}` }, { do: "produce", what: "tank" }, { do: "produce", what: "tank", count: 2, who: `#${f.id}, #${g.id}` }, { do: "assist", who: "commander", what: `#${a.id}` }] }));
    return { ...t, a, f, g };
  }
  const row = (s: Story) => s.orders.map((r) => [r.place, r.what, r.got, r.why]);

  test("what a model ordered has the verdict of its turn, also where the command itself went through", () => {
    const { rec, a, f, g } = bad(), s = read(rec), part = `not taken by #${f.id}: has no room for more tank`;
    expect(row(s)).toEqual([
      [0, "Call off 1 Ulv", "refused", `not taken by #${f.id}: has no raider on order`], [1, "Stop", "part", "not taken by #99999: no such unit on this side"], [2, "Make 2 Huskarl", "refused", part], [3, "Make 1 Huskarl", "refused", `${part}; the game picked #${f.id}`],
      [4, "Make 2 Huskarl", "part", part], [4, "Make 2 Huskarl", "part", part], [5, "Repair or help", "refused", `not taken by #${a.id}: cannot do that to itself`]]);
    expect(oneVerdict(s)).toEqual(new Set(["refused", "part", "one command", "some commands"]));
    expect(filterOrders(s, { kind: "refused" }).length).toBe(7);
    // and in the stories of those who were to do it
    expect(lifeOf(s, g.id).filter((e) => e.row).map((e) => [e.row!.got, e.row!.why])).toEqual([["part", part]]);
    expect(lifeOf(s, a.id).filter((e) => e.row).map((e) => e.row!.got)).toEqual(["part", "refused"]);
  });

  test("a turn that was cut off before it says what became of its orders has what the match said", () => {
    const { rec, a } = bad(), { lines } = readLog(text(rec)), s = tell({ lines: lines.filter((l) => l.e !== "orders"), whole: false });
    expect(s.turns[0]!.asked).toEqual([]);
    expect(s.orders.map((r) => r.got)).toEqual([...Array(6).fill("taken"), "refused"]);
    expect(s.orders.at(-1)).toMatchObject({ units: [a.id], why: "a unit cannot do that to itself" });
  });

  test("a command that nobody took is refused, and says why", () => {
    const { sim, rec, step } = talk(), b = sim.commander(1)!, f = sim.spawn("land_factory", 1, b.x + 120, b.z, 1), tank = sim.spawn("tank", 1, b.x + 60, b.z, 1);
    for (const u of [f, tank]) sim.watch!({ e: "started", u });
    step();
    const guard = (units: number[], queue = false) => sim.issue(1, { c: "order", units, order: { t: "guard", target: b.id }, queue });
    guard([b.id]); guard([b.id, f.id], true); // a building takes no orders, so there is nobody but itself
    for (let i = 0; i <= MAX_ORDERS; i++) sim.issue(1, { c: "order", units: [b.id], order: { t: "move", x: 900 + i, z: 900 }, queue: true });
    guard([b.id, tank.id], true); // one of the two takes it
    for (let i = 0; i < MAX_ORDERS; i++) sim.issue(1, { c: "order", units: [tank.id], order: { t: "move", x: 900 + i, z: 900 }, queue: true });
    const s = read(rec), all = filterOrders(s, { side: 1 }), odd = filterOrders(s, { side: 1, kind: "refused" });
    expect(odd.map((r) => [r.what, r.got, r.why, r.took])).toEqual([
      ["Guard", "refused", "a unit cannot do that to itself", undefined], ["Guard", "refused", "a unit cannot do that to itself", undefined], ["Move to", "refused", "no room for more orders", undefined],
      ["Guard", "part", undefined, [tank.id]], ["Move to", "refused", "no room for more orders", undefined]]);
    expect(all.length).toBe(4 + MAX_ORDERS * 2);
    oneVerdict(s);
  });

  /** Two models that give many bad orders, while a script builds something up for each of them to give orders to. */
  for (const seed of [3, 8]) test(`in every turn of a match with many bad orders, on map ${seed}`, () => {
    const sim = new Sim(seed, [{ name: "A" }, { name: "B" }]), rec = new Recorder(sim, { version: "test", seed, wait: false, players: [PLAYERS[0]!, PLAYERS[0]!] });
    const scripts = [0, 1].map((i) => new SkirmishAI(sim, i, "hard")), models = [0, 1].map((i) => new LlmCommander(sim, i));
    let r = seed * 7919 + 1;
    const one = <T,>(xs: readonly T[]): T => xs[(r = (r * 48271) % 2147483647) % xs.length]!;
    const order = (side: number): unknown => {
      const mine = sim.units.filter((u) => u.owner === side), id = () => `#${one(mine).id}`, what = one(["stop", "move", "attack", "patrol", "focus", "assist", "produce", "produce", "cancel", "cancel", "rally", "repeat", "build", "reclaim", "squad", "dance"]), makes = /produce|cancel/.test(what);
      const who = one([undefined, "army", "commander", id(), `${id()}, ${id()}`, `${id()} #99999`, "nobody"]), where = one(["home", "enemy", "H8", "nowhere"]);
      return { do: what, ...(who && { who }), where: makes || what === "focus" || what === "assist" ? undefined : where, what: makes ? one(["tank", "scout", "engineer", "mex_2", "land_factory_2"]) : what === "build" ? one(["solar", "mex", "castle"]) : what === "squad" ? "alpha" : what === "repeat" ? "on" : what === "focus" || what === "assist" ? `#${one(sim.units).id}` : undefined, count: one([undefined, 1, 3, 60]), queue: one([undefined, true]) };
    };
    while (sim.tick < 2400 && !sim.over) {
      for (const ai of scripts) ai.tick();
      sim.step(); rec.note(); sim.fx.length = 0;
      models.forEach((m, side) => {
        if (sim.tick % 40 !== side * 20) return;
        const answer = JSON.stringify({ plan: "", orders: Array.from({ length: 6 }, () => order(side)) }), unread: Unread[] = [], reply = parseReply(answer, unread);
        rec.report(side, (m.report(), m.turn), "r");
        rec.answer(side, m.turn, { text: answer, ms: 1, inTokens: 1, outTokens: 1, costUsd: null });
        m.execute(reply, unread);
        rec.orders(side, m.turn, m.outcomes, unread);
      });
    }
    rec.end("limit");
    const s = read(rec);
    expect(oneVerdict(s)).toEqual(new Set(["taken", "part", "refused", "unreadable", "no command", "one command", "some commands"]));
    for (const id of s.units.keys()) inTime(s, id);
  }, 30_000);
});

/** The story of a unit goes forward. */
function inTime(s: Story, id: number): void { const ticks = lifeOf(s, id).map((e) => e.tick); expect(ticks).toEqual(ticks.toSorted((a, b) => a - b)); }

test("a unit's story goes forward in time, also past its death, and as the log has it within a tick", () => {
  const { sim, rec, step } = talk(), b = sim.commander(1)!, tank = sim.spawn("tank", 1, b.x + 60, b.z, 1), f = sim.spawn("land_factory", 1, b.x + 150, b.z, 1), stop = () => sim.issue(1, { c: "stop", units: [b.id, tank.id] });
  for (const u of [tank, f]) sim.watch!({ e: "started", u });
  step(); stop(); step(9);
  sim["hurt"](tank, 1e9, 0, sim.commander(0)!);
  stop(); // in the tick it died in, and after that
  step(20); stop();
  f.making = { def: "tank", progress: 0.5 };
  sim.issue(1, { c: "produce", factory: f.id, def: "tank", count: -1 });
  const s = read(rec), said = (id: number) => lifeOf(s, id).map((e) => [e.tick, e.text.replace(/ (in|to|at) .*/, "")]);
  expect(said(tank.id)).toEqual([[0, "Was there from the start"], [1, "Stop"], [10, "Lost"], [10, "Stop"], [30, "Stop"]]);
  expect(said(f.id).slice(1)).toEqual([[30, "Huskarl was called off"], [30, "Call off 1 Huskarl"]]);
  for (const id of s.units.keys()) inTime(s, id);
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

  describe("the graphs go on to the end of the match, with the numbers that are true then", () => {
    const economy = (tick: number, made: number, killed = 0) => ({ tick, e: "economy", sides: [0, 1].map((i) => ({ energyIn: 30 + i, stats: { ...end.stats[0], metalMade: made * (i + 1), metalKilled: i ? killed : 0 } })) });
    const stop = (tick: number, made: number, killed: number, how = "over") => ({ ...end, tick, how, stats: [0, 1].map((i) => ({ ...end.stats[0], metalMade: made * (i + 1), metalKilled: i ? killed : 0 })) });
    const tank = (id: number, side: number) => ({ tick: 1, e: "finished", id, type: "tank", side, x: 0, z: 0 }), fell = (tick: number, winner = 1) => [{ tick, e: "lost", id: 1, type: "commander", side: 0, x: 0, z: 0, built: 1 }, { ...tank(3, 0), tick, e: "fell", built: 1 }, { tick, e: "over", winner }], T = DEFS.tank.metal;
    const from = (...lines: object[]) => of(tank(3, 0), tank(4, 1), ...lines).graphs, last = (g: Story["graphs"]) => [g.times.at(-1), ...g.values.map((m) => m.map((side) => side.at(-1)))];

    test("each has as many points as there are times, and metal is per second", () => {
      expect(from(economy(10, 5), economy(20, 10), economy(30, 20), economy(40, 50), economy(50, 55), economy(60, 60)).values[0]).toEqual([[5, 20, 5], [10, 40, 10]]);
      const g = from(economy(10, 5), economy(20, 10), economy(30, 20), stop(35, 25, 7, "left"));
      expect(g).toMatchObject({ times: [2, 3.5], ended: true });
      expect(g.values.flat().map((v) => v.length)).toEqual(Array(8).fill(2));
    });
    test("decided in the last tick: what fell then counts, and the income is that of the last seconds", () => {
      // from tick 10 to 35 there came 5 and 10 to 25 and 50: 8 and 16 per second
      expect(last(from(economy(10, 5), economy(20, 10), economy(30, 20, 140), ...fell(35), stop(35, 25, 2640)))).toEqual([3.5, [8, 16], [30, 31], [0, T], [0, 2640]]);
    });
    test("decided some seconds before: the one whose commander fell has no income and no army, though the log repeats its energy", () => {
      const after = [economy(50, 25, 2640), economy(60, 25, 2640), economy(70, 25, 2640)].map((e) => ({ ...e, sides: [e.sides[0], { ...e.sides[1], stats: { ...e.sides[1]!.stats, metalMade: e.tick } }] })), done = stop(74, 25, 2640);
      done.stats[1]!.metalMade = 76;
      const g = from(economy(20, 10), economy(30, 20), economy(40, 25, 140), ...fell(41), ...after, done);
      expect(last(g)).toEqual([7.4, [0, (76 - 50) / 2.4], [0, 31], [0, T], [0, 2640]]);
      expect([g.times, g.values[3]![1]]).toEqual([[2, 4, 6, 7.4], [0, 140, 2640, 2640]]); // it rises when the commander fell, not little by little until the end
      expect(last(from(economy(20, 10), ...fell(23), stop(25, 11, 9))).slice(1, 3)).toEqual([[0, 8.8], [0, 31]]); // also before the next line of its economy, and though it still made some in those two seconds
    });
    test("nobody won: neither side has anything left", () => { expect(last(from(economy(20, 10), economy(30, 10), { tick: 31, e: "lost", id: 4, type: "tank", side: 1, x: 0, z: 0, built: 1 }, ...fell(31, -1), stop(33, 10, 0))).slice(2, 4)).toEqual([[0, 0], [0, 0]]); });
    test("left, or at its limit: both have what they had. A match that ends on a point has it once", () => {
      for (const how of ["left", "limit"]) expect(from(economy(20, 10), economy(30, 20), economy(40, 30, 5), stop(40, 30, 5, how))).toEqual({ times: [2, 4], values: [[[5, 10], [10, 20]], [[30, 30], [31, 31]], [[T, T], [T, T]], [[0, 0], [0, 5]]], ended: true });
    });
    test("answers that come after the end add nothing", () => { expect(from(economy(20, 10), stop(25, 10, 0, "left"), { tick: 90, e: "report", side: 0, turn: 1, text: "r" }).times).toEqual([2, 2.5]); });
    test("no end: they go as far as the log does, also past the fall of a commander, and say that they have not ended", () => {
      expect(from(economy(20, 10), economy(30, 10))).toMatchObject({ times: [2], ended: false });
      expect(last(from(economy(20, 10), ...fell(23), economy(30, 10, 9), economy(40, 10, 9)))).toEqual([4, [0, 0], [0, 31], [0, T], [0, 9]]);
    });
    test("left in the first second, before anything is noted: there is nothing to draw", () => { expect(from(stop(0, 0, 0, "left")).times).toEqual([]); expect(from(stop(7, 1, 0, "left")).times).toEqual([]); });
  });
});
