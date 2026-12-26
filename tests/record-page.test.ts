import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readLog } from "../src/record/log.ts";
import { lifeOf, tell } from "../src/record/story.ts";
import { DEFS, SIZES } from "../src/sim/defs.ts";
import type { MatchView } from "../src/ui/match.ts";
import { El } from "./page.ts";

const browser = { devicePixelRatio: 1, CSS: { escape: (t: string) => t }, document: { createElement: (t: string) => new El(t) }, ResizeObserver: class { observe() {} } };
beforeAll(() => { Object.assign(globalThis, browser); });
afterAll(() => { for (const k of Object.keys(browser)) delete (globalThis as Record<string, unknown>)[k]; }); // other test files share this process

const model = (name: string) => ({ name, who: "model", model: name, incomeMul: 1 }), PERSON = { name: "You", who: "person", incomeMul: 1 };
const none = { built: 0, lost: 0, killed: 0, metalMade: 0, metalKilled: 0 }, end = (tick: number, stats = [none, none]) => ({ tick, e: "end", ms: 1, how: "over", winner: 0, stats });
/** The page of a match, with lines of its log, which are put in the order of time. */
const open = (players: object[], ...lines: { tick: number }[]) => openOn(undefined, players, ...lines);
/** The same, for a match on a map of this size. */
async function openOn(size: string | undefined, players: object[], ...lines: { tick: number }[]): Promise<MatchView> {
  const { MatchView } = await import("../src/ui/match.ts"), first = { tick: 0, e: "match", format: 1, started: "2026-12-25T10:00:00.000Z", version: "v", seed: 3, ...(size && { size }), wait: false, players, types: DEFS };
  return new MatchView(tell(readLog([first, ...lines.sort((a, b) => a.tick - b.tick)].map((l) => JSON.stringify(l)).join("\n") + "\n")));
}
type Tab = "Turns" | "Orders" | "Units" | "Economy";
const LANES = ["Fjord lost", "Fjord refused", "Ember lost", "Ember refused"];
/** What one does on the page, and what one sees then. */
function hand(v: MatchView, wide = 1400) {
  const time = v["time"], cv = time["cv"] as unknown as El, tabs = v["tabs"] as unknown as Record<Tab, El>, at = (e: unknown, path: string) => (e as El).querySelector(path)?.textContent;
  cv.clientWidth = wide;
  const x = (tick: number) => 100 + 128 + (tick / v.s.length) * (wide - 128 - 8), y = (lane: string) => LANES.indexOf(lane) * 13 + 6;
  const to = (tab: Tab) => tabs[tab].onclick!({});
  /** Points at a moment in a lane, and reads what is said there. */
  const point = (lane: string, tick: number, off = 0) => { cv.onpointermove!({ clientX: x(tick) + off, clientY: y(lane) }); return time["tip"].textContent!; };
  /** A click has whole pixels, and a pointer that moves has parts of them. */
  const click = (lane: string, tick: number, off = 0) => { cv.onclick!({ clientX: Math.floor(x(tick) + off), clientY: y(lane) }); return seen(); };
  /** What the open view shows. */
  const seen = (): string => {
    const tab = (Object.keys(tabs) as Tab[]).find((t) => !v["views"][t].box.hidden)!, box = v["views"][tab].box as unknown as El;
    if (tab === "Turns") return `${tab}: ${v["turns"]["page"].children[0]!.children[0]!.textContent}, order ${at(box, ".asked .on .text") ?? "none"}`;
    if (tab === "Orders") { const row = v["orders"]["list"][v["orders"]["rows"]["chosen"]]; return `${tab}: ${at(box, ".rows .on .time")} ${at(box, ".rows .on .what")} of side ${row?.side}`; }
    return `${tab}: ${at(box, ".rows .on .name")}, ${v["units"]["story"].children[0]!.textContent}`;
  };
  return { point, click, to, seen, now: () => time["now"] };
}

/** Fjord and Ember get a report in the same tick, and their orders are carried out in the same tick too. Each has some that are refused. */
const refused = (what: string, why: string) => ({ order: { do: "build", what, where: "home" }, got: "refused", why });
const answer = (side: number, turn: number, tick: number, orders: object[]) => [{ tick: tick - 5, e: "answer", side, turn, text: "{}", ms: 1, inTokens: 1, outTokens: 1, costUsd: null }, { tick, e: "orders", side, turn, orders }];
const report = (side: number, turn: number, tick: number) => ({ tick, e: "report", side, turn, text: "r" });
const TALK = [
  report(0, 1, 10), report(1, 1, 10), ...answer(0, 1, 40, [{ order: { do: "stop" }, got: "taken" }, refused("castle", "no such type"), refused("tower", "no room")]), ...answer(1, 1, 40, [refused("moat", "no such type")]),
  report(0, 2, 100), report(1, 2, 100), ...answer(1, 2, 140, [refused("gate", "no such type")]), ...answer(0, 2, 142, [refused("wall", "no such type")]),
];
/** Ember's commander (#2) falls, its blast takes three, and what is left of Ember falls with it. Before that, a tank of Ember. */
const start = (id: number, type: string, side: number) => ({ tick: 0, e: "started", id, type, side, x: 100, z: 100, built: 1 });
const lost = (tick: number, id: number, type: string, side: number, by: object, blast = false) => ({ tick, e: "lost", id, type, side, x: 100, z: 100, built: 1, by, ...(blast && { blast }) });
const jarl = { id: 2, type: "commander", side: 1 }, foe = { id: 3, type: "tank", side: 0 };
const UNITS = [start(1, "commander", 0), start(2, "commander", 1), start(3, "tank", 0), start(4, "tank", 0), start(5, "tank", 1), start(6, "solar", 1), start(7, "solar", 1), start(8, "tank", 1)];
const FALL = [lost(150, 5, "tank", 1, foe), lost(900, 2, "commander", 1, foe), lost(900, 4, "tank", 0, jarl, true), lost(900, 3, "tank", 0, jarl, true), lost(900, 6, "solar", 1, jarl, true), lost(900, 7, "solar", 1, jarl, true), { ...start(8, "tank", 1), tick: 900, e: "fell" }, { tick: 900, e: "over", winner: 0 }];

