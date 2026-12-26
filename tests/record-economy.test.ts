import { describe, expect, test } from "bun:test";
import { play } from "../scripts/check-recording.ts";
import { readLog, type Line } from "../src/record/log.ts";
import { momentOf, tell, type Story } from "../src/record/story.ts";
import { DEFS } from "../src/sim/defs.ts";
import { shortOf } from "../src/sim/short.ts";

const PERSON = { name: "You", who: "person", incomeMul: 1 }, HEAD = { tick: 0, e: "match", format: 1, started: "2026-12-25T10:00:00.000Z", version: "v", seed: 3, wait: false, players: [PERSON, PERSON], types: DEFS };
const stats = (metalMade = 0) => ({ built: 1, lost: 2, killed: 3, metalMade, metalKilled: 0 });
/** Nothing is short, half the metal store is full, and all of energy's. */
const FINE = { metal: 500, energy: 1000, metalRoom: 1000, energyRoom: 1000, metalIn: 8, energyIn: 30, metalWanted: 5, energyWanted: 20, eff: 1, fromWrecks: 0 };
const DARK = { ...FINE, energy: 0, metalWanted: 20, energyWanted: 100, eff: 0.3 }, POOR = { ...FINE, metal: 0, metalWanted: 40, eff: 0.2 };
const note = (tick: number, a: object, b: object = FINE) => ({ tick, e: "economy", sides: [a, b].map((e, i) => ({ stats: stats(tick * (i + 1)), ...e })) });
const read = (...lines: object[]) => readLog([HEAD, ...lines].map((l) => JSON.stringify(l)).join("\n") + "\n"), of = (...lines: object[]): Story => tell(read(...lines));
const end = (tick: number, how = "left", made = 999) => ({ tick, e: "end", ms: 1, how, stats: [stats(made), stats(made * 2)] });
const fall = (tick: number, winner = 1) => [{ tick, e: "lost", id: 1, type: "commander", side: 0, x: 0, z: 0, built: 1 }, { tick, e: "over", winner }];

describe("short of metal or energy", () => {
  test("is what the panel of a match says: from 92% speed and down, and of what lasts the shortest", () => {
    const p = { metal: 100, energy: 100, useM: 10, useE: 10, eff: 0.5 };
    expect([shortOf({ ...p, eff: 0.93 }), shortOf({ ...p, eff: 0.921 }), shortOf({ ...p, eff: 0.92 }) !== undefined]).toEqual([undefined, undefined, true]);
    expect([shortOf({ ...p, energy: 99 }), shortOf({ ...p, metal: 99 }), shortOf({ ...p, useE: 11 }), shortOf({ ...p, energy: 0, useM: 0, metal: 0.5 })]).toEqual(["energy", "metal", "energy", "energy"]);
  });

  test("how long, since when and how slow, for each of the two and each side", () => {
    const { sides } = of(note(10, FINE), note(20, DARK, POOR), note(30, { ...DARK, eff: 0.28 }), note(40, FINE), note(50, POOR), note(60, { ...DARK, eff: 0.92 }), note(70, { ...DARK, eff: 0.93 }), end(75)).economy;
    expect(sides[0]!.short).toEqual([{ of: "energy", ticks: 30, first: 20, slowest: 0.28 }, { of: "metal", ticks: 10, first: 50, slowest: 0.2 }]); // the longest is first
    expect(sides[1]!.short).toEqual([{ of: "metal", ticks: 10, first: 20, slowest: 0.2 }]);
    expect(sides.map((s) => s.noted)).toEqual([70, 70]);
  });
});

test("metal: all that was gathered, about how much came from wrecks, and how long the store was full", () => {
  const { sides } = of(note(10, { ...FINE, fromWrecks: 2.5 }), note(20, { ...FINE, fromWrecks: 4, metal: 1000 }), note(30, { ...FINE, metal: 1100, metalRoom: 1100 }), note(40, { ...FINE, metal: 1000, metalRoom: 1100 }), end(45, "left", 77)).economy;
  expect(sides.map((s) => [s.made, s.wrecks, s.full])).toEqual([[77, 6.5, 20], [154, 0, 0]]);
  expect(of(note(10, FINE), note(20, FINE)).economy.sides.map((s) => s.made)).toEqual([20, 40]); // no end: the last there is
});

