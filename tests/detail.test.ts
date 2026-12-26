import { expect, test } from "bun:test";
import { PerspectiveCamera, Scene, type WebGLRenderer } from "three";
import { Detail } from "../src/render/detail.ts";
import { Frame, behind } from "../src/render/frame.ts";
import { Rng } from "../src/sim/rng.ts";

/** What the page and the graphics card need for a frame, in milliseconds. The card needs `card` with all detail on a screen with 2 dots, and `fixed` of it whatever the detail. */
interface Load { page?: number | ((frame: number) => number); card?: number; fixed?: number }
/**
 * A screen that shows a new picture `hz` times a second at most. The card begins on a picture when the page is done with
 * it and the one before is ready, and one picture may wait for it while the page works on the next.
 */
const machine = (hz = 60, screen = 2, detail?: { dots: number; plain: boolean }) => {
  const d = new Detail(screen), log: { t: number; at: string }[] = [], name = ({ dots, plain }: { dots: number; plain: boolean }) => `${dots}${plain ? " plain" : ""}`;
  let every = 1000 / hz, t = 0, before = 0, busy = 0, ready = 0, n = 0;
  return {
    d, log,
    get level() { return name(d.look); },
    /** the picture is moved to another screen, or the browser begins to save power */
    screen(hz: number) { every = 1000 / hz; },
    /** @returns frames a second */
    run(seconds: number, load: Load | ((t: number) => Load)): number {
      const start = t;
      let frames = 0;
      for (; t < start + seconds * 1000; frames++) {
        const { page = 3, card = 5, fixed = 1 } = typeof load === "function" ? load((t - start) / 1000) : load, look = detail ? null : d.frame((t - before) / 1000, busy / 1000);
        if (look) log.push({ t: Math.round(t / 100) / 10, at: name(look) });
        before = t; busy = typeof page === "number" ? page : page(n++);
        const { dots, plain } = detail ?? d.look, done = t + busy + 0.5, waits = Math.max(done, ready);
        ready = waits + fixed + (card - fixed) * (dots / 2) ** 2 * (plain ? 0.8 : 1);
        t = Math.max(t + every, Math.ceil(waits / every - 1e-6) * every);
      }
      return (frames * 1000) / (t - start);
    },
  };
};
/** Frames a second with that detail and no other. */
const pace = (hz: number, load: Load, dots: number, plain = false) => { const m = machine(hz, 2, { dots, plain }); m.run(2, load); return m.run(10, load); };
/** The level it has most of the time in the next 40 seconds: now and then it tries another for a second. */
const mostly = (m: ReturnType<typeof machine>, load: Load) => { const at = new Map<string, number>(); for (let i = 0; i < 40; i++) { m.run(1, load); at.set(m.level, (at.get(m.level) ?? 0) + 1); } return [...at].sort((a, b) => b[1] - a[1])[0]![0]; };
/** Whether all detail comes back within so many seconds. */
const back = (m: ReturnType<typeof machine>, load: Load, seconds: number) => { m.run(seconds, load); return mostly(m, load) === "2"; };
const HEAVY = { card: 90 }, SCREENS = [48, 50, 52, 60, 75, 120, 144];
/** So slow because of the triangles, whatever the detail. */
const triangles = (ms: number) => ({ card: ms + 1, fixed: ms });

test("a machine that keeps up keeps all detail, on any screen", () => {
  for (const hz of SCREENS) for (const screen of [0.8, 1, 1.25, 1.5, 2]) {
    const m = machine(hz, screen);
    m.run(60, {});
    expect([hz, screen, m.log]).toEqual([hz, screen, []]);
  }
  // 60 a second is enough, also on a screen that can show more and has done so
  const m = machine(144);
  m.run(10, {}); m.run(20, { card: 15 });
  expect(m.log).toEqual([]);
});

