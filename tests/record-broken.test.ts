import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { play } from "../scripts/check-recording.ts";
import { glance } from "../src/record/glance.ts";
import { notOurs, readLog, type Line } from "../src/record/log.ts";
import { tell } from "../src/record/story.ts";
import { DEFS } from "../src/sim/defs.ts";
import type { Matches } from "../src/ui/matches.ts";
import { MatchView } from "../src/ui/match.ts";
import { LlmCommander } from "../src/llm/commander.ts";
import { parseReply, type Unread } from "../src/llm/schema.ts";
import { Recorder } from "../src/record/recorder.ts";
import { Sim } from "../src/sim/sim.ts";
import { El } from "./page.ts";

const browser = { devicePixelRatio: 1, CSS: { escape: (s: string) => s }, document: { createElement: (t: string) => new El(t), addEventListener() {} }, ResizeObserver: class { constructor(private seen: () => void) {} observe() { this.seen(); } } };
let page: Matches;
beforeAll(async () => { Object.assign(globalThis, browser); const { Matches } = await import("../src/ui/matches.ts"); page = new Matches(new El("main") as unknown as HTMLElement, () => true, () => undefined, () => {}); });
afterAll(() => { for (const k of Object.keys(browser)) delete (globalThis as Record<string, unknown>)[k]; }); // other test files share this process