describe("when the commander of a side has fallen, the log repeats its last numbers", () => {
  const s = of(note(10, { ...DARK, fromWrecks: 5 }), note(20, { ...DARK, fromWrecks: 5 }), ...fall(24), note(30, { ...DARK, fromWrecks: 5 }, { ...POOR }), note(40, { ...DARK, fromWrecks: 5 }), end(47, "over"));
  test("they are not counted, and those of the winner are", () => {
    expect(s.economy.sides[0]).toMatchObject({ noted: 20, wrecks: 10, short: [{ of: "energy", ticks: 20, first: 10 }], fell: 24 });
    expect(s.economy.sides[1]).toMatchObject({ noted: 40, short: [{ of: "metal", ticks: 10, first: 30 }], fell: undefined });
  });
  test("its graphs stop there, and those of the winner go on to the end", () => {
    expect(s.economy.graphs).toEqual({ times: [1, 2, 3, 4, 4.7], ended: true, values: [[[500, 500, NaN, NaN, NaN], [500, 500, 0, 500, 500]], [[0, 0, NaN, NaN, NaN], Array(5).fill(1000)], [[30, 30, NaN, NaN, NaN], [100, 100, 20, 100, 100]]] });
  });
  test("at a moment after that it has only its counts", () => {
    expect(momentOf(s, 24)[0]).toMatchObject({ now: { energy: 0 }, short: "energy", stats: { metalMade: 20 } });
    expect(momentOf(s, 25)[0]).toEqual({ fell: 24, now: undefined, short: undefined, stats: stats(20) });
    expect(momentOf(s, 47)).toMatchObject([{ fell: 24, stats: { metalMade: 999 } }, { now: { metal: 500 }, stats: { metalMade: 1998 } }]);
  });
  test("both, when nobody won", () => { const all = of(note(10, DARK, POOR), ...fall(12, -1), note(20, DARK, POOR), end(23, "over")).economy; expect(all.sides.map((e) => [e.noted, e.short[0]!.ticks, e.fell])).toEqual([[10, 10, 12], [10, 10, 12]]); });
});

test("a moment has the numbers that were last written down before it, and those of the end at the end", () => {
  const s = of(note(10, DARK), note(20, POOR), note(30, FINE), end(34));
  expect([9, 10, 19, 20, 33].map((t) => { const [a] = momentOf(s, t); return [a!.now?.eff, a!.short, a!.stats?.metalMade]; })).toEqual([[undefined, undefined, undefined], [0.3, "energy", 10], [0.3, "energy", 10], [0.2, "metal", 20], [1, undefined, 30]]);
  expect(momentOf(s, 34).map((m) => m.stats!.metalMade)).toEqual([999, 1998]);
  expect(momentOf(of(note(10, DARK), note(20, POOR)), 20)[0]!.stats!.metalMade).toBe(20); // no end
});

describe("a log that does not have it all", () => {
  test("left in its first second: nothing was noted, and only the end has counts", () => {
    const s = of(end(7, "left", 1));
    expect(s.economy.sides[0]).toEqual({ noted: 0, short: [], full: 0, wrecks: 0, made: 1, fell: undefined }); expect(s.economy.graphs.times).toEqual([]);
    expect(momentOf(s, 3)[0]).toEqual({ fell: undefined, now: undefined, short: undefined, stats: undefined }); expect(momentOf(s, 7)[0]!.stats).toEqual(stats(1));
    expect(of().economy.sides[0]).toMatchObject({ noted: 0, made: undefined });
  });
  test("an economy that lacks some of its numbers says nothing but its counts", () => {
    for (const lack of Object.keys(FINE).filter((k) => k !== "energyIn")) {
      const s = of(note(10, { ...DARK, [lack]: undefined }), end(12));
      expect([lack, s.economy.sides[0]!.noted, s.economy.sides[1]!.noted, momentOf(s, 10)[0]!.now, momentOf(s, 10)[0]!.stats!.metalMade, s.economy.graphs.values[2]]).toEqual([lack, 0, 10, undefined, 10, [[NaN, NaN], [100, 100]]]);
    }
  });
  test("one whose numbers are no numbers ends the log there", () => {
    for (const k of Object.keys(FINE)) expect([k, read(note(10, FINE), note(20, { ...FINE, [k]: "a lot" }), note(30, FINE)).lines.length]).toEqual([k, 2]);
  });
});