test("a slow graphics card gives up as much as it must, soon, and no more", () => {
  for (const [card, level] of [[23, "1.75"], [30, "1.5"], [40, "1.25"], [55, "1"], [92, "1 plain"], [600, "1 plain"]] as const) {
    const m = machine();
    m.run(9, { card }); // before it tries more again
    expect([card, m.level, m.log.length <= 2]).toEqual([card, level, true]);
    if (card < 100) expect([card, m.run(1, { card }) >= 45]).toEqual([card, true]);
  }
  // two seconds for a frame: nothing makes that quick, but it must notice
  const worst = machine();
  worst.run(20, { card: 2000 });
  expect(mostly(worst, { card: 2000 })).toBe("1 plain");
  const soon = machine();
  soon.run(9, { card: 2000 });
  expect(soon.level).not.toBe("2"); // two frames tell enough
  // 45 frames a second was never slow enough before
  const m = machine();
  m.run(4.3, { card: 22.2 });
  expect(m.level).toBe("1.75");
});

test("all detail comes back when the load is gone, whatever the screen and however long it was there", () => {
  for (const hz of SCREENS) for (const seconds of [9, 20, 60, 300]) {
    const m = machine(hz);
    m.run(seconds, HEAVY);
    expect([hz, seconds, m.level === "2", back(m, {}, 90)]).toEqual([hz, seconds, false, true]);
  }
  // after a short fight it is soon there, and one step at a time
  const m = machine();
  m.run(9, HEAVY);
  const from = m.log.length;
  m.run(36, {});
  expect(m.log.slice(from).map((l) => l.at)).toEqual(["1", "1.25", "1.5", "1.75", "2"]);
});

test("detail comes back also when it is still slow, for a reason that less detail does not help", () => {
  const held = machine(), saver = machine(), born = machine(30), moved = machine();
  held.run(20, HEAVY); saver.run(20, HEAVY); born.run(20, { card: 60 }); moved.run(20, { card: 40 });
  saver.screen(30); moved.screen(50);
  expect([held, saver, born, moved].map((m) => m.level)).not.toContain("2");
  expect([back(held, triangles(33), 70), back(saver, {}, 70), back(born, {}, 70), back(moved, {}, 50)]).toEqual([true, true, true, true]);
  // what more has cost before does not count against it under another load
  for (const card of [25, 27, 29]) { const m = machine(); m.run(300, { fixed: 22, card }); m.run(20, HEAVY); expect([card, back(m, { fixed: 33, card: 35 }, 300)]).toEqual([card, true]); }
  // each step that costs next to nothing is right, however often another was not
  { const m = machine(); m.run(20, HEAVY); expect(back(m, { page: 6, fixed: 24, card: 26 }, 60)).toBe(true); }
  // what steps have cost is forgotten when less detail has helped after them, though not enough
  { const m = machine(); m.run(300, { fixed: 30, card: 33 }); m.run(20, { fixed: 40, card: 90 }); m.run(30, { fixed: 33, card: 34 }); expect(m.level).toBe("2"); }
  // on the edge of what is quick enough, a hair's breadth is no help either
  for (const hz of [48, 50, 52, 60]) for (let ms = 20; ms < 21.6; ms += 0.1) { const m = machine(hz); m.run(20, HEAVY); expect([hz, ms, back(m, { card: ms, fixed: ms }, 260)]).toEqual([hz, ms, true]); }
});

