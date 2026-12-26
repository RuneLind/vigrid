import { expect, test } from "bun:test";
import * as THREE from "three";
import { StrategicCamera } from "../src/render/camera.ts";
import { ICON_WRECK, Sprites, drawIcon, iconSize, iconUrl } from "../src/render/icons.ts";
import { Lines, Rings } from "../src/render/signs.ts";
import { DEF_IDS, DEFS, SIZES, type DefId } from "../src/sim/defs.ts";

test("rings and lines show what was put this frame, no more than there is room for, and nothing when there is nothing", () => {
  const rings = new Rings(3, new StrategicCamera(() => 0, SIZES.normal)), lines = new Lines(3), c = new THREE.Color("#62c466"), g = lines.mesh.geometry as THREE.InstancedBufferGeometry;
  const frame = (n: number) => {
    rings.begin(); lines.begin();
    for (let i = 0; i < n; i++) { rings.put(10 * i, 2, 5, 4 + i, c); lines.put(i, 1, 2, i + 1, 3, 4, 0xff0000); }
    rings.end(); lines.end();
    return [rings.mesh.count, rings.mesh.visible, g.instanceCount, lines.mesh.visible];
  };
  expect([frame(2), frame(5), frame(0), frame(1)]).toEqual([[2, true, 2, true], [3, true, 3, true], [0, false, 0, false], [1, true, 1, true]]);
  frame(2);
  const m = new THREE.Matrix4(), at = new THREE.Vector3(), size = new THREE.Vector3();
  rings.mesh.getMatrixAt(1, m); m.decompose(at, new THREE.Quaternion(), size);
  expect([at.toArray(), size.y]).toEqual([[10, 3, 5], 5]); // a little above the ground, and the height carries the radius of the ring
  const [a, b, col] = ["aA", "aB", "aC"].map((k) => g.getAttribute(k)) as [THREE.BufferAttribute, THREE.BufferAttribute, THREE.BufferAttribute];
  expect([[a.getX(1), a.getY(1), a.getZ(1)], [b.getX(1), b.getY(1), b.getZ(1)], [col.getX(1), col.getY(1), col.getZ(1)]]).toEqual([[1, 1, 2], [2, 3, 4], [1, 0, 0]]);
});

test("the square that a ring is drawn on has room for its line and dark rim, and is no larger than that", () => {
  const land = 60, cam = new StrategicCamera(() => land, SIZES.normal), rings = new Rings(1, cam), c = new THREE.Color(), m = new THREE.Matrix4(), radii = [...new Set(Object.values(DEFS).map((d) => d.radius * 1.35 + 1))];
  rings.mesh.geometry.computeBoundingBox();
  const edge = rings.mesh.geometry.boundingBox!.max.x, wrong: string[] = [];
  // how many radii of the ring the shader takes it to be from the middle of the square to its edge
  const out = new Function("instanceMatrix", `return ${edge}${/vP = position\.xz([^;]*);/.exec((rings.mesh.material as THREE.ShaderMaterial).vertexShader)![1]}`) as (m: { x: number; y: number }[]) => number;
  for (const [w, h] of [[1440, 860], [900, 420], [390, 300]] as const) for (const dist of [75, 160, 330, 620, 860]) {
    cam.w = w; cam.h = h; cam.jump(1024, 1024, dist);
    for (const [sx, sy] of [[0.5, 0.5], [0.5, 0.02], [0.03, 0.05], [0.97, 0.95]] as const) for (const r of radii) {
      const { x, z } = cam.pick(sx * w, sy * h), at = (dx: number, dz: number) => cam.project(x + dx, land + 1, z + dz);
      rings.begin(); rings.put(x, land, z, r, c); rings.end(); rings.mesh.getMatrixAt(0, m);
      const half = m.elements[0]! * edge, ring = half / out([{ x: m.elements[0]!, y: 0 }, { x: 0, y: m.elements[5]! }]); // on the ground
      // from the ring to the edge of the square in CSS pixels: up, down, left and right. The rim goes 4 out
      const room = Math.min(at(0, -r).y - at(0, -half).y, at(0, half).y - at(0, r).y, at(-r, 0).x - at(-half, 0).x, at(half, 0).x - at(r, 0).x);
      if (Math.abs(ring - r) > 1e-3 || room < 3.9 || room > 4.5) wrong.push(`radius ${r} drawn as ${ring.toFixed(2)} with ${room.toFixed(2)} pixels, distance ${dist}, window ${w}x${h}, at ${sx},${sy}`);
    }
  }
  expect(wrong.slice(0, 5)).toEqual([]);
});