describe("a click on a mark in the line of time opens what its text names", () => {
  const MODELS = [model("claude-haiku-5-5"), model("claude-sonnet-5-6")];

  test("the turn of a refused order, of the right one of two models that got their reports in the same tick", async () => {
    const h = hand(await open(MODELS, ...UNITS, ...TALK, ...FALL, end(950)));
    expect(h.point("Fjord refused", 40)).toBe("0:04 · Fjord was refused “build castle at home”: no such type, and 1 more here");
    expect(h.click("Fjord refused", 40)).toBe("Turns: Turn 1 of Fjord (Haiku 5.5), order build castle at home");
    expect(h.now()).toBe(40); // the line of time stands at the mark, not at the report
    h.point("Ember refused", 40); expect(h.click("Ember refused", 40)).toBe("Turns: Turn 1 of Ember (Sonnet 5.6), order build moat at home");
    h.point("Ember refused", 140); expect(h.click("Ember refused", 140)).toBe("Turns: Turn 2 of Ember (Sonnet 5.6), order build gate at home");
    h.point("Fjord refused", 142); expect(h.click("Fjord refused", 142)).toBe("Turns: Turn 2 of Fjord (Haiku 5.5), order build wall at home");
  });

  test("the row of that order while Orders is open, and also from Units and Economy, which have no orders", async () => {
    const h = hand(await open(MODELS, ...UNITS, ...TALK, ...FALL, end(950)));
    for (const from of ["Orders", "Units", "Economy"] as const) {
      h.to(from); h.point("Fjord refused", 40); expect(h.click("Fjord refused", 40)).toBe("Orders: 0:04 build castle at home of side 0");
      h.to(from); h.point("Ember refused", 40); expect(h.click("Ember refused", 40)).toBe("Orders: 0:04 build moat at home of side 1");
    }
  });

  test("the unit that was lost, of several in a tick with the blast of a commander, whatever view is open", async () => {
    const h = hand(await open(MODELS, ...UNITS, ...TALK, ...FALL, end(950)));
    for (const from of ["Units", "Turns", "Orders", "Economy"] as const) {
      h.to(from); expect(h.point("Ember lost", 900)).toBe("1:30 · Jarl #2 of Ember was lost to Huskarl #3 of Fjord, and 2 more here");
      expect(h.click("Ember lost", 900)).toBe("Units: Jarl #2, Jarl #2 of Ember");
      h.to(from); expect(h.point("Fjord lost", 900)).toBe("1:30 · Huskarl #4 of Fjord was lost to the blast of Jarl #2, and 1 more here");
      expect(h.click("Fjord lost", 900)).toBe("Units: Huskarl #4, Huskarl #4 of Fjord");
      h.to(from); h.point("Ember lost", 150); expect(h.click("Ember lost", 150)).toBe("Units: Huskarl #5, Huskarl #5 of Ember");
    }
  });

  test("of two marks in one pixel, the one that is named, also when the click is a part of a pixel off", async () => {
    // about ten ticks to a pixel, so the two stand 0.3 of a pixel from each other
    const lines = [...UNITS, lost(5003, 5, "tank", 1, foe), lost(5006, 8, "tank", 1, foe), end(12_000)], h = hand(await open(MODELS, ...lines));
    h.to("Units");
    for (const off of [-0.9, -0.5, 0, 0.3, 0.6, 0.9]) {
      const named = /Huskarl #\d/.exec(h.point("Ember lost", 5003, off))![0];
      for (let twice = 0; twice < 2; twice++) expect([off, h.click("Ember lost", 5003, off)]).toEqual([off, `Units: ${named}, ${named} of Ember`]);
    }
    expect([h.point("Ember lost", 5003, 0.0).includes("#5"), h.point("Ember lost", 5006, 0.4).includes("#8")]).toEqual([true, true]);
  });

  test("an order of a person or a script has no turn, so it opens in Orders. So does one from a turn that was cut off", async () => {
    const stop = (tick: number, side: number, more: object = {}) => ({ tick, e: "command", side, cmd: { c: "order", units: [side + 1], order: { t: "attack", target: 99 } }, refused: "no such target", ...more });
    const h = hand(await open([PERSON, MODELS[1]!], ...UNITS, report(1, 1, 10), stop(200, 0), report(1, 2, 300), stop(320, 1, { from: { turn: 2, order: 0 } }), end(400)));
    for (const from of ["Turns", "Orders", "Units", "Economy"] as const) {
      h.to(from); h.point("Fjord refused", 200); expect(h.click("Fjord refused", 200)).toBe("Orders: 0:20 Attack #99 of side 0");
      h.to(from); h.point("Ember refused", 320); expect(h.click("Ember refused", 320)).toBe("Orders: 0:32 Attack #99 of side 1");
    }
  });

  test("a filter that hides it is taken off, and one that does not stays", async () => {
    const v = await open(MODELS, ...UNITS, ...TALK, ...FALL, end(950)), h = hand(v);
    for (const [tab, view] of [["Turns", v["turns"]], ["Orders", v["orders"]]] as const) {
      const { sidePick: pick, count: n } = view as unknown as { sidePick: El; count: El }, count = () => n.textContent;
      h.to(tab); pick.value = "1"; pick.onchange!(); const few = count();
      h.point("Ember refused", 140); expect(h.click("Ember refused", 140)).toContain("build gate at home"); expect([pick.value, count()]).toEqual(["1", few]);
      h.point("Fjord refused", 142); expect(h.click("Fjord refused", 142)).toContain("build wall at home"); expect(pick.value).toBe(""); expect(count()).not.toBe(few);
    }
  });

  test("a second click without moving opens what is under the pointer now, when the page was scrolled in between", async () => {
    const h = hand(await open(MODELS, ...UNITS, ...TALK, ...FALL, end(950)));
    h.point("Ember refused", 140); expect(h.click("Ember refused", 140)).toBe("Turns: Turn 2 of Ember (Sonnet 5.6), order build gate at home");
    expect(h.click("Ember refused", 140)).toBe("Turns: Turn 2 of Ember (Sonnet 5.6), order build gate at home"); // not scrolled
    expect([h.click("Fjord refused", 142), h.now()]).toEqual(["Turns: Turn 2 of Fjord (Haiku 5.5), order build wall at home", 142]);
    h.point("Ember lost", 150); h.click("Ember lost", 150);
    h.click("Fjord lost", 60); expect(h.now()).toBeCloseTo(60, -1); // no mark there, so the moment
    // a finger leaves before its click comes, and moves nothing: two marks three pixels from each other
    const v = await open(MODELS, ...UNITS, lost(5000, 5, "tank", 1, foe), lost(5030, 8, "tank", 1, foe), end(12_000)), f = hand(v), tap = (tick: number) => { (v["time"]["cv"] as unknown as El).onpointerleave!(); return f.click("Ember lost", tick, 0.5); };
    expect([tap(5000), tap(5030)]).toEqual(["Units: Huskarl #5, Huskarl #5 of Ember", "Units: Huskarl #8, Huskarl #8 of Ember"]);
  });

  test("a click after the match was read again opens the turn of the new log, though the pointer has not moved", async () => {
    const lines = [...UNITS, ...TALK, { tick: 950, e: "camera", ms: 9, x: 1, z: 1, dist: 9 }], v = await open(MODELS, ...lines), h = hand(v), { s } = await open(MODELS, ...lines, report(0, 3, 950));
    for (const before of ["named", "opened"]) {
      h.point("Ember refused", 140); if (before === "opened") h.click("Ember refused", 140);
      v.renew(s); expect(h.click("Ember refused", 140)).toBe("Turns: Turn 2 of Ember (Sonnet 5.6), order build gate at home");
      const { items, on, page } = v["turns"] as unknown as { items: object[]; on: object; page: El };
      expect([before, items.includes(on), page.querySelectorAll("button").slice(0, 2).map((b) => b.disabled)]).toEqual([before, true, [false, false]]);
    }
  });

  test("of several filters only those that hide it are taken off", async () => {
    const v = await open(MODELS, ...UNITS, ...TALK, ...FALL, end(950)), h = hand(v), turns = v["turns"] as unknown as Record<"sidePick" | "statePick" | "count", El>, orders = v["orders"] as unknown as Record<"sidePick" | "kindPick" | "unitPick" | "chip" | "count", El>;
    const set = (e: El, to: string) => { e.value = to; (e.onchange ?? (e as unknown as { oninput(): void }).oninput)(); }, moat = () => { h.point("Ember refused", 40); return h.click("Ember refused", 40); };
    const listed = () => [turns.sidePick.value, turns.statePick.value, turns.count.textContent];
    set(turns.sidePick, "1"); set(turns.statePick, "failed"); expect(moat()).toContain("order build moat"); expect(listed()).toEqual(["1", "", "2 turns"]);
    set(turns.sidePick, "0"); set(turns.statePick, "refused"); expect(moat()).toContain("order build moat"); expect(listed()).toEqual(["", "refused", "4 turns"]);

    h.to("Orders");
    const asked = (side: string, kind: string, unit: string) => { set(orders.sidePick, side); set(orders.kindPick, kind); set(orders.unitPick, unit); return [moat(), orders.sidePick.value, orders.kindPick.value, orders.unitPick.value, orders.chip.hidden ? "" : orders.chip.textContent, orders.count.textContent]; }, found = "Orders: 0:04 build moat at home of side 1";
    expect(asked("1", "taken", "")).toEqual([found, "1", "", "", "", "2 orders"]);
    expect(asked("0", "refused", "moat")).toEqual([found, "", "refused", "moat", "", "1 order"]);
    expect(asked("1", "refused", "tank")).toEqual([found, "1", "refused", "", "", "2 orders"]);
    v["orders"].only({ turn: v.s.turns.find((t) => t.side === 1 && t.turn === 1)!, place: 0 }); const chip = orders.chip.textContent!; expect(chip).toContain("Turn 1 of Ember");
    expect(asked("1", "taken", "")).toEqual([found, "1", "", "", chip, "1 order"]);
    v["orders"].only({ turn: v.s.turns.find((t) => t.side === 0 && t.turn === 1)!, place: 1 });
    expect(asked("1", "refused", "")).toEqual([found, "1", "refused", "", "", "2 orders"]);
  });

  test("where there is no mark it goes to the moment, in the view that is open", async () => {
    const h = hand(await open(MODELS, ...UNITS, ...TALK, ...FALL, end(950)));
    expect(h.point("Fjord lost", 60)).toBe("0:06");
    expect(h.click("Fjord lost", 60)).toBe("Turns: Turn 1 of Ember (Sonnet 5.6), order none");
    h.to("Orders"); h.point("Fjord lost", 120); expect(h.click("Fjord lost", 120)).toBe("Orders: 0:14 build gate at home of side 1");
    h.to("Units"); h.point("Fjord lost", 500); expect(h.click("Fjord lost", 500)).toBe("Units: Huskarl #5, Huskarl #5 of Ember");
  });
});