test("less detail that does not help is taken back, and is tried more and more seldom", () => {
  for (const [hz, load] of [[30, {}], [60, triangles(33)], [120, triangles(26)]] as const) {
    const m = machine(hz);
    m.run(12, load);
    expect([hz, m.level, m.log.length > 1]).toEqual([hz, "2", true]);
    m.run(600, load);
    // after the first time each try is one second at the last step
    const down = m.log.filter((l) => l.at === "1 plain").map((l) => l.t), low = m.log.reduce((all, l, i) => all + (l.at === "2" ? 0 : (m.log[i + 1]?.t ?? l.t) - l.t), 0);
    expect([hz, down.length < 9, low < 18]).toEqual([hz, true, true]);
    expect(down.slice(2).every((t, i) => t - down[i + 1]! > (down[i + 1]! - down[i]!) * 1.3 || t - down[i + 1]! > 230)).toBe(true);
    // a load that less detail does help with is seen at once
    m.run(3, { card: 90 });
    expect([hz, m.level === "2"]).toEqual([hz, false]);
  }
  // however long it was so: four minutes at most, for a load that takes about as long. And once it has helped, it is quick again
  const long = machine();
  long.run(3000, triangles(33)); long.run(245, { card: 35 });
  expect(mostly(long, { card: 35 })).toBe("1.5");
  long.run(60, {}); long.run(5, { card: 35 });
  expect(long.level).toBe("1.5");
  // half a minute without it is enough to try at once, also when less has never helped
  const rested = machine();
  rested.run(3000, triangles(33)); rested.run(60, {}); rested.run(8, { card: 35 });
  expect(rested.run(2, { card: 35 })).toBeGreaterThan(45);
  // nor does it wait those minutes once a heavier load has shown that it helps
  const again = machine();
  again.run(3000, triangles(33)); again.run(20, HEAVY); again.run(60, {});
  expect(again.level).toBe("2");
  again.run(5, { card: 30 });
  expect(again.level).toBe("1.5");
  // and it has forgotten which loads it could not help, so it goes no further down than it must
  const both = machine();
  both.run(600, triangles(33)); both.run(600, triangles(60)); both.run(20, HEAVY); both.run(60, {});
  const from = both.log.length;
  both.run(5, { card: 45 });
  expect(both.log.slice(from).map((l) => l.at)).not.toContain("1 plain");
  // also when it comes and goes, as when somebody zooms in and out
  for (const [every, slow] of [[20, 10], [60, 20]] as const) {
    const m = machine();
    m.run(300, (t) => triangles(t % every < slow ? 31 : 17));
    expect([every, m.log.length < 24]).toEqual([every, true]);
  }
  for (const [every, slow] of [[20, 10], [30, 10], [60, 20]] as const) {
    const m = machine(), load = (t: number) => triangles(t % every < slow ? 31 : 17);
    m.run(300, load);
    const n = m.log.length;
    m.run(600, load);
    expect([every, m.log.length - n < 24]).toEqual([every, true]);
  }
});

test("more detail that costs too much is taken back, and is tried more and more seldom, but soon after a time when it held", () => {
  const m = machine();
  m.run(600, { card: 30 });
  const more = m.log.filter((l) => l.at === "1.75").map((l) => l.t), gaps = more.slice(1).map((t, i) => t - more[i]!), low = m.log.filter((l) => l.at === "1.5").map((l) => l.t);
  expect(gaps.slice(0, 3).every((g, i) => g > (i ? gaps[i - 1]! * 1.4 : 6))).toBe(true);
  expect([Math.max(...gaps) < 70, more.length < 15, more.every((t) => low.some((l) => l > t && l < t + 1.7))]).toEqual([true, true, true]);
  // what has been all right for a moment has not held: a load that comes for 6 seconds in every 20
  const waves = machine();
  waves.run(600, (t) => ({ card: t % 20 < 6 ? 30 : 5 }));
  expect(waves.log.length).toBeLessThan(45);
  // the fight is over, and then there is a new one: it is as quick as at first
  m.run(120, {});
  expect(m.level).toBe("2");
  m.run(5, { card: 30 });
  expect(m.level).toBe("1.5");
  m.run(20, {});
  expect(m.level).toBe("2");
});

test("a machine that is slow whatever the detail comes to rest, and tries something else less than three times a minute", () => {
  for (const [fixed, card] of [[22, 33], [20, 30], [25, 31], [30, 40], [28, 42]] as const) for (const hz of [60, 144]) {
    const m = machine(hz);
    m.run(600, { fixed, card });
    const n = m.log.length;
    m.run(1800, { fixed, card });
    expect([fixed, card, hz, m.log.length - n < 80]).toEqual([fixed, card, hz, true]);
  }
  // and it does rest: the tries are short, and do not move it
  for (const [hz, load] of [[60, { fixed: 25, card: 31 }], [60, { fixed: 22, card: 33 }], [144, { fixed: 30, card: 40 }], [90, { page: 10.8, fixed: 42.76, card: 66.9 }]] as const) {
    const m = machine(hz), at = new Map<string, number>();
    m.run(900, load);
    for (let i = 0; i < 3600; i++) { m.run(1, load); at.set(m.level, (at.get(m.level) ?? 0) + 1); }
    const own = [...at].sort((a, b) => b[1] - a[1])[0]!;
    expect([hz, load, own[1] > 3240, own[0] === "1 plain" || (at.get("1 plain") ?? 0) < 108]).toEqual([hz, load, true, true]);
  }
  // also where some of the steps are just quick enough, and others just not
  for (const [hz, load] of [[52, { page: 9, fixed: 20, card: 22 }], [50, { page: 7, fixed: 20, card: 25 }], [52, { page: 6, fixed: 18, card: 31 }]] as const) {
    const m = machine(hz);
    m.run(300, load);
    const n = m.log.length;
    m.run(600, load);
    expect([hz, load, m.log.length - n < 36]).toEqual([hz, load, true]);
  }
});