test("round what is selected there is room for the line and its rim from any angle, and not much more", () => {
  const land = 60, cam = new StrategicCamera(() => land, SIZES.normal), rings = new Rings(1, cam), m = new THREE.Matrix4(), wrong: string[] = [];
  cam.w = 1440; cam.h = 860;
  for (const turn of [0.6, 1.57, 2.4, -2, -0.9]) for (const lean of [0, -0.4, -0.8]) for (const dist of [90, 260, 700]) for (const r of [6, 25]) {
    cam.jump(1024, 1024, dist); cam.turn = turn; cam.lean = lean;
    rings.begin(); rings.put(1024, land, 1024, r, new THREE.Color()); rings.end(); rings.mesh.getMatrixAt(0, m);
    const half = m.elements[0]!, see = (x: number, z: number) => cam.project(1024 + x, land + 1, 1024 + z);
    for (const [x, z] of [[half, 0], [-half, 0], [0, half], [0, -half]] as const) { // where the edge of the square is nearest to the ring
      const o = see(x, z), a = see(x + 0.01, z), b = see(x, z + 0.01), [ax, ay, bx, by] = [(a.x - o.x) * 100, (a.y - o.y) * 100, (b.x - o.x) * 100, (b.y - o.y) * 100], det = ax * by - bx * ay, gx = x / half, gz = z / half;
      const room = (half - r) / Math.hypot((by * gx - ay * gz) / det, (ax * gz - bx * gx) / det); // how far it is on the screen, straight away from the ring
      if (room < 3.7) wrong.push(`${room.toFixed(2)} pixels at ${gx},${gz}: turn ${turn}, lean ${lean}, distance ${dist}, radius ${r}`);
    }
    const { f } = cam.pose, l = Math.hypot(f.x, f.z), away = (d: number) => see((f.x / l) * d, (f.z / l) * d).y, most = away(r) - away(half); // on the far side a pixel is the most ground
    if (most > 4.5) wrong.push(`${most.toFixed(1)} pixels on the far side: turn ${turn}, lean ${lean}, distance ${dist}, radius ${r}`);
  }
  expect(wrong.slice(0, 5)).toEqual([]);
});

test("the sheet of symbols has a place for each of them, the wreck last, and level 2 looks like level 1 with something more", () => {
  const at: number[][] = [], drawn: number[] = [];
  let sheet = { width: 0, height: 0 }, deep = 0, strokes = 0;
  const c = new Proxy({} as Record<string, unknown>, { set: () => true, get: (_, k) => (...a: number[]) => {
    if (k === "save") { if (!deep++) { at.push([]); strokes = 0; } } else if (k === "restore") { if (!--deep) drawn.push(strokes); }
    else if (k === "translate" && deep === 1) at.at(-1)!.push(...a); else if (k === "fill" || k === "stroke") strokes++;
  } });
  Object.assign(globalThis, { document: { createElement: () => (sheet = { width: 0, height: 0, getContext: () => c } as never) } });
  try { new Sprites("icons", 1); } finally { delete (globalThis as Record<string, unknown>).document; }
  expect([at.length, ICON_WRECK]).toEqual([DEF_IDS.length + 3, DEF_IDS.length + 2]);
  expect(new Set(at.map((p) => p.slice(0, 2).join())).size).toBe(at.length);
  for (const [x, y] of at) expect([x! > 0, x! < sheet.width, y! > 0, y! < sheet.height]).toEqual([true, true, true, true]);
  expect(drawn[DEF_IDS.indexOf("land_factory_2")]!).toBeGreaterThan(drawn[DEF_IDS.indexOf("land_factory")]!);
});

