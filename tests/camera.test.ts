import { describe, expect, test } from "bun:test";
import { isMouseWheel, readWheel, type WheelLike } from "../src/input/wheel.ts";
import { MIN_DIST, StrategicCamera, tiltAt } from "../src/render/camera.ts";
import { SIZES, type SizeName } from "../src/sim/defs.ts";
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

test("from a mountain one zooms to a valley under the cursor too, however far away it is", () => { for (const round of [0, 90]) {
  const c = new StrategicCamera((_, z) => (z > 980 ? 300 : 0), SIZES.normal); c.w = 1440; c.h = 860; c.jump(1000, 1000, 100); c.orbit(round, 0); settle(c); expect(c.free > 0).toBe(round > 0); // and so does one who has only turned the view
  const g = c.pick(720, 5), { at } = c.pose; expect([g.y, Math.hypot(g.x - at.x, g.z - at.z) > 5 * c.dist]).toEqual([0, true]);
  c.zoom(0.8, 720, 5); settle(c); const s = c.project(g.x, g.y, g.z); expect(Math.hypot(s.x - 720, s.y - 5)).toBeLessThan(1.5);
} });

test("a flight to the edge of the map goes straight there, stops as near as the window lets it, and goes on when that gets narrower", () => {
  const c = cam(), near = (w: number) => { const to = cam(); to.w = w; to.jump(-40, 2100, 300); return [to.x, to.z].map((v) => expect.closeTo(v, 6)); };
  c.jump(1000, 1000, 300); c.flyTo(-40, 2100); c.update(1 / 60); const k = (1 - Math.exp(-16 / 60)) / 2; expect(c.x).toBeCloseTo(1000 - 1040 * k, 9); expect(c.z).toBeCloseTo(1000 + 1100 * k, 9); // Space may well give a place outside the map, from far away
  settle(c); settle(c); expect([c.x, c.z]).toEqual(near(1440)); c.w = 700; settle(c); settle(c); expect([c.x, c.z]).toEqual(near(700)); expect(c.x).toBeLessThan(100);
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

test.each(Object.keys(SIZES) as SizeName[])("on a %s map one sees all of it from farthest away, gets to each corner of it, and comes back from there", (name) => {
  const { world, farthest, overview } = SIZES[name], asked: number[] = [], c = new StrategicCamera((x, z) => { asked.push(x, z); return 0; }, SIZES[name]); c.w = 1440; c.h = 860; expect([c.x, c.z, c.dist, c.goal]).toEqual([world / 2, world / 2, farthest, farthest]);
  for (const go of [() => c.jump(9, 9, 1e6), () => c.flyTo(9, 9, 1e6), () => c.zoom(1e6, 700, 400)]) { c.jump(300, 300, 300); go(); expect(c.goal).toBe(farthest); }
  c.jump(300, 300, 300); c.toggleOverview(700, 400); settle(c); settle(c);
  expect(Math.hypot(c.x - world / 2, c.z - world / 2)).toBeLessThan(1.5); expect(c.dist).toBeCloseTo(farthest, 0);
  for (const [k, far] of [[0.99, false], [1.01, true]] as const) { c.jump(world / 2, world / 2, overview * k); expect(c.overview).toBe(far); }
  c.jump(0, 0, 300); const { x, z } = c; expect([x < 250, z < 150]).toEqual([true, true]);
  c.jump(1e6, 1e6, 300); expect(world - c.x).toBeCloseTo(x, 6); expect(world - c.z).toBeCloseTo(z, 6);
  for (const [px, py, side] of [[1439, 5, "x"], [700, 859, "z"]] as const) { asked.length = 0; expect([c.pick(px, py)[side] > world, Math.max(...asked)]).toEqual([true, world]); } // past the edge the land goes on as high as it ends
});

describe("the angle, for one who watches", () => {
  const RAD = Math.PI / 180, turned = (x: number, y: number, at: [number, number, number] = [1000, 1000, 400]) => { const c = cam(); c.jump(...at); c.orbit(x, y); settle(c); settle(c); return c; };
  /** how far the eye is over the land right under it */
  const room = (c: StrategicCamera) => { const { at } = c.pose; return at.y - hills(at.x, at.z); };

  test("as long as nobody changes it, the camera stands where it always has", () => {
    const c = cam(), rng = new Rng(9);
    for (let i = 0; i < 300; i++) {
      const what = rng.range(0, 4);
      if (what < 1) c.zoom(rng.range(0.6, 1.7), rng.range(0, 1440), rng.range(0, 860)); else if (what < 2) c.pan(rng.range(-300, 300), rng.range(-300, 300)); else if (what < 2.2) c.toggleOverview(700, 400); else if (what < 2.4) c.flyTo(rng.range(0, 2048), rng.range(0, 2048), rng.range(80, 2000));
      c.update(1 / 60);
      const { at, f, r } = c.pose, t = tiltAt(c.dist);
      expect([c.free, c.bounds(20).free, r.x, r.y, r.z, at.x - c.x, f.x]).toEqual([0, undefined, 1, 0, 0, 0, 0]);
      expect([c.tilt, at.y - c.y, at.z - c.z]).toEqual([t, expect.closeTo(Math.sin(t) * c.dist, 6), expect.closeTo(Math.cos(t) * c.dist, 6)]);
    }
  });

  test("a pointer that moves to the right goes round, and one that moves down gets up, with the same place in the middle", () => {
    const c = cam(); c.jump(1000, 1000, 400);
    const middle = c.pick(720, 430), beside = { x: 1000, z: 1080 }, was = c.project(beside.x, hills(beside.x, beside.z), beside.z), { tilt } = c;
    c.orbit(120, 0); settle(c); settle(c);
    expect(c.free).toBeGreaterThan(0.9); expect(Math.hypot(c.pick(720, 430).x - middle.x, c.pick(720, 430).z - middle.z)).toBeLessThan(3);
    expect(c.project(beside.x, hills(beside.x, beside.z), beside.z).x).toBeGreaterThan(was.x + 40); // what is near follows the pointer
    expect(c.tilt).toBeCloseTo(tilt, 3); c.orbit(0, -60); settle(c); expect(c.tilt).toBeLessThan(tilt - 0.15); c.orbit(0, 90); settle(c); settle(c); expect(c.tilt).toBeGreaterThan(tilt + 0.05);
    c.orbit(0, 1e4); settle(c); settle(c); expect(c.tilt).toBeLessThan(90 * RAD); expect(c.tilt).toBeGreaterThan(88 * RAD);
    c.orbit(0, -1e4); settle(c); settle(c); expect(c.tilt).toBeGreaterThan(5 * RAD); expect(room(c)).toBeGreaterThan(6.5); // never into the ground
  });

  test("what one does with the map goes by what one sees, from any angle", () => {
    const rng = new Rng(3);
    for (let n = 0; n < 30; n++) {
      const c = turned(rng.range(-900, 900), rng.range(-150, 60)), px = rng.range(200, 1240), py = rng.range(400, 820), g = c.pick(px, py), s = c.project(g.x, g.y, g.z);
      expect(Math.hypot(s.x - px, s.y - py)).toBeLessThan(2.5);
      const { x, z } = c; c.pan(0, -50); const dx = c.x - x, dz = c.z - z, { f } = c.pose; expect((dx * f.x + dz * f.z) / Math.hypot(dx, dz) / Math.hypot(f.x, f.z)).toBeCloseTo(1, 6); // up is away
      c.pan(0, 50); c.pan(70, 0); expect(c.project(x, c.y, z).x).toBeLessThan(720 - 60); // and right is right
    }
  });

  test("the land goes up and down with the pointer, but from a low angle no more than two and a half times as far as to the side", () => {
    for (const up of [60, -60, -110, -1e4]) {
      const c = turned(200, up), { x, y, z } = c, side = 40 * c.unitsPerPixel, low = Math.sin(c.tilt) < 0.4, was = c.project(x, y, z).y; c.pan(0, -40);
      const far = Math.hypot(c.x - x, c.z - z); expect([up, low]).toEqual([up, up === -1e4]);
      if (low) expect(far / side).toBeCloseTo(2.5, 6); else { expect(far / side).toBeCloseTo(1 / Math.sin(c.tilt), 6); expect(Math.abs(c.project(x, y, z).y - was - 40)).toBeLessThan(5); }
    }
  });

  test("a zoom keeps what is under the cursor there, and in the sky or far away it keeps the middle", () => {
    for (const up of [-80, 0]) for (const factor of [0.6, 1.5]) { // also when the view is only turned, and gets steeper or less steep with the distance
      const c = turned(300, up), g = c.pick(900, 600); let worst = 0;
      c.zoom(factor, 900, 600); settle(c, () => { const s = c.project(g.x, g.y, g.z); worst = Math.max(worst, Math.hypot(s.x - 900, s.y - 600)); });
      expect(worst).toBeLessThan(1.5);
    }
    for (const [px, py] of [[720, 2], [100, 40], [undefined, undefined]] as const) {
      const low = turned(300, -1000), { x, z, dist } = low; low.zoom(0.7, px, py); settle(low); expect(low.dist).toBeCloseTo(dist * 0.7, 0); expect(Math.hypot(low.x - x, low.z - z)).toBeLessThan(0.01);
    }
  });

  /** the first land on the line of sight through a pixel, found by small steps. null: there is none on the map */
  const seen = (c: StrategicCamera, px: number, py: number) => {
    const { at, f, r, u } = c.pose, t = Math.tan(22.5 * RAD), a = ((px / c.w) * 2 - 1) * t * (c.w / c.h), b = (1 - (py / c.h) * 2) * t, d = { x: f.x + r.x * a + u.x * b, y: f.y + r.y * a + u.y * b, z: f.z + r.z * a + u.z * b };
    for (let k = 0; k < 6000; k += 0.5) { const p = { x: at.x + d.x * k, y: at.y + d.y * k, z: at.z + d.z * k }; if (p.x < 0 || p.z < 0 || p.x > 2048 || p.z > 2048) return null; if (p.y < hills(p.x, p.z)) return p; }
    return null;
  };

  test("from a low angle one points at the nearest hill, and not at what it hides", () => {
    const rng = new Rng(11), wrong: string[] = []; let hidden = 0, checked = 0, off = 0;
    for (let n = 0; n < 60; n++) {
      const c = turned(rng.range(-900, 900), -1e4, [rng.range(700, 1300), rng.range(700, 1300), rng.range(90, 700)]), px = rng.range(0, 1440), py = rng.range(200, 860), g = seen(c, px, py); if (!g) continue;
      const got = c.pick(px, py), d = Math.hypot(got.x - g.x, got.z - g.z), far = Math.hypot(g.x - c.pose.at.x, g.z - c.pose.at.z); checked++;
      if (d > 1 + far * 0.02) wrong.push(`${d.toFixed(0)} beside, ${far.toFixed(0)} away`); off = Math.max(off, Math.abs(got.y - hills(got.x, got.z)));
      const { f, at } = c.pose; if (g.y < hills(g.x + f.x * 200, g.z + f.z * 200) || at.y < 60) hidden++;
    }
    expect(checked).toBeGreaterThan(40); expect(hidden).toBeGreaterThan(10);
    expect(wrong).toEqual([]); expect(off).toBe(0);
    // it looks west along the ground: first over a thin ridge, then out of a hill that it has come into in this very moment
    for (const [from, to, high, x] of [[1080, 1096, 60, 1096], [1150, 1400, 200, 1000]] as const) {
      let there = false; const c = new StrategicCamera((x) => (there && x > from && x < to ? high : 0), SIZES.normal); c.w = 1440; c.h = 860; c.jump(1000, 1000, 300); c.orbit(-Math.PI / 2 / 0.0052, -1e4); settle(c); settle(c);
      there = true; const g = c.pick(720, 430); expect([x, Math.abs(g.x - x) < 9, Math.abs(g.z - 1000) < 1]).toEqual([x, true, true]);
    }
  });

  /** Land with steep hills that has no edge, so that nothing keeps the view from going where it wants to. */
  const steep = (x: number, z: number) => 70 + 40 * Math.sin(x / 90) * Math.cos(z / 80) + 25 * Math.sin(z / 37 + x / 61), endless = { ...SIZES.normal, world: 1e5 };
  /** @param tilt pixels up from the lowest angle */
  const over = (land: (x: number, z: number) => number, dist: number, turn: number, tilt: number, x = 5e4, z = 5e4) => { const c = new StrategicCamera(land, endless); c.w = 1440; c.h = 860; c.jump(x, z, dist); c.orbit(turn, -1e4); if (tilt) c.orbit(0, tilt); settle(c); settle(c); return c; };
  const N = (c: StrategicCamera) => c.straighten(), lower = (c: StrategicCamera) => c.orbit(0, -70);
  /** the ways of zooming with the pointer on one place. by: the factor in each frame. from: how far away, least and most. first: what one does just before. up: from the lowest angle, least and most. horizon: on a place about as high as the eye */
  const WAYS: Record<string, { by(i: number): number; from?: [number, number]; first?(c: StrategicCamera): void; up?: [number, number]; dt?: number; horizon?: boolean; during?(c: StrategicCamera, i: number): void }> = {
    in: { by: (i) => (i < 40 ? 0.95 : 1) }, out: { by: (i) => (i < 40 ? 1.04 : 1) }, "in by one notch": { by: (i) => (i ? 1 : 0.8) }, "out by one notch": { by: (i) => (i ? 1 : 1.25) },
    "in, out and in": { by: (i) => (i < 20 || (i > 39 && i < 60) ? 0.95 : i < 40 ? 1 / 0.95 : 1) }, "out, in and out": { by: (i) => (i < 20 || (i > 39 && i < 60) ? 1 / 0.95 : i < 40 ? 0.95 : 1) },
    "in, and later out": { by: (i) => (i < 20 ? 0.95 : i > 149 && i < 170 ? 1 / 0.95 : 1) }, "out to far away, as low as one gets": { by: (i) => (i < 50 ? 1.05 : 1), from: [120, 500], up: [0, 0] }, "in from far away, as low as one gets": { by: (i) => (i < 50 ? 0.95 : 1), from: [1300, 2600], up: [0, 0] },
    "in from far away, with a low angle set from near": { by: (i) => (i < 50 ? 0.95 : 1), from: [120, 300], up: [0, 40], first: (c) => { c.zoom(8); settle(c); settle(c); } },
    "in, with few frames": { by: (i) => (i < 6 ? 0.8 : 1), dt: 0.1 }, "out, with few frames": { by: (i) => (i < 6 ? 1.25 : 1), dt: 0.1 },
    "in, while the view turns": { by: (i) => (i < 40 ? 0.95 : 1), first: (c) => c.orbit(90, 0) }, "in, while it goes down": { by: (i) => (i < 40 ? 0.95 : 1), first: lower }, "out, while it goes down": { by: (i) => (i < 40 ? 1.04 : 1), first: lower },
    "in, after N": { by: (i) => (i < 40 ? 0.95 : 1), first: N }, "out, after N": { by: (i) => (i < 40 ? 1.04 : 1), first: N },
    "in by one notch, while the view turns": { by: (i) => (i ? 1 : 0.9), first: (c) => c.orbit(250, 0) }, "in by one notch, while it goes down": { by: (i) => (i ? 1 : 0.9), first: lower }, "in by one notch, after N": { by: (i) => (i ? 1 : 0.9), first: N },
    "in, to the horizon": { by: (i) => (i < 40 ? 0.95 : 1), up: [0, 0], horizon: true }, "out, from the horizon": { by: (i) => (i < 40 ? 1.04 : 1), up: [0, 0], horizon: true },
    "in, and the window gets narrower and lower after it": { by: (i) => (i < 30 ? 0.95 : 1), during: (c, i) => { if (i === 32) { c.w = 900; c.h = 600; } } },
  };
  const LAND = [["hills", hills], ["steep hills", steep], ["flat", () => 40]] as const;

  test.each(Object.keys(WAYS))("zoom %s: the place under the pointer stays there, and the eye goes straight to it or away from it, over the land", (name) => {
    const { by, from = [120, 900], first, up = [0, 200], dt = 1 / 60, horizon, during } = WAYS[name]!, rng = new Rng(21), t = Math.tan(22.5 * RAD);
    let slid = 0, back = 0, least = Infinity, jolt = 0, off = 0, after = 0, lifted = 0, n = 0;
    for (const [, land] of LAND) for (let k = 0; k < 60; k++) {
      const c = over(land, Math.exp(rng.range(Math.log(from[0]), Math.log(from[1]))), rng.range(-600, 600), rng.range(...up), rng.range(4e4, 6e4), rng.range(4e4, 6e4)), px = rng.range(60, 1380), sinks = rng.range(-0.06, 0.09), py = horizon ? (1 - (Math.sin(c.tilt) - sinks) / Math.cos(c.tilt) / t) * 430 : rng.range(60, 840); if (first) { first(c); c.update(1 / 60); }
      const place = c.pick(px, py), high = (1 - (py / 860) * 2) * t, side = ((px / 1440) * 2 - 1) * t * (1440 / 860); if (Math.hypot(place.x - c.pose.at.x, place.z - c.pose.at.z) > c.dist * 3.9) continue; n++;
      let was = c.pose.at; let went = null as { x: number; y: number; z: number } | null, level = Math.sin(c.tilt) - high * Math.cos(c.tilt) - 1e-3; if (name.includes("out") || level > 0.1) level = 0.1; let away = Math.hypot(was.x - place.x, was.y - place.y, was.z - place.z), sky = level > Math.sin(c.tilt) - high * Math.cos(c.tilt);
      for (let i = 0; i < 330; i++) {
        const { dist } = c; if (by(i) !== 1) c.zoom(by(i), px, py); during?.(c, i); c.update(dt);
        const { at, f, r, u } = c.pose, d = { x: place.x - at.x, y: place.y - at.y, z: place.z - at.z }, far = d.x * f.x + d.y * f.y + d.z * f.z, now = Math.hypot(d.x, d.y, d.z), move = { x: at.x - was.x, y: at.y - was.y, z: at.z - was.z };
        sky ||= Math.sin(c.tilt) - high * Math.cos(c.tilt) < level; // from then on the place cannot stay there
        if (!sky) { slid = Math.max(slid, Math.hypot((d.x * r.x + d.y * r.y + d.z * r.z) / far - side, (d.x * u.x + d.y * u.y + d.z * u.z) / far - high) * (430 / t)); if (first !== N && Math.abs(c.dist / dist - 1) > 1e-4) back = Math.max(back, ((now - away) * Math.sign(dist - c.dist)) / c.dist); }
        if (went) jolt = Math.max(jolt, Math.hypot(move.x - went.x, move.y - went.y, move.z - went.z) / c.dist);
        least = Math.min(least, at.y - land(at.x, at.z)); was = at; went = move; away = now;
      }
      off = Math.max(off, Math.abs(c.y - land(c.x, c.z)) / c.dist); if (c["lift"] > 3e-4) lifted = Math.max(lifted, c.pose.at.y - land(c.pose.at.x, c.pose.at.z) - 7); const { x, y, z, dist } = c, { tilt, turn } = c; c.w = 1000; settle(c); c.h = 500; settle(c); after = Math.max(after, Math.hypot(c.x - x, c.y - y, c.z - z) / dist + Math.abs(c.tilt - tilt) + Math.abs(c.turn - turn));
    }
    expect(n).toBeGreaterThan(horizon ? 40 : 100); expect(slid).toBeLessThan(first === N || horizon ? 1.5 : 0.1); if (first === N) return; // for then it is the usual view, which comes to the land by itself
    expect(back).toBeLessThan(1e-6); if (dt < 0.05) expect(jolt).toBeLessThan(name.startsWith("out") ? 0.2 : 0.25); expect(least).toBeGreaterThan(6.9); expect(off).toBeLessThan(name.startsWith("out") ? 0.35 : 0.9); expect(lifted).toBeLessThan(0.05); expect(after).toBeLessThan(1e-5); // at rest a hill lifts the eye no more than it must, and nothing moves the view, also no other window
  });

  test("while a zoom goes on one can move the map, turn it or go back to the usual angle, and is not pulled back to the place", () => {
    for (const up of [0, -120]) for (const [what, go] of Object.entries({ pan: (c) => c.pan(100, 0), orbit: (c) => c.orbit(150, 0), N } as Record<string, (c: StrategicCamera) => void>)) {
      const c = turned(up && 200, up, [1000, 1000, 500]), p = c.pick(900, 600); c.zoom(0.5, 900, 600); for (let i = 0; i < 3; i++) c.update(1 / 60); go(c);
      const { x, z } = c, k = c.unitsPerPixel * 100; settle(c); settle(c); expect([what, Math.hypot(c.x - x, c.z - z) < 1e-9]).toEqual([what, true]);
      if (what === "pan") { const at = c.project(p.x, p.y, p.z); expect(Math.hypot(at.x - 900, at.y - 600) * c.unitsPerPixel / k).toBeGreaterThan(0.6); }
    }
  });

  test("at the edge of the map the place slips away: with the usual angle it comes back, and at another one what is under the pointer by then stays there", () => {
    const off = (c: StrategicCamera, p: { x: number; y: number; z: number }) => { const s = c.project(p.x, p.y, p.z); return Math.hypot(s.x - 1240, s.y - 700); };
    for (const up of [0, -80]) for (const frames of [9, 13, 20]) {
      const c = cam(); c.jump(190, 200, 300); if (up) c.orbit(0, up); settle(c); settle(c);
      const first = c.pick(1240, 700); for (let i = 0; i < frames; i++) { c.zoom(1.05, 1240, 700); c.update(1 / 60); } expect(off(c, first)).toBeGreaterThan(20);
      let then = first, slid = 0; for (let i = 0; i < 40; i++) { c.zoom(1 / 1.05, 1240, 700); c.update(1 / 60); if (i === 5) then = c.pick(1240, 700); if (i > 5) slid = Math.max(slid, off(c, then)); } settle(c); settle(c);
      if (up) expect([frames, slid < 3]).toEqual([frames, true]); else expect(off(c, first)).toBeLessThan(1.5);
    }
  });

  test("and when a zoom has ended there, a narrower window, in which the view could get nearer to the edge, does not move it", () => {
    let off = 0; for (const x of [150, 300, 450]) for (const up of [0, -60, -100]) for (const f of [1.2, 2, 4]) {
      const c = new StrategicCamera(steep, SIZES.normal); c.w = 1440; c.h = 860; c.jump(x, 300, 300); c.orbit(up && 90, up); settle(c); settle(c); c.zoom(f, 1240, 700); for (let i = 0; i < 6; i++) settle(c);
      off = Math.max(off, Math.abs(c.y - steep(c.x, c.z))); const { x: a, z: b } = c; c.w = 700; settle(c); expect([x, up, f, c.x, c.z]).toEqual([x, up, f, a, b]);
    }
    expect(off).toBeGreaterThan(1); // for some are still off the land then, and stay there
  });

  test("a zoom takes the eye no nearer to a place than it can show it from, and where it was nearer already it stays", () => {
    for (const [dist, py, near] of [[150, 800, 21], [80, 858, 0]] as const) {
      const c = over(() => 40, dist, 0, 0), p = c.pick(720, py), ahead = () => { const { at, f } = c.pose; return f.x * (p.x - at.x) + f.y * (p.y - at.y) + f.z * (p.z - at.z); }, was = ahead(); let least = Infinity;
      for (let i = 0; i < 90; i++) { if (i < 30) c.zoom(0.9, 720, py); c.update(1 / 60); least = Math.min(least, ahead()); }
      expect([dist, was > 21]).toEqual([dist, near > 0]); expect(least).toBeCloseTo(near || was, 6); expect(c.dist).toBe(MIN_DIST);
    }
  });

  test("the view comes to the height of the land under it, for who plays as fast as it always has, and more slowly at an angle that one has set", () => {
    for (const [turn, up, rate] of [[0, 0, 6], [200, 0, 6], [0, -60, 2.5]] as const) {
      let high = 0; const c = new StrategicCamera(() => high, SIZES.normal); c.w = 1440; c.h = 860; c.jump(1000, 1000, 400); c.orbit(turn, up); settle(c); settle(c);
      high = 50; c.update(0.05); expect(c.y).toBeCloseTo(50 * (1 - Math.exp(-rate * 0.05)), 9);
    }
  });

  test("the angle that one has set stays from any distance, and who only goes round has the usual one of each distance", () => {
    for (const dist of [100, 1000]) {
      const set = turned(200, -60), round = turned(200, 0), { tilt } = set; expect(tilt).toBeLessThan(tiltAt(400) - 0.15);
      for (const c of [set, round]) { c.zoom(dist / c.dist); settle(c); settle(c); expect(c.dist).toBeCloseTo(dist, 0); }
      expect(set.tilt).toBeCloseTo(tilt, 6); expect(round.tilt).toBeCloseTo(tiltAt(round.dist), 6);
    }
  });

  test("after a zoom from a low angle the view comes back to the height of the land without a jolt, as soon as one moves on", () => {
    const waves = (x: number, z: number) => 60 + 40 * Math.sin(x / 90) * Math.cos(z / 80); let off = 0, jolt = 0, left = 0;
    for (const x of [900, 1000, 1100, 1200, 1300]) for (const turn of [0, 200, 500]) {
      const c = new StrategicCamera(waves, SIZES.normal); c.w = 1440; c.h = 860; c.jump(x, 1000, 500); c.orbit(turn, -200); settle(c); settle(c);
      c.zoom(0.2, 720, 300); settle(c); settle(c); off = Math.max(off, Math.abs(c.y - waves(c.x, c.z)));
      let { y } = c.pose.at; for (let i = 0; i < 240; i++) { c.pan(0, i % 2 ? -1 : 1); c.update(1 / 60); const { at } = c.pose; jolt = Math.max(jolt, Math.abs(at.y - y) / c.dist); y = at.y; }
      left = Math.max(left, Math.abs(c.y - waves(c.x, c.z)));
    }
    expect(off).toBeGreaterThan(4); expect(jolt).toBeLessThan(0.018); expect(left).toBeLessThan(0.5);
    for (const [what, go] of Object.entries({ nothing: () => {}, pan: (c) => c.pan(1, 0), orbit: (c) => c.orbit(3, 0), "a flight": (c) => c.flyTo(c.x + 5, c.z), N: (c) => c.straighten(), "a zoom to the middle": (c) => c.zoom(0.95) } as Record<string, (c: StrategicCamera) => void>)) {
      const c = new StrategicCamera(waves, SIZES.normal); c.w = 1440; c.h = 860; c.jump(1200, 1000, 500); c.orbit(500, -200); settle(c); settle(c); c.zoom(0.2, 720, 300); settle(c); settle(c); const { y } = c, was = Math.abs(y - waves(c.x, c.z)); expect(was).toBeGreaterThan(2);
      go(c); for (let i = 0; i < 4; i++) settle(c); if (what === "nothing") expect(c.y).toBe(y); else expect([what, Math.abs(c.y - waves(c.x, c.z)) < 0.01]).toEqual([what, true]);
    }
  });

  test("a zoom while the view is on its way back to the usual angle ends with the usual view, on the land", () => {
    const c = turned(200, -200, [1100, 1000, 500]); c.straighten(); c.update(1 / 60); c.zoom(0.3, 720, 250); for (let i = 0; i < 4; i++) settle(c);
    expect([c.turn, c.lean, c.tilt]).toEqual([0, 0, tiltAt(c.dist)]); expect(c.y).toBeCloseTo(hills(c.x, c.z), 1);
  });

  test("the further away, the higher one has to stay: the eye is outside the map there, and the mountains around it are high", () => {
    // the least angle at which the eye is over the mountains from there, measured on ten maps
    for (const [dist, need] of [[1250, 10.5], [1500, 12.5], [1750, 13.5], [2000, 15], [2400, 17.5], [2750, 19.5], [3300, 22], [4125, 24]] as const) {
      const c = new StrategicCamera(() => 0, SIZES.large); c.w = 1440; c.h = 860; c.jump(1500, 1500, dist); c.orbit(0, -1e4); settle(c); settle(c);
      expect([dist, c.tilt > need * RAD]).toEqual([dist, true]);
    }
    const c = new StrategicCamera(() => 0, SIZES.large); c.w = 1440; c.h = 860; c.jump(1500, 1500, 300); c.orbit(0, -1e4); settle(c); settle(c); c.zoom(8); settle(c); settle(c); // from low and near to far away
    const { tilt } = c; expect(tilt).toBeGreaterThan(17.5 * RAD); c.orbit(0, 20); settle(c); expect(c.tilt).toBeGreaterThan(tilt + 0.05); // and from there the pointer moves it at once
  });

  test("Space with the sky or land far away under the pointer goes down to the middle", () => {
    const c = turned(0, -1e4, [1000, 1000, 1550]); expect(c.overview).toBe(true); const { x, z } = c;
    c.toggleOverview(720, 2); settle(c); settle(c); settle(c); expect(c.dist).toBeCloseTo(330, 0); expect(Math.hypot(c.x - x, c.z - z)).toBeLessThan(2);
  });

  test("who moves the map while zooming sees it go by, and the zoom goes to the middle, in whichever order the two come. Who plays gets to the place", () => {
    const steep = (x: number, z: number) => 130 + 120 * Math.sin(x / 70) * Math.cos(z / 60), go = (tilt: number, order: 1 | -1) => {
      const c = new StrategicCamera(steep, SIZES.normal); c.w = 1440; c.h = 860; c.jump(1000, 1000, 160); if (tilt) { c.orbit(0, -1e4); c.orbit(0, tilt); } settle(c); settle(c); const two = [() => c.pan(0, -15), () => c.zoom(0.98, 994, 348)]; let least = Infinity, most = 0;
      for (let i = 0; i < 90; i++) { const was = c.tilt; for (const f of order > 0 ? two : [...two].reverse()) f(); c.update(1 / 60); const { at } = c.pose; least = Math.min(least, at.y - steep(at.x, at.z)); most = Math.max(most, Math.abs(c.tilt - was)); }
      settle(c); settle(c); settle(c); return { c, least, most };
    };
    const { c, least, most } = go(74, 1), { x, y, z, tilt } = go(74, -1).c; expect([c.x, c.y, c.z, c.tilt]).toEqual([x, y, z, tilt]);
    expect(least).toBeGreaterThan(6.99); expect(most).toBeLessThan(12 * RAD); expect(Math.abs(c.y - steep(c.x, c.z))).toBeLessThan(0.01);
    const to = (c: StrategicCamera, px: number, py: number) => { const g = c.pick(px, py); c.zoom(0.7, px, py); settle(c); const s = c.project(g.x, g.y, g.z); return Math.hypot(s.x - px, s.y - py); };
    const p = cam(); p.jump(1000, 1000, 400); p.pan(0, -15); expect(to(p, 300, 200)).toBeLessThan(1.5);
    const q = turned(0, -1e4); q.pan(0, -15); q.update(1 / 60); expect(to(q, 300, 600)).toBeLessThan(1.5); // and so does who watches, as soon as the map stands still
  });

  test("a jump forgets where the view was going, and what a hill had lifted the eye by sinks away", () => {
    const wall = (x: number) => (x > 1000 && x < 1060 ? 190 : 0), c = new StrategicCamera(wall, SIZES.normal); c.w = 1440; c.h = 860;
    c.jump(960, 1000, 200); c.orbit(-300, -1000); settle(c); settle(c); const low = 7 * RAD; expect(c.tilt).toBeGreaterThan(low + 0.5); c.zoom(0.97, 720, 500); settle(c); settle(c); expect(c["calm"]).toBe(true); expect(c.tilt).toBeGreaterThan(low + 0.5);
    for (const go of [() => c.zoom(0.8, 200, 700), () => c.flyTo(1800, 300, 500)]) { go(); c.update(1 / 60); c.jump(400, 1500, 300); settle(c); settle(c); settle(c); expect([c.x, c.y, c.z, c.dist, c.tilt, c["calm"]]).toEqual([400, 0, 1500, 300, expect.closeTo(low, 9), false]); }
  });

  describe("whatever two movements meet", () => {
    interface Hand { x: number; y: number; px: number; py: number; by: number; to: [number, number] }
    type Move = (c: StrategicCamera, h: Hand, k: number) => void;
    const now = (f: (c: StrategicCamera, h: Hand) => void): Move => (c, h, k) => { if (k % 15 < 2) f(c, h); }; // at once, and not for as long as something is held
    const moves: Record<string, Move> = {
      "moving the map": (c, h) => c.pan(h.x, h.y), "zooming in": (c, h) => c.zoom(h.by, h.px, h.py), "zooming out": (c, h) => c.zoom(1 / h.by, h.px, h.py), "zooming in to the middle": (c, h) => c.zoom(h.by), "zooming out from the middle": (c, h) => c.zoom(1 / h.by),
      turning: (c, h) => c.orbit(h.x, 0), tilting: (c, h) => c.orbit(0, h.y), N: now((c) => c.straighten()), "a flight": now((c, h) => c.flyTo(...h.to)), "a flight that ends nearer": now((c, h) => c.flyTo(...h.to, 90)), Space: now((c, h) => c.toggleOverview(h.px, h.py)),
      "a jump": now((c, h) => c.jump(...h.to, 120)), "another window": now((c, h) => { [c.w, c.h] = h.px > 720 ? [900, 1100] : [2000, 500]; }), nothing: () => {},
    };
    const ways: Record<string, (k: number) => number[]> = { "in each frame": () => [0, 1], "in turns": (k) => [k % 2], "eight frames each": (k) => [(k >> 3) % 2], "one after the other": (k) => [k < 60 ? 0 : 1] };
    const lands: Record<string, (x: number, z: number) => number> = { hills: (x, z) => 130 + 120 * Math.sin(x / 70) * Math.cos(z / 60), walls: (x, z) => ((Math.floor(x / 190) + Math.floor(z / 230)) % 2 ? 240 : 0) }, over = (v: number) => Math.min(2048, Math.max(0, v));
    for (const [i, first] of Object.keys(moves).entries()) test(`${first} and anything else: the eye stays over the land, and the view comes to rest`, () => {
      const wrong = new Set<string>();
      for (const [j, second] of Object.keys(moves).entries()) for (const [w, [way, who]] of Object.entries(ways).entries()) for (const [kind, land] of Object.entries(lands)) {
        const r = new Rng(i * 1009 + j * 37 + w), c = new StrategicCamera(land, SIZES.normal), say = (what: string) => wrong.add(`${what}: ${second}, ${way}, ${kind}`), hand = (): Hand => ({ x: r.range(-25, 25), y: r.range(-25, 25), px: r.range(20, 1420), py: r.range(20, 840), by: r.range(0.93, 0.98), to: [r.range(-40, 2090), r.range(-40, 2090)] });
        c.w = 1440; c.h = 860; c.jump(r.range(150, 1900), r.range(150, 1900), r.range(80, 400)); c.orbit(r.range(-500, 500), -1e4); c.orbit(0, r.range(0, 200)); settle(c); const two = [hand(), hand()];
        for (let k = 0; k < 480; k++) {
          if (k < 120) for (const q of who(k)) moves[[first, second][q]!]!(c, two[q]!, k);
          c.update(1 / 60); const { at } = c.pose;
          if (![c.x, c.y, c.z, c.tilt].every(Number.isFinite)) say("not a number"); if (c.tilt > 89.5 * RAD + 1e-9) say("steeper than straight down"); if ((c.turn || c.lean) && at.y - land(over(at.x), over(at.z)) < 6.99) say("the eye is too low");
        }
        if (!c.lean) continue; // N and Space give back the usual angle, which has rules of its own
        const { x, y, z, tilt } = c; c.update(1 / 60); if (c["anchor"] || Math.hypot(c.x - x, c.y - y, c.z - z) + Math.abs(c.tilt - tilt) > 1e-3) say("it does not come to rest");
        if (kind === "hills" && !c["calm"] && Math.abs(c.y - land(c.x, c.z)) > 0.05) say("the middle is off the land");
      }
      expect([...wrong]).toEqual([]);
    });
  });

  test("the eye stays out of the hills wherever it goes, and does not jump", () => {
    const steep = (x: number, z: number) => 60 + 55 * Math.sin(x / 60) * Math.cos(z / 50), c = new StrategicCamera(steep, SIZES.normal); c.w = 1440; c.h = 860;
    c.jump(1000, 1000, 260); c.orbit(0, -1000); settle(c); settle(c);
    let least = Infinity, most = 0;
    for (let i = 0; i < 600; i++) { const { tilt } = c; c.orbit(4, 0); c.update(1 / 60); const { at } = c.pose; least = Math.min(least, at.y - steep(at.x, at.z)); most = Math.max(most, Math.abs(c.tilt - tilt)); }
    expect(least).toBeGreaterThan(5); expect(most).toBeLessThan(6 * RAD);
  });

  test("it stops at the lowest angle, also when one gets nearer, and from there the pointer moves it at once", () => {
    const flat = new StrategicCamera(() => 0, SIZES.normal); flat.w = 1440; flat.h = 860; flat.jump(1000, 1000, 600);
    flat.orbit(0, -1e4); settle(flat); settle(flat); const low = flat.tilt; expect(low).toBeGreaterThan(5 * RAD); expect(low).toBeLessThan(10 * RAD);
    flat.orbit(0, 50); settle(flat); settle(flat); expect(flat.tilt).toBeGreaterThan(low + 0.1); flat.orbit(0, -50); settle(flat); settle(flat);
    for (let i = 0; i < 40; i++) { flat.zoom(0.9, 720, 430); flat.update(1 / 60); expect(flat.tilt).toBeGreaterThan(low - 1e-9); }
  });

  test("a hill that the eye backs into lifts it, and once past the hill it sinks slowly and not through it", () => {
    const wall = (x: number) => (x > 1000 && x < 1060 ? 190 : 0), c = new StrategicCamera(wall, SIZES.normal); c.w = 1440; c.h = 860;
    c.jump(760, 1000, 200); c.orbit(-300, -1000); settle(c); settle(c); // it looks west, and the wall is behind it
    const low = c.tilt; let least = Infinity, drop = 0, highest = 0, last = 0;
    for (let i = 0; i < 500; i++) { const { tilt } = c; c.pan(0, c.x < 1300 ? 6 : 0); c.update(1 / 60); const { at } = c.pose; if (c.x < 990) least = Math.min(least, at.y - wall(at.x)); drop = Math.max(drop, tilt - c.tilt); highest = Math.max(highest, c.tilt); if (c.tilt < tilt) last = tilt - c.tilt; }
    expect(least).toBeGreaterThan(5); expect(highest).toBeGreaterThan(70 * RAD); expect(drop).toBeLessThan(5 * RAD); expect(c.tilt).toBe(low); expect(last).toBeLessThan(2e-4); // and nobody sees the last step
  });

  test("the way back is short, however many times one has gone round, and the overview has north up", () => {
    for (const back of [(c: StrategicCamera) => c.straighten(), (c: StrategicCamera) => c.toggleOverview(720, 430)]) for (const px of [2600, -1300, 500]) { // two times round, one time round and a bit less
      const c = turned(px, -90); expect(c.free).toBe(1);
      back(c); let way = 0, { turn } = c; settle(c, () => { way += Math.abs(c.turn - turn); turn = c.turn; }); for (let i = 0; i < 4; i++) settle(c);
      expect(way).toBeLessThan(Math.PI + 0.01); expect([c.turn, c.lean, c.free, c.bounds(0).free]).toEqual([0, 0, 0, undefined]);
    }
  });

  test("the corners of the picture lie round what is in the middle, and only what is in the picture is seen", () => {
    for (const x of [0, 200, -450, 800]) {
      const c = turned(x, x ? -60 : 0), all = c.corners, seen = c.bounds(0).free?.sees;
      for (const [i, a] of all.entries()) { const b = all[(i + 1) % 4]!; expect((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x)).toBeGreaterThan(0); } // it is to the right of each side
      expect(all.map((p) => c.project(p.x, c.y, p.z)).map((p) => [p.x, p.y].map((v) => Math.round(Math.abs(v))))).toEqual([[0, 0], [1440, 0], [1440, 860], [0, 860]]); // as high as the middle
      if (!x) expect(c.bounds(5)).toEqual({ x0: all[0]!.x - 5, x1: all[1]!.x + 5, z0: all[0]!.z - 5, z1: all[2]!.z + 5 }); // as it is for who plays
      if (seen) for (let n = 0; n < 200; n++) { const p = { x: 700 + (n % 20) * 30, z: 700 + Math.floor(n / 20) * 60 }, y = hills(p.x, p.z), s = c.project(p.x, y, p.z), inside = !s.behind && s.x > 0 && s.x < 1440 && s.y > 0 && s.y < 860; expect([p, seen(p.x, y, p.z, 0)]).toEqual([p, inside]); }
    }
  });

  test("all land in the picture is within the bounds, also when it is much lower than the middle", () => {
    for (const [x, y] of [[0, -250], [200, -330], [-450, -400], [800, -150], [100, 90], [600, 0]] as const) {
      const land = (px: number, pz: number) => (Math.hypot(px - 1000, pz - 1000) < 90 ? 260 : 0), c = new StrategicCamera(land, SIZES.normal); c.w = 1440; c.h = 860; c.jump(1000, 1000, 300); c.orbit(x, y); settle(c); settle(c);
      const b = c.bounds(0), out: unknown[] = []; let low = 0; expect(b.free).toBeDefined();
      for (let i = 0; i <= 24; i++) for (let j = 0; j <= 20; j++) { const p = c.pick(i * 60, j * 43); if (p.x < 0 || p.z < 0 || p.x > 2048 || p.z > 2048) continue; if (!p.y) low++; if (Math.max(b.x0 - p.x, p.x - b.x1, b.z0 - p.z, p.z - b.z1) > 0.5) out.push([i, j, p]); }
      expect([x, y, low > 100, out.length, out[0]]).toEqual([x, y, true, 0, undefined]);
    }
  });

  test("the way back ends at the usual angle and without a jolt, though a hill had lifted the eye", () => {
    for (const [slope, lifted] of [[1.6, 35], [12, 70]] as const) { // less steep than the usual angle, and steeper
      const c = new StrategicCamera((_, z) => (z > 1050 ? Math.min(185, (z - 1050) * slope) : 0), SIZES.normal); c.w = 1440; c.h = 860;
      c.jump(1000, 1000, 200); c.orbit(0, -1000); settle(c); settle(c); expect(c.tilt).toBeGreaterThan(lifted * RAD);
      c.straighten(); let most = 0, last = 0;
      for (let i = 0; i < 400; i++) { const { tilt } = c; c.update(1 / 60); const step = c.tilt - tilt; if (i) most = Math.max(most, Math.abs(step - last)); last = step; } // how much the speed changes from one frame to the next
      expect(most).toBeLessThan(RAD); expect([c.free, c.tilt]).toEqual([0, tiltAt(c.dist)]);
      c.orbit(0, -1000); settle(c); settle(c); c.straighten(); c.update(1 / 60); const p = c.pick(500, 300); let slid = 0; // and a zoom on the way holds its place until the eye is down again
      for (let i = 0; i < 400; i++) { if (!i) c.zoom(0.95, 500, 300); c.update(1 / 60); const s = c.project(p.x, p.y, p.z); slid = Math.max(slid, Math.hypot(s.x - 500, s.y - 300)); } expect([slope, slid < 1.5, c.tilt]).toEqual([slope, true, tiltAt(c.dist)]);
    }
  });
});