test("a new load is seen for what it is, whatever the one before has taught", () => {
  for (let k = 0; k < 20; k++) {
    // less detail helps with it, and there was a quiet minute before
    const slow = machine();
    slow.run(600 + 13 * k, { fixed: 28, card: 42 }); slow.run(60, {}); slow.run(15, { card: 40 });
    expect([k, slow.run(3, { card: 40 }) >= 45]).toEqual([k, true]);
    // detail costs nothing under it
    const free = machine();
    free.run(600 + 13 * k, { fixed: 25, card: 31 });
    expect([k, back(free, { fixed: 26, card: 26.3 }, 110)]).toEqual([k, true]);
  }
  // it lies between two that less detail did not help, and is far from both
  for (const [first, second] of [[60, 25], [25, 60]] as const) for (let k = 0; k < 20; k++) for (const card of [35, 40, 45]) {
    const m = machine();
    m.run(600, triangles(first)); m.run(600 + 0.05 * k, triangles(second)); m.run(4, { card });
    expect([first, k, card, m.run(3, { card }) >= 45]).toEqual([first, k, card, true]);
  }
  // it is a little longer than one that was a little longer than one that less detail did not help
  for (let k = 0; k < 20; k++) {
    const m = machine();
    m.run(600, triangles(30)); m.run(600 + 0.05 * k, triangles(33)); m.run(4, { card: 36 });
    expect([k, m.run(3, { card: 36 }) >= 45]).toEqual([k, true]);
  }
  // but two that take turns are not new each time
  const turns = machine();
  turns.run(120, (t) => triangles(t % 9 < 5 ? 40 : 27));
  const n = turns.log.length;
  turns.run(600, (t) => triangles(t % 9 < 5 ? 40 : 27));
  expect(turns.log.length - n).toBeLessThan(30);
  // also when less detail helps with one of them. How often depends on when each comes, so many pairs are taken together
  let changes = 0, pairs = 0;
  for (const ms of [28, 36, 48]) for (const [fixed, card] of [[24, 34], [28, 42], [40, 60], [25, 50]] as const) for (const seconds of [6, 9, 12, 15, 20, 30]) {
    const m = machine(), load = (t: number) => (t % (2 * seconds) < seconds ? triangles(ms) : { fixed, card });
    m.run(300, load);
    const n = m.log.length;
    m.run(600, load);
    changes += m.log.length - n; pairs++;
  }
  expect(changes / pairs).toBeLessThan(31);
});

test("the end of a slow load is not taken for a new one", () => {
  for (const load of [triangles(33), triangles(40), { fixed: 42, card: 72 }]) for (let k = 0; k < 40; k++) {
    const m = machine();
    m.run(600 + 0.13 * k, load);
    const from = m.log.length, was = parseFloat(m.level);
    m.run(20, {});
    expect([load, k, m.log.slice(from).filter((l) => parseFloat(l.at) < was || l.at === "1 plain")]).toEqual([load, k, []]);
  }
});

test("frames that are not all alike do not make the detail go up and down", () => {
  const rng = new Rng(5), uneven = (load: { fixed?: number; card: number }) => () => { const by = () => rng.range(0.8, 1.2); return { page: 4 * by() + (rng.range(0, 1) < 0.005 ? 50 : 0), fixed: load.fixed, card: Math.max(load.fixed ?? 1, load.card * by()) }; };
  for (const [load, most] of [[{ card: 10 }, 0], [{ card: 17 }, 0], [{ card: 21 }, 20], [{ card: 40 }, 20], [{ fixed: 22, card: 33 }, 20], [{ fixed: 32, card: 38 }, 20]] as const) for (const hz of [60, 144]) {
    const m = machine(hz);
    m.run(300, uneven(load));
    const n = m.log.length;
    m.run(300, uneven(load));
    expect([load, hz, m.log.length - n, m.log.length - n <= most]).toEqual([load, hz, m.log.length - n, true]);
  }
});