describe("what the graphs of a recorded match say when one does not point at them", () => {
  const economy = (tick: number, killed: number) => ({ tick, e: "economy", sides: [0, 1].map((i) => ({ energyIn: 30, stats: { ...none, metalKilled: i ? killed : 0 } })) });
  const numbers = (v: MatchView) => { const rows = v["graphs"]["rows"]; for (const r of rows) (r.cv as unknown as El).clientWidth = 274; v["graphs"].draw(); return [v["graphs"]["when"].textContent, rows[3]!.now.map((b) => b.textContent)]; };
  test("those of the end, where there is one", async () => { expect(numbers(await open([PERSON, PERSON], economy(20, 140), economy(30, 140), end(35, [none, { ...none, metalKilled: 2640 }])))).toEqual(["at the end", ["0", "2640"]]); });
  test("the last there are, with their time, in a recording that has no end", async () => { expect(numbers(await open([PERSON, PERSON], economy(20, 140), economy(30, 140)))).toEqual(["at 0:02", ["0", "140"]]); });
});

test("the next turn past the edge of the list scrolls it by no more than the row, and a jump to a moment puts it in the middle", async () => {
  const v = await open([model("claude-haiku-5-5"), PERSON], ...Array.from({ length: 60 }, (_, i) => report(0, i + 1, (i + 1) * 100)), end(6100)), box = v["turns"]["rows"].box as unknown as El;
  box.clientHeight = 300; box.scrollTop = 0; // the start and nine turns
  v["turns"].go(900); expect(box.scrollTop).toBe(0);
  v.step(1); expect(box.scrollTop).toBe(30);
  v["turns"].go(4000); expect(box.scrollTop).toBe(40 * 30 - 150 + 15);
});

