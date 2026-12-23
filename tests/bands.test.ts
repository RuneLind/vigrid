import { expect, test } from "bun:test";
import type { BufferGeometry, Mesh } from "three";
import { Bands } from "../src/render/bands.ts";
import type { Leg } from "../src/render/routes.ts";

test("draws everything it is given, however long the ways are", () => {
  const b = new Bands(() => 0), n = 1500, legs = Array.from({ length: 160 }, (_, i): Leg => ({ pts: Array.from({ length: n * 2 }, (_, k) => (k % 2 ? i * 12 : (k / 2) * 4)), t: "move", next: false, ok: true, lift: 0 }));
  const drawn = (ls: Leg[]) => {
    b.begin(0, 4, 1, true);
    for (const l of ls) b.put(l, 0xffffff);
    for (const l of ls) b.link({ x: 0, z: l.pts[1]! }, { x: 120, z: l.pts[1]! }, 0xffffff);
    b.end();
    const g = (b.group.children[0] as Mesh).geometry as BufferGeometry, at = g.getAttribute("position"), idx = (g.index!.array as Uint32Array).subarray(0, g.drawRange.count);
    for (const m of b.group.children) expect((m as Mesh).geometry).toBe(g);
    // corners of the bands themselves, not of the thin lines: how far along and which of them
    return { count: idx.length, along: idx.reduce((m, v) => Math.max(m, at.getX(v)), 0), rows: new Set(Array.from(idx, (v) => Math.round(at.getZ(v) / 12))).size, tops: idx.every((v) => Math.abs(at.getY(v) - 0.8) < 0.01) };
  };
  const g = (b.group.children[0] as Mesh).geometry as BufferGeometry;
  let freed = 0;
  g.addEventListener("dispose", () => { freed++; });
  const count = (ls: number) => ls * ((n - 1) * 6 + 10 * 6), all = { count: count(160), along: (n - 1) * 4, rows: 160, tops: true };
  expect(drawn(legs.slice(0, 2))).toEqual({ ...all, count: count(2), rows: 2 });
  expect(freed).toBe(0);
  expect(drawn(legs)).toEqual(all);
  const times = freed; // the graphics card lets go of the old arrays each time there is not room enough, and not every frame
  expect(times).toBeGreaterThan(0);
  expect(drawn(legs)).toEqual(all);
  expect(freed).toBe(times);
  expect(drawn(legs.slice(0, 2))).toEqual({ ...all, count: count(2), rows: 2 });
  // two corners more than there is room for at first
  const c = new Bands(() => 0), at = () => ((c.group.children[0] as Mesh).geometry as BufferGeometry).getAttribute("position"), room = at().count;
  c.begin(0, 4, 1, true);
  c.put({ ...legs[0]!, pts: Array.from({ length: room + 2 }, (_, k) => (k % 2 ? 0 : k)) }, 0xffffff);
  expect(at().count).toBeGreaterThan(room);
});
