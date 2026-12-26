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
  expect(worst.level).toBe("1 plain");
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
  // also when it comes and goes, as when somebody zooms in and out
  for (const [every, slow] of [[20, 10], [60, 20]] as const) {
    const m = machine();
    m.run(300, (t) => triangles(t % every < slow ? 31 : 17));
    expect([every, m.log.length < 24]).toEqual([every, true]);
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

test("a slow step of the match does not cost detail, but a slow card beside it does", () => {
  const every6 = (ms: number) => (i: number) => (i % 6 ? 3 : ms);
  for (const page of [every6(30), every6(60), every6(95), 20, 30, 45]) {
    const m = machine();
    m.run(60, { page });
    expect(m.log).toEqual([]);
  }
  // a page that just makes it does not hide a slow card
  for (const page of [3, 10, 13, 14, 15, 16]) { const m = machine(); m.run(9, { page, card: 30 }); expect([page, m.level < "2", m.run(1, { page, card: 30 }) >= 45]).toEqual([page, true, true]); }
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
  // and it is over when it is over
  m.run(4, { card: 23 });
  expect(m.level).toBe("1.75");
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

test("the last step leaves out the shade in corners", () => {
  const f = new Frame(), steps = (plain: boolean) => { let n = 0; f.look({ dots: 1, plain }); f.draw({ autoClear: true, info: { reset() {} }, setRenderTarget() {}, setClearColor() {}, clear() {}, render() { n++; } } as unknown as WebGLRenderer, new Scene(), new Scene(), new Scene(), new PerspectiveCamera(), 200, 0); return n; };
  f.resize(300, 200, 2);
  expect(steps(false) - steps(true)).toBe(3);
});