/** The same again from the lines alone, one second at a time and without the code of the page. */
function byHand(lines: Line[], side: number) {
  const over = lines.find((l) => l.e === "over"), out = { metal: 0, energy: 0, wrecks: 0, full: 0, slowest: 1 };
  for (const l of lines) if (l.e === "economy" && (!over || l.tick <= over.tick || over.winner === side)) {
    const { eff, metal, energy, metalWanted, energyWanted, metalRoom, fromWrecks } = l.sides[side]!;
    if (eff <= 0.92) { out[energy * Math.max(1, metalWanted) < metal * Math.max(1, energyWanted) ? "energy" : "metal"] += 10; out.slowest = Math.min(out.slowest, eff); }
    out.wrecks += fromWrecks; if (metal === metalRoom) out.full += 10;
  }
  return out;
}
// on normal maps where both sides had won back metal from wrecks by then
for (const seed of [13, 11]) test(`map ${seed}: the numbers are those of the match, at every tick of it, and those one counts by hand`, () => {
  const truth = [0, 1].map(() => ({ metal: 0, energy: 0, wrecks: 0, full: 0, slowest: 1 })), notes: Record<string, unknown>[][] = [];
  const { sim, rec } = play(seed, 9000, true, (m) => { if (m.tick) m.players.forEach((p, i) => {
    if (m.tick % 10 === 0) (notes[m.tick / 10] ??= [])[i] = { metal: p.metal, energy: p.energy, metalRoom: p.capM, energyRoom: p.capE, metalIn: p.incM, energyIn: p.incE, metalWanted: p.useM, energyWanted: p.useE, eff: p.eff, fromWrecks: p.wreckM };
    if (!p.alive) return;
    const t = truth[i]!, out = shortOf(p); if (out) { t[out]++; t.slowest = Math.min(t.slowest, p.eff); }
    t.wrecks += p.wreckM / 10; if (p.metal >= p.capM) t.full++;
  }); }), { lines } = readLog(new TextDecoder().decode(rec!.log.from())), s = tell({ lines, whole: true });
  s.economy.sides.forEach((e, i) => {
    const t = truth[i]!, ticks = (of: string) => e.short.find((x) => x.of === of)?.ticks ?? 0, slowest = Math.min(1, ...e.short.map((x) => x.slowest));
    expect({ metal: ticks("metal"), energy: ticks("energy"), wrecks: e.wrecks, full: e.full, slowest }).toEqual(byHand(lines, i));
    // a sample a second is near what was so at every tick. How near is up to the match, so there is room for one that a new balance has changed
    for (const of of ["metal", "energy"] as const) expect(Math.abs(ticks(of) - t[of])).toBeLessThan(120);
    expect(Math.abs(e.full - t.full)).toBeLessThan(40); expect(Math.abs(slowest - t.slowest)).toBeLessThan(0.1);
    expect(Math.abs(e.wrecks - t.wrecks)).toBeLessThan(20 + t.wrecks * 0.05); expect(Math.abs(e.made! - sim.players[i]!.stats.metalMade)).toBeLessThan(0.06);
    expect(t.wrecks).toBeGreaterThan(10); expect(t.metal).toBeGreaterThan(100); // there was something to count
  });
  for (let sec = 1; sec < notes.length; sec += 7) momentOf(s, sec * 10 + 3).forEach((m, i) => { if (m.now) for (const [k, v] of Object.entries(notes[sec]![i]!)) if (Math.abs((m.now as unknown as Record<string, number>)[k]! - (v as number)) > 0.051) throw new Error(`${k} of side ${i} at ${sec} s is ${(m.now as unknown as Record<string, number>)[k]}, and not ${v}`); });
}, 60_000);