const HAIKU = "claude-haiku-5-5", texts = (e: unknown, what: string) => (e as El).querySelectorAll(what).map((k) => k.textContent);
describe("the side is said in words, also when the same model plays both", () => {
  const twins = () => open([model(HAIKU), model(HAIKU)], ...UNITS, { tick: 0, e: "brief", side: 0, text: "b" } as { tick: number }, ...TALK, ...FALL, end(950));
  const head = (v: MatchView) => v["turns"]["page"].children[0]!.children[0]!.textContent;
  test("in the heading of a turn and of what a model was told", async () => {
    const v = await twins(), at = (i: number) => { v["turns"]["draw"](v["turns"]["items"][i]); return head(v); };
    expect([0, 1, 2, 3].map(at)).toEqual(["What Fjord (Haiku 5.5) was told at the start", "What Ember (Haiku 5.5) was told at the start", "Turn 1 of Fjord (Haiku 5.5)", "Turn 1 of Ember (Haiku 5.5)"]);
  });
  test("on the chip in Orders", async () => {
    const v = await twins(), chip = (n: number, place?: number) => { v["orders"].only({ turn: v.s.turns[n]!, place }); return v["orders"]["chip"].textContent; };
    expect([chip(0), chip(1, 0)]).toEqual(["Turn 1 of Fjord (Haiku 5.5) ✕", "Turn 1 of Ember (Haiku 5.5), order 1 ✕"]);
  });
  test("in each row of the turns and of the losses", async () => {
    const v = await twins(), rows = (view: "turns" | "units") => { const { box } = v[view]["rows" as "box"] as unknown as { box: HTMLElement }; (box as unknown as El).clientHeight = 400; v[view].shown(); return texts(box, ".house"); };
    expect(rows("turns")).toEqual(["Fjord", "Ember", "Fjord", "Ember", "Fjord", "Ember"]);
    expect(rows("units")).toEqual(["Ember", "Ember", "Fjord", "Fjord", "Ember", "Ember"]);
  });
});

