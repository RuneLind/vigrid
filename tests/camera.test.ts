import { expect, test } from "bun:test";
import { isMouseWheel, readWheel, type WheelLike } from "../src/input/wheel.ts";
import { MIN_DIST, StrategicCamera } from "../src/render/camera.ts";
import { SIZES } from "../src/sim/defs.ts";
import { Rng } from "../src/sim/rng.ts";

const hills = (x: number, z: number) => 30 + 20 * Math.sin(x / 130) + 15 * Math.cos(z / 90);
const cam = () => { const c = new StrategicCamera(hills, SIZES.normal); c.w = 1440; c.h = 860; return c; };
const settle = (c: StrategicCamera, each?: () => void) => { for (let i = 0; i < 90; i++) { c.update(1 / 60); each?.(); } };

test("the ground under the cursor stays under the cursor in every frame of a zoom", () => {
  const rng = new Rng(4);
  for (let n = 0; n < 40; n++) {
    const c = cam();
    c.jump(rng.range(900, 1150), rng.range(900, 1150), rng.range(120, 700));
    const px = rng.range(200, 1240), py = rng.range(150, 720), before = c.pick(px, py);
    c.zoom(rng.range(0.5, 1.8), px, py);
    let worst = 0;
    settle(c, () => { const s = c.project(before.x, before.y, before.z); worst = Math.max(worst, Math.hypot(s.x - px, s.y - py)); });
    expect(worst).toBeLessThan(1.5);
  }
});

test("zoom reaches both ends and never passes them", () => {
  const c = cam();
  for (let i = 0; i < 60; i++) c.zoom(0.8, 700, 400);
  settle(c);
  expect(c.dist).toBeCloseTo(MIN_DIST, 0);
  for (let i = 0; i < 60; i++) c.zoom(1.25, 700, 400);
  settle(c);
  expect(c.dist).toBeCloseTo(SIZES.normal.farthest, 0);
  expect(c.strategic).toBe(1);
  const nw = c.project(0, 0, 0), se = c.project(2048, 0, 2048);
  expect(nw.x).toBeGreaterThan(0); expect(nw.y).toBeGreaterThan(0);
  expect(se.x).toBeLessThan(1440); expect(se.y).toBeLessThan(860);
});

test("pick and project are inverse", () => {
  const c = cam();
  c.jump(1000, 1000, 400);
  const g = c.pick(300, 640), s = c.project(g.x, g.y, g.z);
  expect(Math.hypot(s.x - 300, s.y - 640)).toBeLessThan(1);
});

test("space pulls out to the overview and dives back to the cursor", () => {
  const c = cam();
  c.jump(600, 700, 300);
  c.toggleOverview(720, 430);
  settle(c); settle(c);
  expect(c.dist).toBeGreaterThan(2600);
  const g = c.pick(900, 300);
  c.toggleOverview(900, 300);
  settle(c); settle(c);
  expect(c.dist).toBeLessThan(400);
  expect(Math.hypot(c.x - g.x, c.z - g.z)).toBeLessThan(20);
});

const ev = (o: Partial<WheelLike>): WheelLike => ({ deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, altKey: false, metaKey: false, ...o });
const prefs = { scroll: "pan", zoomSpeed: 1 } as const;

test("touchpad gestures: pinch zooms, two-finger scroll pans", () => {
  const out = readWheel(ev({ ctrlKey: true, deltaY: 6, wheelDeltaY: -18 }), prefs), inn = readWheel(ev({ ctrlKey: true, deltaY: -6, wheelDeltaY: 18 }), prefs);
  expect(out.kind).toBe("zoom"); expect(inn.kind).toBe("zoom");
  if (out.kind === "zoom" && inn.kind === "zoom") { expect(out.factor).toBeGreaterThan(1); expect(out.factor * inn.factor).toBeCloseTo(1, 6); }
  expect(readWheel(ev({ deltaX: 12, deltaY: 40, wheelDeltaY: -120 }), prefs)).toEqual({ kind: "pan", dx: 12, dy: 40 });
  // 40 px of pure vertical touchpad scroll has wheelDeltaY -120, the same as one mouse notch
  expect(readWheel(ev({ deltaY: 40, wheelDeltaY: -120 }), prefs).kind).toBe("pan");
  expect(readWheel(ev({ deltaY: 40, wheelDeltaY: -120, altKey: true }), prefs).kind).toBe("zoom");
  expect(readWheel(ev({ deltaY: 10, wheelDeltaY: -30 }), { scroll: "zoom", zoomSpeed: 1 }).kind).toBe("zoom");
});

test("a pinch step stays small although Chrome labels it like a mouse notch", () => {
  const a = readWheel(ev({ ctrlKey: true, deltaY: -1.5, wheelDeltaY: 120 }), prefs);
  expect(a).toEqual({ kind: "zoom", factor: Math.exp(-0.03) });
});

test("a real mouse wheel zooms", () => {
  expect(isMouseWheel(ev({ deltaY: 4.000244140625, wheelDeltaY: -120 }))).toBe(true); // Chrome on macOS
  expect(isMouseWheel(ev({ deltaY: 100, wheelDeltaY: -120 }))).toBe(true); // Chrome on Windows
  expect(isMouseWheel(ev({ deltaY: 3, deltaMode: 1 }))).toBe(true); // Firefox
  expect(readWheel(ev({ deltaY: 100, wheelDeltaY: -120 }), prefs).kind).toBe("zoom");
});
