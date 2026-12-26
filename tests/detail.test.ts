import { expect, test } from "bun:test";
import { Detail } from "../src/render/detail.ts";
import { Frame, behind } from "../src/render/frame.ts";

/** What the page and the graphics card need for a frame, in milliseconds. The card needs `card` with all detail on a screen with 2 dots, and `fixed` of it whatever the detail. */
interface Load { page?: number | ((frame: number) => number); card?: number; fixed?: number }
/** A screen that shows a new picture `hz` times a second, or `most` at most. A frame that is not ready waits for the next time. */
const machine = (hz = 60, screen = 2, most = hz) => {
  const d = new Detail(screen), every = 1000 / most, log: { t: number; dots: number; plain: boolean }[] = [];
  let t = 0, dt = every, busy = 0, n = 0, owed = 0;
  const run = (seconds: number, { page = 3, card = 5, fixed = 1 }: Load) => {
    let took = 0, frames = 0;
    for (const end = t + seconds * 1000; t < end; t += dt, frames++) {
      const look = d.frame(dt / 1000, busy / 1000);
      if (look) log.push({ t: Math.round(t / 100) / 10, ...look });
      const { dots, plain } = d.look;
      busy = typeof page === "number" ? page : page(n++);
      // the page starts on the next frame when it is done with this one, and the browser needs a little of its own. The card may still be at work: a picture or two can wait for it, so that it comes out right in the long run
      const need = fixed + (card - fixed) * (dots / 2) ** 2 * (plain ? 0.8 : 1) + owed;
      dt = Math.max(1, Math.ceil((busy + 1) / every), Math.ceil(need / every - 0.5 - 1e-9)) * every; owed = Math.max(0, need - dt);
      took += dt;
    }
    return Math.round((frames * 1000) / took);
  };
  return { d, log, run, get level() { return `${d.look.dots}${d.look.plain ? " plain" : ""}`; } };
};

test("a machine that keeps up keeps all detail, on any screen", () => {
  for (const hz of [50, 60, 75, 120, 144, 165]) for (const screen of [0.8, 1, 1.25, 1.5, 2]) {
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
  for (const [card, level] of [[22, "1.75"], [28, "1.5"], [40, "1.25"], [55, "1"], [90, "1 plain"]] as const) {
    const m = machine();
    m.run(8, { card }); // before it tries more again
    const { level: got } = m, fps = m.run(1.5, { card });
    expect([card, got, fps >= 48]).toEqual([card, level, true]);
  }
  // one that is far behind gets there in fewer steps, also when it is so slow that no detail makes it fast
  for (const card of [90, 400]) { const far = machine(); far.run(9, { card }); expect([card, far.level, far.log.length]).toEqual([card, "1 plain", 3]); }
  // 45 frames a second was never slow enough before
  const m = machine();
  expect(m.run(3.5, { card: 22.2 })).toBeLessThan(47);
  m.run(2, { card: 22.2 });
  expect(m.log.length).toBeGreaterThan(0);
  expect(m.log[0]!.t).toBeLessThan(4.3);
});

test("the detail comes back when the load is gone, a step at a time", () => {
  const m = machine();
  m.run(20, { card: 90 });
  expect(m.level).toBe("1 plain");
  const from = m.log.length;
  m.run(60, { card: 8 });
  expect(m.log.slice(from).map((l) => `${l.dots}${l.plain ? " plain" : ""}`)).toEqual(["1", "1.25", "1.5", "1.75", "2"]);
  m.run(60, { card: 8 });
  expect(m.log.length).toBe(from + 5);
});

test("what turned out to be too much is tried again more and more seldom, but soon after a time when it held", () => {
  const m = machine();
  m.run(1200, { card: 30 });
  const more = m.log.filter((l, i) => i && l.dots > m.log[i - 1]!.dots).map((l) => l.t), gaps = more.slice(1).map((t, i) => t - more[i]!);
  expect(gaps.slice(0, 4).every((g, i) => g > (i ? gaps[i - 1]! * 1.5 : 10))).toBe(true);
  expect(Math.max(...gaps)).toBeLessThan(140);
  expect(more.length).toBeLessThan(16);
  // all of it comes back when the fight is over, and holds. Then a new fight, and it is as quick as at first
  m.run(300, { card: 5 });
  expect(m.level).toBe("2");
  m.run(6, { card: 30 });
  expect(m.level).toBe("1.5");
  m.run(22, { card: 5 });
  expect(m.level).toBe("2");
});

test("a slow step of the match does not cost detail, but a slow card beside it does", () => {
  const every6 = (ms: number) => (i: number) => (i % 6 ? 3 : ms);
  for (const page of [every6(30), every6(60), every6(95), 20, 30, 45]) for (const hz of [60, 120]) {
    const m = machine(hz);
    m.run(60, { page });
    expect([hz, m.log]).toEqual([hz, []]);
  }
  const level = (page: Load["page"], card: number) => { const m = machine(); m.run(9, { page, card }); return m.level; };
  expect([level(every6(30), 55), level(20, 80)]).toEqual(["1", "1.25"]); // where the page takes two frames anyway, the card may too
  // and what was given up comes back also while the steps are slow
  const m = machine();
  m.run(20, { card: 90 });
  m.run(80, { card: 5, page: every6(30) });
  expect(m.level).toBe("2");
});

test("a stop now and then does not cost detail", () => {
  const m = machine(), stop = (seconds: number) => { const look = m.d.frame(seconds, 0.004); if (look) m.log.push({ t: seconds, ...look }); };
  for (let i = 0; i < 40; i++) { m.run(1.5, {}); stop(0.45); } // a picture is loaded
  for (let i = 0; i < 40; i++) { m.run(1.5, {}); stop(600); stop(4); } // the page was hidden
  expect(m.log).toEqual([]);
});

test("detail that does not help is not given up: a browser that shows 30 frames a second, a card with too many triangles", () => {
  const saver = machine(60, 2, 30);
  saver.run(12, {});
  expect([saver.level, saver.log.length > 0]).toEqual(["2", true]);
  const had = saver.log.length;
  saver.run(300, {});
  expect(saver.log.length).toBe(had);
  const triangles = machine();
  triangles.run(15, { card: 34, fixed: 33 });
  expect(triangles.level).toBe("2");
  // slow steps of the match do not make it look faster than it is
  const then = triangles.log.length;
  triangles.run(10, { card: 34, fixed: 33, page: 40 }); triangles.run(10, { card: 34, fixed: 33 });
  expect(triangles.log.length).toBe(then);
  // once it has been faster it is judged as before
  triangles.run(10, {});
  triangles.run(8, { card: 40 });
  expect(triangles.level).toBe("1.25");
});

test("less detail changes the world's picture and not the size of the screen, which the signs are drawn by", () => {
  const f = new Frame(), size = () => { const { width, height, samples } = f["world"]; return { width, height, samples, screen: behind.uScreen.value.toArray(), dots: f["toZ"].uniforms.uDots!.value.toArray() }; };
  f.look({ dots: 2, plain: false }); f.resize(300, 200, 2);
  expect(size()).toEqual({ width: 600, height: 400, samples: 2, screen: [600, 400], dots: [600, 400] });
  f.look({ dots: 1.25, plain: false });
  expect(size()).toEqual({ width: 375, height: 250, samples: 4, screen: [600, 400], dots: [375, 250] });
  f.resize(100, 80, 2); // the window changes, and the detail stays
  expect(size()).toEqual({ width: 125, height: 100, samples: 4, screen: [200, 160], dots: [125, 100] });
});