test("what a model was told at the start stands with its tokens and price in the whole match", async () => {
  const say = (side: number, turn: number, tick: number, more: object) => [report(side, turn, tick), { tick: tick + 1, e: "answer", side, turn, text: "{}", ms: 1, inTokens: 1000, outTokens: 20, costUsd: 0.25, ...more }];
  const v = await open([model(HAIKU), model(HAIKU)], ...say(0, 1, 10, {}), ...say(0, 2, 20, { inTokens: 500 }), ...say(1, 1, 10, { costUsd: null }), ...say(1, 2, 20, { inTokens: null, outTokens: null }), end(50));
  const facts = (i: number) => { v["turns"]["draw"](v["turns"]["items"][i]); return texts(v["turns"]["page"], ".facts").at(-1); };
  expect([facts(0), facts(1)]).toEqual(["In the whole match: 1,500 tokens in, 40 out, $0.50", "In the whole match: at least 1,000 tokens in, 20 out, at least $0.25"]);
});
describe("the tokens and price of a model with a failed turn", () => {
  const fail = (more: object) => [report(0, 2, 20), { tick: 30, e: "failed", side: 0, turn: 2, ...more }], GOOD = [report(0, 1, 10), { tick: 11, e: "answer", side: 0, turn: 1, text: "{}", ms: 1, inTokens: 1000, outTokens: 20, costUsd: 0.25 }];
  const told = async (...lines: { tick: number }[]) => { const v = await open([model(HAIKU), PERSON], ...lines, end(50)); v["turns"]["draw"](v["turns"]["items"][0]); return texts(v["turns"]["page"], ".facts").at(-1)!.replace("In the whole match: ", ""); };
  test("are not all known when it was asked and gave up waiting: that may have cost something", async () => {
    for (const late of [{ why: "no answer within 90 s", ms: 90_000 }, { why: "Request timed out.", ms: 90_000, costUsd: null }]) expect([await told(...GOOD, ...fail(late)), await told(...fail(late))]).toEqual(["at least 1,000 tokens in, 20 out, at least $0.25", "tokens not known, price not known"]);
  });
  test("are as they were when the turn never came to the model", async () => {
    for (const away of [fail({ why: "Failed to fetch" }), fail({ why: "gone" }), [{ tick: 30, e: "failed", side: 0, why: "Failed to fetch" }]]) expect([await told(...GOOD, ...away), await told(...away)]).toEqual(["1,000 tokens in, 20 out, $0.25", "no answers"]);
  });
});

describe("an upgrade that was lost midway is not called something in a factory", () => {
  const gone = (id: number, type: string, making: string) => [start(id, type, 1), { ...lost(50, id, type, 1, foe), making: { type: making, built: 0.4 } }];
  // no type is both today, so the last one could not come from a match
  const broken = () => open([PERSON, PERSON], ...UNITS, ...gone(20, "mex", "mex_2"), ...gone(21, "mex", "mex_2"), ...gone(22, "land_factory", "land_factory_2"), ...gone(23, "land_factory", "tank"), ...gone(24, "air_factory", "mex_2"), end(100));
  test("in the table", async () => {
    const table = (await broken())["units"]["table"](1) as unknown as El, row = (type: string) => texts(table.querySelectorAll("tr").find((r) => r.dataset.type === `1 ${type}`), ".to")[0];
    expect([row("mex_2"), row("land_factory_2"), row("tank")]).toEqual(["1 half made in a factory that was destroyed; 2 destroyed during the upgrade to this", "1 destroyed during the upgrade to this", "1 half made in a factory that was destroyed"]);
  });
  test("in the story of the building", async () => {
    const s = (await broken()).s, last = (id: number) => lifeOf(s, id).at(-1)!.text;
    expect([20, 22, 23].map((id) => last(id).replace(/.* in \w+, /, ""))).toEqual(["40% through the upgrade to Deep extractor", "40% through the upgrade to Level 2 land factory", "with Huskarl 40% made"]);
  });
});

test("what fell with its commander is not called destroyed, neither an upgrade nor a unit in a factory", async () => {
  const gone = (id: number, type: string, making: string, e = "lost") => [start(id, type, 1), { ...lost(50, id, type, 1, foe), e, making: { type: making, built: 0.4 } }];
  const v = await open([PERSON, PERSON], ...UNITS, ...gone(20, "mex", "mex_2"), ...gone(21, "mex", "mex_2", "fell"), ...gone(22, "land_factory", "tank"), ...gone(23, "land_factory", "tank", "fell"), ...gone(24, "land_factory", "land_factory_2", "fell"), ...gone(25, "air_factory", "fighter", "fell"), end(100));
  const table = v["units"]["table"](1) as unknown as El, row = (type: string) => table.querySelectorAll("tr").find((r) => r.dataset.type === `1 ${type}`)!, to = (type: string) => texts(row(type), ".to")[0], gones = (type: string) => row(type).children.slice(3, 5).map((c) => c.textContent.split(" ")[0]);
  expect(["mex_2", "tank", "land_factory_2", "fighter"].map(to)).toEqual(["1 destroyed and 1 fell during the upgrade to this", "1 half made in a factory that was destroyed, 1 in one that fell", "1 fell during the upgrade to this", "1 half made in a factory that fell"]);
  expect(["mex", "land_factory", "air_factory"].map(gones)).toEqual([["1", "1"], ["1", "2"], ["", "1"]]); // as many as the words say
});