const NOT = "this is not the log of a match", stats = { built: 1, lost: 1, killed: 1, metalMade: 9, metalKilled: 5 }, half = { metal: 1, energy: 1, metalRoom: 1, energyRoom: 1, metalIn: 1, energyIn: 1, metalWanted: 1, energyWanted: 1, eff: 1, fromWrecks: 0, stats };
const economy = (tick: number): Line => ({ tick, e: "economy", sides: [half, half] }), tank = { id: 3, type: "tank", side: 0 } as const, foe = { id: 2, type: "commander", side: 1 } as const, on = { x: 100, z: 200 };
/** A small match with every kind of line and of order, and all the fields one can have. */
const LOG: Line[] = [
  { tick: 0, e: "match", format: 1, started: "2026-12-25T10:00:00.000Z", version: "v", seed: 3, size: "large", outset: "economy", wait: false, players: [{ name: "Haiku", who: "model", model: "claude-haiku-5-5", effort: "low", gap: 3, style: "hard", incomeMul: 1 }, { name: "easy", who: "script", level: "easy", incomeMul: 1 }], types: { commander: DEFS.commander, tank: DEFS.tank, mex: DEFS.mex, mex_2: DEFS.mex_2 } as never },
  { tick: 0, e: "started", id: 1, type: "commander", side: 0, ...on, built: 1 }, { tick: 0, e: "started", ...foe, ...on, built: 1 },
  { tick: 0, e: "selected", ms: 1, units: [1] }, { tick: 0, e: "camera", ms: 1, ...on, dist: 9 }, { tick: 0, e: "eyes", ms: 1, viewer: 0 }, { tick: 0, e: "paused", ms: 1, on: true }, { tick: 0, e: "speed", ms: 1, speed: 1 },
  { tick: 0, e: "brief", side: 0, text: "play" }, { tick: 1, e: "said", to: 0, text: "hello" }, { tick: 1, e: "conversation", side: 0, turn: 1, why: "it was long" }, { tick: 1, e: "report", side: 0, turn: 1, text: "all is well" },
  { tick: 2, e: "answer", side: 0, turn: 1, text: '{"plan":"win","orders":[]}', ms: 5, inTokens: 1, outTokens: 1, costUsd: 0.1 },
  { tick: 3, e: "command", side: 0, cmd: { c: "order", units: [1], order: { t: "build", def: "mex", ...on }, queue: true }, took: [1], from: { turn: 1, order: 0 } },
  { tick: 3, e: "orders", side: 0, turn: 1, orders: [{ order: { do: "build", what: "mex", who: "#1", where: "home", count: 1, type: "mex", queue: true }, got: "part", why: "one" }, { order: { do: "dance" }, got: "unreadable", why: "no such order" }] },
  { tick: 4, e: "command", side: 1, cmd: { c: "stop", units: [2] } }, { tick: 4, e: "command", side: 1, cmd: { c: "produce", factory: 2, def: "tank", count: 1 } }, { tick: 4, e: "command", side: 1, cmd: { c: "repeat", factory: 2, on: true } }, { tick: 4, e: "command", side: 1, cmd: { c: "rally", factory: 2, ...on } },
  { tick: 4, e: "command", side: 1, cmd: { c: "order", units: [2], order: { t: "move", ...on } } }, { tick: 4, e: "command", side: 1, cmd: { c: "order", units: [2], order: { t: "attack", target: 1 } }, refused: "it is too far" },
  { tick: 5, e: "report", side: 0, turn: 2, text: "still" }, { tick: 6, e: "failed", side: 0, turn: 2, why: "the line broke", text: "{", ms: 5, inTokens: 1, outTokens: 1, costUsd: 0.1 }, { tick: 7, e: "report", side: 0, turn: 3, text: "again" }, { tick: 8, e: "answer", side: 0, turn: 3, text: "{}", ms: 5, inTokens: 1, outTokens: 1, costUsd: null },
  economy(10),
  { tick: 11, e: "making", factory: 1, type: "tank", side: 0 }, { tick: 12, e: "finished", ...tank, ...on, factory: 1 }, { tick: 13, e: "started", id: 4, type: "mex", side: 1, ...on, built: 0 }, { tick: 14, e: "finished", id: 4, type: "mex", side: 1, ...on }, { tick: 15, e: "upgraded", id: 4, type: "mex_2", side: 1, was: "mex" },
  { tick: 15, e: "calledOff", factory: 2, type: "tank", side: 1, built: 0.5, metal: 1, energy: 1 }, { tick: 16, e: "saw", by: 0, id: 4, type: "mex_2", side: 1, ...on, was: "mex" }, { tick: 16, e: "foundGone", by: 0, id: 4, type: "mex_2", side: 1 },
  { tick: 17, e: "lost", id: 4, type: "mex_2", side: 1, ...on, built: 0.5, by: tank, making: { type: "tank", built: 0.5 } }, { tick: 18, e: "lost", ...foe, ...on, built: 1, by: tank }, { tick: 18, e: "lost", ...tank, ...on, built: 1, by: foe, blast: true }, { tick: 18, e: "fell", id: 5, type: "tank", side: 1, ...on, built: 1, making: { type: "tank", built: 0.5 } },
  economy(20), { tick: 20, e: "over", winner: 0 }, { tick: 21, e: "unused", side: 0, turn: 3, why: "the match ended first" }, { tick: 21, e: "end", ms: 9, how: "over", winner: 0, stats: [stats, stats] },
];
const write = (lines: unknown[]) => lines.map((l) => `${typeof l === "string" ? l : JSON.stringify(l)}\n`).join("");
type Json = Record<string, any>;
/** Where each value is: "sides.0.stats.lost". Of a list the first two, and of the types only one. */
const paths = (v: unknown, at: string[] = []): string[][] => (typeof v !== "object" || v === null ? [] : Object.keys(v).flatMap((k) => (at[0] === "types" && at.length === 1 && k !== "tank" ? [] : [[...at, k], ...paths((v as Json)[k], [...at, k])])));