test("a heavy aircraft has a mark of its own in its triangle, and not only the bars of level 2 under it", () => {
  /** The shapes of a symbol without those bars: a number of corners, or a dot. */
  const mark = (id: DefId) => {
    const shapes: (number | "dot")[] = [];
    let corners = 0, done = false;
    drawIcon(new Proxy({} as CanvasRenderingContext2D, { set: () => true, get: (_, k) => () => {
      if (k === "restore") done = true; else if (done) return; // the bars come after the symbol
      if (k === "beginPath") corners = 0; else if (k === "moveTo" || k === "lineTo") corners++; else if (k === "arc") shapes.push("dot"); else if (k === "stroke" && corners) shapes.push(corners);
    } }), id);
    return shapes.join();
  };
  for (const [heavy, light] of [["heavy_bomber", "bomber"], ["heavy_fighter", "fighter"], ["heavy_bomber", "heavy_fighter"]] as const) expect(mark(heavy)).not.toBe(mark(light));
});

/** The boxes round all that `f` fills with white, on every canvas it asks for. A box: left, right, top, bottom. */
function whites(f: () => void): number[][] {
  const out: number[][] = [];
  const canvas = () => {
    let [x, y, k] = [0, 0, 1], path: number[][] = [];
    const was: number[][] = [], to = (px: number, py: number) => { path.push([x + px * k, y + py * k]); }, c = {
      fillStyle: "", save: () => { was.push([x, y, k]); }, restore: () => { [x, y, k] = was.pop() as [number, number, number]; }, translate: (dx: number, dy: number) => { x += dx * k; y += dy * k; }, scale: (s: number) => { k *= s; },
      beginPath: () => { path = []; }, moveTo: to, lineTo: to, arc: (px: number, py: number, r: number) => { to(px - r, py - r); to(px + r, py + r); },
      fill: () => { if (c.fillStyle === "#fff") out.push([0, 1].flatMap((i) => { const l = path.map((p) => p[i]!); return [Math.min(...l), Math.max(...l)]; })); },
    };
    return { getContext: () => new Proxy(c, { get: (o, n) => o[n as keyof typeof c] ?? (() => {}) }), toDataURL: () => "" };
  };
  Object.assign(globalThis, { document: { createElement: canvas } });
  try { f(); } finally { delete (globalThis as Record<string, unknown>).document; }
  return out;
}

test("a giant has the largest symbol, and a Forge that of a large building", () => {
  expect([iconSize("jotun"), iconSize("fenrir"), iconSize("forge"), Math.max(...DEF_IDS.map(iconSize))]).toEqual([19, 19, 15, 19]);
});

test("what comes after an upgrade or takes a Sindre is level 2, the Forge and what it makes level 3, and every symbol of level 2 stands over two bars", () => {
  const of = (level: number) => DEF_IDS.filter((id) => DEFS[id].level === level).sort(), two: DefId[] = ["air_factory_2", "bastion", "engineer_2", "fusion", "heavy_bomber", "heavy_fighter", "heavy_flak", "heavy_tank", "land_factory_2", "mex_2", "sniper"];
  expect([of(2), of(3), of(1).length]).toEqual([two, ["fenrir", "forge", "jotun"], DEF_IDS.length - 14]);
  /** Which side of the middle the white shapes are on that lie wholly below the symbol. */
  const bars = (boxes: number[][], x: number, y: number) => boxes.filter((b) => b[0]! > x - 32 && b[1]! < x + 32 && b[2]! > y + 18 && b[3]! < y + 32).map((b) => (b[1]! < x ? "left" : b[0]! > x ? "right" : "across")).join(), all = whites(() => { new Sprites("icons", 1); });
  const sheet = DEF_IDS.filter((_, i) => bars(all, ((i % 8) + 0.5) * 64, (Math.floor(i / 8) + 0.5) * 64) === "left,right"), panel = DEF_IDS.filter((id) => bars(whites(() => { iconUrl(id, "a colour of its own"); }), 32, 32) === "left,right");
  expect([sheet.sort(), panel.sort()]).toEqual([two, two]);
});