test("a slow step of the match does not cost detail, but a slow card beside it does", () => {
  const every6 = (ms: number) => (i: number) => (i % 6 ? 3 : ms);
  for (const page of [every6(30), every6(60), every6(95), 20, 30, 45]) {
    const m = machine();
    m.run(60, { page });
    expect(m.log).toEqual([]);
  }
  // a page that just makes it does not hide a slow card
  for (const page of [3, 10, 13, 14, 15, 16]) { const m = machine(); m.run(9, { page, card: 30 }); expect([page, m.level < "2", m.run(1, { page, card: 30 }) >= 45]).toEqual([page, true, true]); }
  // nor does one that takes long now and then, on a screen that could show more
  for (const [hz, every, long, card] of [[144, 4, 20, 40], [144, 2, 20, 26], [120, 6, 40, 40]] as const) { const m = machine(hz), load = { page: (i: number) => (i % every ? 3 : long), card }; m.run(60, load); expect([hz, every, m.run(30, load) >= 45]).toEqual([hz, every, true]); }
  // where the page takes two frames anyway, the card may too, and no more
  const m = machine(), slower = machine();
  m.run(60, { page: 20, card: 30 }); slower.run(9, { page: 31, card: 45 });
  expect([m.log, slower.level < "2", slower.run(1, { page: 31, card: 45 }) > 28]).toEqual([[], true, true]);
});

test("a stop now and then does not cost detail, but a card that is always that slow does", () => {
  const m = machine(), stop = (seconds: number) => { const look = m.d.frame(seconds, 0.004); if (look) m.log.push({ t: seconds, at: "stop" }); };
  for (let i = 0; i < 40; i++) { m.run(1.5, {}); stop(0.45); } // a picture is loaded
  for (let i = 0; i < 40; i++) { m.run(1.5, {}); stop(600); } // the page was hidden
  expect(m.log).toEqual([]);
  // the change itself may take some long frames
  const changing = machine();
  for (let i = 0; i < 1000 && changing.level === "2"; i++) changing.run(0.01, { card: 40 });
  for (let i = 0; i < 3; i++) changing.d.frame(0.13, 0.004);
  changing.run(3, { card: 40 });
  expect(changing.log.map((l) => l.at)).toEqual(["1.25"]);
  // and it is over when it is over
  m.run(4, { card: 23 });
  expect(m.level).toBe("1.75");
});

test("what happens while nobody sees the page does not count", () => {
  // some browsers draw a hidden page after 1 second, 2, 4 and so on, and others once a second
  const doubling = [1, 2, 4, 8, 16, 32], away = (m: ReturnType<typeof machine>, waits: number[]) => { for (const s of waits) { const look = m.d.frame(s, 0.004, false); if (look) m.log.push({ t: s, at: "away" }); } };
  for (const waits of [doubling, doubling.slice(0, 3), Array<number>(300).fill(1)]) {
    const m = machine();
    for (let i = 0; i < 5; i++) { m.run(8.3, {}); away(m, waits); }
    m.run(20, {});
    expect([waits.length, m.log]).toEqual([waits.length, []]);
    // and it has learned nothing wrong
    m.run(3, HEAVY);
    expect([waits.length, m.level]).not.toEqual([waits.length, "2"]);
    // nor forgotten what it knew
    const known = machine();
    known.run(600, triangles(33));
    const n = known.log.length;
    away(known, waits); known.run(10, triangles(33));
    expect([waits.length, known.log.length]).toEqual([waits.length, n]);
  }
});

test("whatever has happened, a steady load ends with no less detail than it must", () => {
  const rng = new Rng(4), any = (a: number, b: number) => rng.range(a, b), load = (): Load => { const fixed = any(0, 1) < 0.3 ? any(1, 30) : 1; return { page: any(3, 11), fixed, card: Math.max(fixed, any(5, 5 + any(0, 120))) }; };
  for (let k = 0; k < 1500; k++) {
    const hz = SCREENS[Math.floor(any(0, SCREENS.length))]!, m = machine(hz), last = load(), was: Load[] = [];
    for (let i = 0; i < 6; i++) { was.push(load()); m.run(any(2, 17), was[i]!); }
    m.run(260, last);
    const level = mostly(m, last), now = pace(hz, last, parseFloat(level), level.includes("plain")), all = pace(hz, last, 2), least = pace(hz, last, 1, true), told = JSON.stringify({ k, hz, last, level, now, all, least });
    if (now < 44 && least > now * 1.25) throw new Error(`slow for nothing: ${told}`);
    // less detail has to be of use: it makes a slow machine quick enough, or clearly quicker
    if (level !== "2" && (all > 49 || (all > least * 0.93 && now < all * 1.01))) throw new Error(`less detail for nothing: ${told}`);
    const n = m.log.length;
    m.run(300, last);
    if (m.log.length - n > 20) throw new Error(`${m.log.length - n} changes in five minutes: ${told}`);
  }
}, 30_000);