/** Opens all there is to open, and gives all that was to be read on the way. */
function through(text: string): string {
  const seen = new Set<string>(), g = glance(text), box = (e: unknown) => { const b = e as El; b.clientHeight = 5000; b.scrollTop = 0; (b as unknown as { onscroll(): void }).onscroll(); seen.add(b.textContent); };
  if (g) seen.add((page["line"]({ name: "m", state: "ready", glance: g }) as unknown as El[]).map((e) => e.textContent).join(" "));
  const s = tell(readLog(text)), v = new MatchView(s), { turns, orders, units, time } = { turns: v["turns"], orders: v["orders"], units: v["units"], time: v["time"] };
  for (const r of [turns["rows"], orders["rows"], units["rows"]]) box(r.box);
  const read = (tab: "Turns" | "Orders" | "Units") => { const b = v["views"][tab].box as unknown as El; seen.add(b.textContent); };
  for (const t of s.turns) { v["show"]("Turns"); turns.open(t, 0); read("Turns"); }
  turns.step(-99); for (const t of turns["items"]) { turns["draw"](t); read("Turns"); }
  for (const o of s.orders) { v["show"]("Orders"); orders.open(o); read("Orders"); }
  orders["unitPick"].value = "huskarl"; orders["unitPick"].oninput!({} as never); read("Orders");
  for (const id of s.units.keys()) { v["unit"](id); box(units["rows"].box); read("Units"); }
  for (const side of [0, 1]) for (const type of s.tallies[side]!.types.keys()) { units["ofType"](side, type); box(units["rows"].box); }
  for (const m of time["marks"]) { v["open"](m); seen.add(m.text); }
  for (const t of [0, 10, s.length]) v["go"](t);
  return [...seen].join("\n");
}
/** What no page may say to a player. */
const RAW = /undefined|NaN|\[object|null|Infinity/;

describe("a log with a fault in it", () => {
  test("the small match has all that a real one has", () => {
    const kinds = (lines: Line[]) => new Set(lines.flatMap((l) => paths(l, [l.e === "command" ? `command ${l.cmd.c}` : l.e]).map((p) => p.filter((k) => !/^\d+$/.test(k)).join(".")).filter((p) => !p.startsWith("match.types"))));
    const mine = kinds(LOG), { rec } = play(14, 12_000, true), real = readLog(new TextDecoder().decode(rec!.log.from())).lines;
    expect(real.length).toBeGreaterThan(1000);
    expect([...kinds(real)].filter((k) => !mine.has(k) && !/\.(slots|fx|fz|site)/.test(k))).toEqual([]);
    expect(through(write(LOG))).not.toMatch(RAW);
  }, 60_000);

  test("whatever field is missing or is something else, all that can be opened opens, and what is good before it stays", () => {
    // an order that nobody could read is shown as the model wrote it, whatever it is
    const wrong: string[] = []; let tried = 0;
    LOG.forEach((line, i) => {
      for (const path of paths(line)) for (const now of [undefined, null, 7, "x", {}, { toString: 1 }]) {
        const lines = JSON.parse(JSON.stringify(LOG)) as Json[], last = path.at(-1)!, holder = path.slice(0, -1).reduce((o, k) => o[k], lines[i]!), name = `${line.e}.${path.join(".")} = ${JSON.stringify(now)}`;
        if (now === undefined) { if (Array.isArray(holder)) holder.splice(Number(last), 1); else delete holder[last]; } else holder[last] = now;
        const text = write(lines); tried++;
        try {
          const said = through(text), got = readLog(text).lines.length;
          if (RAW.test(said) && !name.includes("orders.1.order")) wrong.push(`${name}: says “${said.match(new RegExp(`.{0,30}(${RAW.source}).{0,10}`))![0]}”`);
          if (got !== LOG.length && got !== i && !(/^(tick|e)$/.test(path[0]!) && got > i)) wrong.push(`${name}: ${got} lines, not ${i}`);
        } catch (e) { const why = path[0] === "size" && now === "x" ? notOurs(now) : NOT; if (i || (e as Error).message !== why) wrong.push(`${name}: ${(e as Error).message}`); }
      }
    });
    expect(tried).toBeGreaterThan(1500);
    expect({ faults: wrong.length, some: wrong.filter((_, i) => i % Math.ceil(wrong.length / 25) === 0) }).toEqual({ faults: 0, some: [] });
  }, 60_000);

  test("a line that lacks what the page needs of its kind ends the log there", () => {
    const at = (e: string, c?: string) => LOG.findIndex((l) => l.e === e && (!c || (l.e === "command" && l.cmd.c === c)));
    for (const [i, lost] of [[at("command", "repeat"), "on"], [at("command", "produce"), "count"], [at("lost"), "built"], [at("orders"), "orders"], [at("over"), "winner"], [at("economy"), "sides"], [at("said"), "to"]] as const) {
      const lines = JSON.parse(JSON.stringify(LOG)) as Json[]; delete (lines[i]!.cmd ?? lines[i]!)[lost];
      expect([lost, readLog(write(lines)).lines.length]).toEqual([lost, i]);
    }
  });

  test("a number too large to write down, from a model, ends nothing: the order is shown as refused", () => {
    const digits = "9".repeat(400), sim = new Sim(3, [{ name: "A" }, { name: "B" }]), boss = sim.commander(0)!.id, text = JSON.stringify({ plan: "win", orders: [...["focus", "assist"].map((d) => ({ do: d, who: "commander", what: `#${digits}` })), { do: "produce", who: `#${digits}`, what: "tank" }, { do: "rally", who: `#${digits}`, where: "home" }, { do: "repeat", who: `#${digits}` }, { do: "move", who: `#${boss} #${digits}`, where: `${digits},${digits}` }, { do: "stop", who: `#${digits}` }] });
    const { players } = LOG[0] as Json, rec = new Recorder(sim, { version: "v", seed: 3, wait: false, players }), c = new LlmCommander(sim, 0), unread: Unread[] = [];
    const report = c.report(); rec.report(0, c.turn, report); rec.answer(0, c.turn, { text, ms: 1, inTokens: 1, outTokens: 1, costUsd: null }); c.execute(parseReply(text, unread), unread); rec.orders(0, c.turn, c.outcomes, unread); rec.end("limit");
    const log = new TextDecoder().decode(rec.log.from()), nulls = log.split("\n").filter((l) => /"command".*null/.test(l)), s = tell(readLog(log)), said = through(log);
    expect(nulls.length).toBe(3); expect([s.whole, s.how, s.turns[0]!.asked.map((a) => a.got)]).toEqual([true, "limit", ["refused", "refused", "refused", "refused", "refused", "part", "refused"]]);
    expect(said).not.toMatch(/null|undefined|NaN/); expect(glance(log)!.how).toBe("limit");
    for (const words of ["Attack a unit that does not exist", "Repair or help a unit that does not exist", "Make 1 Huskarl", `focus #${digits} by commander`]) expect(said).toContain(words);
  });

  test("a match that was started with something else than a number as its map or its gap opens", () => {
    const [first, ...rest] = LOG as [Json, ...Line[]], said = through(write([{ ...first, seed: NaN, players: [{ ...first.players[0], gap: NaN }, first.players[1]] }, ...rest]));
    expect(said).not.toMatch(RAW); expect(said).toContain("Map not known"); expect(said).toContain("Effort: low, told to play");
  });

  test("wherever it is cut, it opens as far as it goes", () => {
    const text = write(LOG), first = text.indexOf("\n") + 1;
    for (let i = first; i < text.length; i += 7) { const s = through(text.slice(0, i)); expect(s).not.toMatch(RAW); }
    for (let i = 0; i < first - 1; i += 97) expect(() => through(text.slice(0, i))).toThrow(NOT);
  }, 60_000);

  test("only the log of a match with two players is one", () => {
    const [first, ...rest] = LOG as [Json, ...Line[]], [a, b] = first.players;
    for (const players of [[], [a], [a, b, a], [a, { ...b, name: 5 }], [{ ...a, model: 5 }, b], "ab", null]) {
      const text = write([{ ...first, players }, ...rest]);
      expect(() => tell(readLog(text))).toThrow(NOT); expect(glance(text)).toBeNull();
    }
    for (const text of [write([...rest]), write([{ ...first, types: { tank: null } }]), "", "hello"]) { expect(() => tell(readLog(text))).toThrow(NOT); expect(glance(text)).toBeNull(); }
  });

  test("a line whose time cannot be ends the log, in the list too", () => {
    const at = LOG.findIndex((l) => l.e === "economy") + 1;
    for (const [tick, e] of [[999_999, "camera"], [21, "making"], [3, "finished"]] as const) {
      const text = write([...LOG.slice(0, at), { ...LOG.find((l) => l.e === e)!, tick }, ...LOG.slice(at)]), s = tell(readLog(text));
      expect([tick, s.length, s.whole, glance(text)!.length, glance(text)!.how]).toEqual([tick, 10, false, 10, undefined]);
    }
    // an answer that came after the end has a time of its own
    const late = write([...LOG, { tick: 40, e: "failed", side: 0, turn: 3, why: "late" }, { tick: 30, e: "failed", side: 0, turn: 3, why: "late" }]);
    expect([readLog(late).lines.length, readLog(late).whole, glance(late)!.length]).toEqual([LOG.length + 2, true, 21]);
  });
});