describe("what was said to a model after its last report", () => {
  const said = (to: number, tick: number, text: string) => ({ tick, e: "said", to, text }), LINES = [said(0, 5, "hello"), report(0, 1, 10), report(1, 1, 10), report(0, 2, 100), report(1, 2, 100), said(0, 420, "too late")];
  const fail = { tick: 430, e: "failed", side: 0, why: "no server" };
  /** What stands as said on each page of Turns: "Start" of a side, or its turn. */
  const pages = (v: MatchView) => Object.fromEntries(v["turns"]["items"].map((t) => { v["turns"]["draw"](t); return ["start" in t ? `Start ${t.side}` : `${t.side} ${t.turn}`, texts(v["turns"]["page"], ".said")]; }).filter(([, s]) => s!.length));
  const models = (...more: { tick: number }[]) => open([model(HAIKU), model(HAIKU)], ...more);

  test("stands with that report, and not with what it was told at the start", async () => {
    const v = await models(...LINES, end(500));
    expect(pages(v)).toEqual({ "0 1": ["Said to it at 0:00: “hello”"], "0 2": ["Said to it at 0:42, after its last report, so it never got it: “too late”"] });
    expect(Object.keys(pages(await models(...LINES, fail, end(500))))).toEqual(["0 1", "0 2"]); // a failure without a report brought it nothing
  });
  test("in a match without an end it may still get it, and then it stands with the report that brought it", async () => {
    const v = await models(...LINES);
    expect(pages(v)["0 2"]).toEqual(["Said to it at 0:42. It had not got it yet, as far as the recording goes: “too late”"]);
    v.renew((await models(...LINES, report(0, 3, 450))).s);
    expect(pages(v)).toEqual({ "0 1": ["Said to it at 0:00: “hello”"], "0 3": ["Said to it at 0:42: “too late”"] });
  });
  test("a model that never got a report has it at the start, in the same words", async () => {
    expect(pages(await models(said(0, 5, "hello"), report(1, 1, 10), end(500)))).toEqual({ "Start 0": ["Said to it at 0:00, but it never got a report, so it never got it: “hello”"] });
  });
});