test("less detail changes the world's picture and not the size of the screen, which the signs are drawn by", () => {
  const f = new Frame(), size = () => { const { width, height, samples } = f["world"]; return { width, height, samples, screen: behind.uScreen.value.toArray(), dots: f["toZ"].uniforms.uDots!.value.toArray() }; };
  f.look({ dots: 2, plain: false }); f.resize(300, 200, 2);
  expect(size()).toEqual({ width: 600, height: 400, samples: 2, screen: [600, 400], dots: [600, 400] });
  f.look({ dots: 1.25, plain: false });
  expect(size()).toEqual({ width: 375, height: 250, samples: 4, screen: [600, 400], dots: [375, 250] });
  f.resize(100, 80, 2); // the window changes, and the detail stays
  expect(size()).toEqual({ width: 125, height: 100, samples: 4, screen: [200, 160], dots: [125, 100] });
});

test("with one dot for each pixel, each pixel is as far away as its own dot and has nothing of those beside it, however exactly the graphics card divides", () => {
  const [, at, beside] = /vec2 p = (.*?), f = fract\(p\); ivec2 i = ivec2\(p\), o = ivec2\((.*?)\);/.exec(new Frame()["toZ"].fragmentShader)!, { floor, trunc, ceil } = Math;
  /** the dots that are looked up along one side for the pixel in this place, and how much the second of them counts. off: how far the graphics card is off, which may be 2.5 of the smallest steps between its numbers */
  const read = new Function("c", "uDots", "uView", "off", "floor", "ceil", "step", "vec2", `const p = ${at!.replace("gl_FragCoord.xy*uDots/uView", "((c + .5)*uDots/uView*(1 + off))")}, f = p - floor(p); return [p, f, ${beside}];`), step = (a: number, v: number) => +(v >= a), vec2 = (v: number) => v;
  const wrong: string[] = [], look = (c: number, dots: number, view: number, off: number) => { const [p, f, o] = read(c, dots, view, off, floor, ceil, step, vec2) as [number, number, number]; return { first: trunc(p), second: trunc(p) + o, share: f }; };
  for (const off of [-3e-7, 0, 3e-7]) for (const view of [300, 757, 1440, 1512, 1923, 2560, 3840]) {
    for (let c = 0; c < view; c++) { const { first, second } = look(c, view, view, off); if (first !== c || second !== c) wrong.push(`${view}, ${off}: ${c} is ${first} and ${second}`); }
    for (const more of [1.25, 1.5, 1.75, 2, 3]) for (let c = 0; c < view; c++) { // in between two dots it is both
      const dots = floor(view * more), { first, second, share } = look(c, dots, view, off), p = ((c + 0.5) * dots) / view - 0.5, k = p - floor(p);
      if (Math.abs(first + share - p) > 0.01 || (k > 0.02 && k < 0.98 && second !== first + 1)) wrong.push(`${view} times ${more}, ${off}: ${p} is ${first} and ${second}`);
    }
  }
  expect([wrong.length, wrong.slice(0, 3)]).toEqual([0, []]);
});

test("the last step leaves out the shade in corners", () => {
  const f = new Frame(), steps = (plain: boolean) => { let n = 0; f.look({ dots: 1, plain }); f.draw({ autoClear: true, info: { reset() {} }, setRenderTarget() {}, setClearColor() {}, clear() {}, render() { n++; } } as unknown as WebGLRenderer, new Scene(), new Scene(), new Scene(), new PerspectiveCamera(), 200, 0); return n; };
  f.resize(300, 200, 2);
  expect(steps(false) - steps(true)).toBe(3);
});