describe("the economy", () => {
  const FINE = { metal: 512.4, energy: 1000, metalRoom: 1000, energyRoom: 1500, metalIn: 8, energyIn: 30, metalWanted: 5, energyWanted: 20, eff: 1, fromWrecks: 0 }, DARK = { ...FINE, energy: 0, metalWanted: 21.5, energyWanted: 107, eff: 0.281, fromWrecks: 3.5 };
  const note = (tick: number, ...sides: object[]) => ({ tick, e: "economy", sides: sides.map((e) => ({ stats: { ...none, built: tick / 10, metalMade: tick * 10 }, ...e })) });
  const notes = (from: number, to: number, ...sides: object[]) => Array.from({ length: (to - from) / 10 + 1 }, (_, i) => note(from + i * 10, ...sides));
  const LINES = () => [...UNITS, ...notes(10, 590, FINE, FINE), ...notes(600, 3010, DARK, { ...FINE, metal: 1000 }), ...notes(3020, 3090, FINE, FINE), end(3095, [{ ...none, metalMade: 40_000 }, { ...none, metalMade: 1234 }])];
  const see = (v: MatchView) => { const e = v["economy"].box as unknown as El; return { whole: e.querySelectorAll(".sum").map((k) => texts(k, "p")), title: e.querySelector(".when-is")!.textContent, rows: Object.fromEntries(e.querySelectorAll("tr").slice(1).map((r) => r.children.map((c) => c.textContent)).map(([k, ...v]) => [k, v])) }; };

  test("says what each side was short of, for how long and how slow it built, and what came of its metal", async () => {
    expect(see(await open([PERSON, PERSON], ...LINES())).whole).toEqual([
      ["Short of energy for 4:02, first at 1:00. Building ran at 28% at the slowest.", "40,000 metal gathered in all, about 850 of it from wrecks."],
      ["Never short of metal or energy.", "1,234 metal gathered in all.", "The metal store was full for 4:02, and what did not fit was lost."]]);
  });
  test("has both sides next to each other at the moment one has chosen, in any of the ways to choose it", async () => {
    const v = await open([PERSON, PERSON], ...LINES()), h = hand(v), title = () => see(v).title;
    h.to("Units"); h.point("Fjord lost", 1200); h.click("Fjord lost", 1200); // while another view is open
    h.to("Economy"); expect(title()).toBe("At 2:00");
    expect(see(v).rows).toEqual({ "Metal in store": ["512 of 1,000", "1,000 of 1,000"], "Energy in store": ["0 of 1,500", "1,000 of 1,500"], "Metal per second": ["+8.0, 3.5 from wrecks", "+8.0"], "Metal wanted": ["21.5", "5.0"], "Energy per second": ["+30.0", "+30.0"], "Energy wanted": ["107", "20.0"],
      "Building speed": ["28%, out of energy", "100%"], Built: ["120", "120"], Lost: ["0", "0"], Destroyed: ["0", "0"], "Metal gathered": ["12,000", "12,000"] });
    h.point("Fjord lost", 30); h.click("Fjord lost", 30); expect([title(), h.now()]).toEqual(["At 0:03", 30]);
    v.step(1); expect([title(), h.now()]).toEqual(["At 0:08", 80]); v.step(-1); v.step(-1); expect([title(), h.now()]).toEqual(["At 0:00", 0]);
    expect(see(v).rows["Metal in store"]).toEqual(["–", "–"]);
    const cv = v["economy"]["graphs"]["rows"][2]!.cv as unknown as El; v["economy"].draw(); // its lines run from 34 to 6 before the right edge
    cv.onpointermove!({ clientX: 100 + 34 + 234, clientY: 9 }); expect(v["economy"]["graphs"]["rows"].map((r) => r.now.map((b) => b.textContent))).toEqual([["512", "512"], ["1000", "1000"], ["100%", "100%"]]);
    cv.onclick!({}); expect([title(), h.now()]).toEqual(["At 5:09", 3095]); expect(see(v).rows["Metal gathered"]).toEqual(["40,000", "1,234"]);
    v.step(1); expect(h.now()).toBe(3095);
  });
  test("read again: the moment stays, and what is new is there", async () => {
    const v = await open([PERSON, PERSON], ...UNITS, ...notes(10, 100, DARK, FINE)), h = hand(v), more = await open([PERSON, PERSON], ...UNITS, ...notes(10, 200, DARK, FINE));
    h.to("Economy"); h.point("Fjord lost", 70); h.click("Fjord lost", 70); expect(see(v).whole[0]![0]).toContain("for 0:10");
    v.renew(more.s); expect([see(v).title, h.now(), see(v).whole[0]![0], v["economy"]["graphs"]["history"].times.at(-1)]).toEqual(["At 0:07", 70, "Short of energy for 0:20, first at 0:01. Building ran at 28% at the slowest.", 20]);
    h.point("Fjord lost", 160); h.click("Fjord lost", 160); expect(see(v).rows.Built).toEqual(["16", "16"]);
  });
  test("a side whose commander has fallen, and a match that was left at once", async () => {
    const v = await open([PERSON, PERSON], ...UNITS, ...notes(10, 900, FINE, FINE), ...FALL, ...notes(910, 940, FINE, FINE), end(950)), h = hand(v);
    h.to("Economy"); v["go"](945); expect(see(v).title).toBe("At 1:34"); expect(see(v).rows["Metal in store"]).toEqual(["512 of 1,000", "–"]); expect(see(v).rows["Its commander"]).toEqual(["", "fell at 1:30"]);
    v["economy"].draw(); expect(v["economy"]["graphs"]["rows"].map((r) => r.now.map((b) => b.textContent))).toEqual([["512", "–"], ["1000", "–"], ["100%", "–"]]);
    v["go"](890); expect(see(v).rows["Its commander"]).toBeUndefined();
    const left = await open([PERSON, PERSON], end(4)); expect(see(left).whole[0]).toEqual(["The recording has nothing of its metal and energy.", "0 metal gathered in all."]);
  });
});

describe("in a match without an end, what was so as far as the recording goes: it may be paused, cut off or still being played", () => {
  const site = { ...start(9, "solar", 0), tick: 20, built: 0 }, note = { tick: 220, e: "economy", sides: [0, 1].map(() => ({ metal: 1, energy: 9, metalRoom: 9, energyRoom: 9, metalIn: 1, energyIn: 1, metalWanted: 0, energyWanted: 0, eff: 1, fromWrecks: 0, stats: { ...none, metalMade: 50 } })) };
  const see = async (...last: object[]) => {
    const v = await open([model(HAIKU), PERSON], start(1, "commander", 0), start(2, "commander", 1), site, { tick: 30, e: "finished", id: 3, type: "tank", side: 0, x: 1, z: 1 } as { tick: number }, report(0, 1, 50), note, ...(last as { tick: number }[]));
    const units = v["units"], box = units["rows"].box as unknown as El, story = (id: number) => { units.open(id); box.clientHeight = 400; v["show"]("Units"); const row = box.children[0]!.children.find((r) => r.querySelector(".name")!.textContent.endsWith(`#${id}`))!; return [row.querySelector(".what")!.textContent, texts(units["story"], ".quiet")]; };
    v["turns"]["draw"](v["turns"]["items"][0]);
    return { units: [1, 3, 9].map(story), sums: texts(v["economy"]["sums"].children[1], "p"), told: texts(v["turns"]["page"], ".facts").at(-1), totals: texts(units["tables"], "p")[0] };
  };
  test("of units and sites, in the list and in the story, of the economy, the totals and the tokens", async () => {
    expect(await see()).toEqual({
      units: [["still standing at 0:22", ["Still standing at 0:22, as far as the recording goes."]], ["still standing at 0:22", ["Still standing at 0:22, as far as the recording goes."]], ["not finished at 0:22", ["Not finished at 0:22, as far as the recording goes."]]],
      sums: ["Never short of metal or energy up to 0:22.", "50 metal gathered up to 0:22."], told: "Up to 0:22: no answers", totals: "Counted up to 0:22, as far as the recording goes. The small numbers are metal, as much of it as was built.",
    });
  });
  test("and in one with an end, the end", async () => {
    const v = await open([PERSON, PERSON], start(1, "commander", 0), start(6, "solar", 1), site, end(225)); // a building can be there from the start too
    expect([6, 9].map((id) => v["units"]["stood"](v.s.units.get(id)!))).toEqual(["stood to the end", "never finished"]);
    expect(await see(end(225, [none, { ...none, metalMade: 50 }]))).toEqual({ units: [["stood to the end", []], ["stood to the end", []], ["never finished", []]], sums: ["Never short of metal or energy.", "50 metal gathered in all."], told: "In the whole match: no answers", totals: expect.stringContaining("The end screen said") });
  });
});

describe("a turn whose answer was not used", () => {
  const said = (text: string) => ({ tick: 60, e: "answer", side: 0, turn: 1, text, ms: 1, inTokens: 1, outTokens: 1, costUsd: null }), UNUSED = { tick: 70, e: "unused", side: 0, turn: 1, why: "the match ended first" };
  const see = async (...lines: object[]) => { const v = await open([model(HAIKU), PERSON], report(0, 1, 50), ...(lines as { tick: number }[])), asked = (v["turns"].box as unknown as El).querySelector(".asked")!; return { v, head: texts(asked, "h4")[0], rows: asked.querySelectorAll("li").map((r) => r.children.map((c) => c.textContent).filter(Boolean)), says: texts(asked, "p") }; };
  const FOCUS = JSON.stringify({ plan: "win", orders: [{ do: "focus", who: ["#3", "#4"], what: "#1", where: null }, { do: "produce", who: "#47", what: "tank", count: 4, queue: true }, { do: { a: 1 } }, "attack!"] });
  test("lists its orders as the model wrote them, never given, and why", async () => {
    const { v, ...page } = await see(said(`Here: ${FOCUS}`), UNUSED, end(80));
    expect(page).toEqual({ head: "Its orders were never given: the match ended first", rows: [["1", "focus #1 by #3,#4", "Not given"], ["2", "produce 4 tank by #47, after what it has to do", "Not given"], ["3", '{"do":{"a":1}}', "Not given"], ["4", "attack!", "Not given"]], says: [] });
    expect([v.s.orders.length, v["time"]["marks"].length, v.s.turns[0]!.asked.length]).toEqual([0, 0, 0]); // nobody refused them
    v["turns"]["statePick"].value = "refused"; (v["turns"]["statePick"] as unknown as El).onchange!(); expect(v["turns"]["count"].textContent).toBe("0 turns");
  });
  test("says so also when the answer cannot be read, and that there were none when there were none", async () => {
    for (const text of ["I would rather not", '{"plan": 3, "orders": {"do": "stop"}}', "{]}"]) expect((await see(said(text), UNUSED, end(80))).says).toEqual(["If there were orders in it, they were never given: the match ended first."]);
    for (const text of ['{"plan":"wait","orders":[]}', '{"plan":"wait"}']) expect((await see(said(text), UNUSED, end(80))).says).toEqual(["It gave no orders."]);
  });
  test("is not mixed up with a failed turn, one without a report, one still thinking and one cut off before its orders", async () => {
    const failed = { tick: 60, e: "failed", side: 0, turn: 1, why: "too slow", text: FOCUS };
    expect((await see(failed, end(80))).says).toEqual(["Nothing was ordered."]); expect((await see({ tick: 70, e: "failed", side: 0, why: "no conversation" }, end(80))).says).toEqual(["Nothing was ordered."]); expect((await see()).says).toEqual(["Nothing was ordered."]);
    const cut = await see(said(FOCUS)); expect([cut.says, cut.rows]).toEqual([["They had not been carried out yet, as far as the recording goes."], []]);
  });
});

test("a loss and the story of a unit name the sector where it was, on a map of each size", async () => {
  for (const { name, world } of Object.values(SIZES)) {
    const at = { x: world / 2 + 10, z: world - 10 }, v = await openOn(name, [PERSON, PERSON], Object.assign(start(5, "tank", 1), at), Object.assign(lost(150, 5, "tank", 1, foe), at), end(200)); v["units"].open(5);
    expect([name, v["units"]["story"].children[1]!.textContent]).toEqual([name, "Lost to Huskarl #3 of Fjord at 0:15 in I16"]);
    expect([name, ...lifeOf(v.s, 5).map((e) => e.text)]).toEqual([name, "Was there from the start in I16", "Lost to Huskarl #3 of Fjord in I16"]);
  }
});
