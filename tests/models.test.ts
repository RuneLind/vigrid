import { describe, expect, test } from "bun:test";
import { Matrix4, type BufferAttribute, type BufferGeometry } from "three";
import { buildings } from "../src/render/buildings.ts";
import { GRID, Kit, LINK, ROLL, SHIFT, assemble } from "../src/render/kit.ts";
import { levels, model, seat } from "../src/render/models.ts";
import { units, type Plan } from "../src/render/units.ts";
import { DEFS, type DefId } from "../src/sim/defs.ts";
import { measure, mixed } from "./measure.ts";

type Lod = { start: number; count: number }[];
const ids = Object.keys(DEFS) as DefId[], plans = { ...units, ...buildings } as Record<DefId, Plan>;
const parts = ids.flatMap((id) => { const m = model(id); return [["body", m.body], ["turret", m.turret], ...Object.entries(m.legs?.parts ?? {})].filter(([, g]) => g).map(([part, g]) => [id, part, g] as [DefId, string, BufferGeometry]); });
/** The corners of one version of a model. */
const corners = (g: BufferGeometry, q: number): number[] => { const { start, count } = (g.userData.lod as Lod)[q]!; return [...new Set(g.index!.array.slice(start, start + count))]; };

describe("models", () => {
  test("every corner has a place, a direction, a colour, a surface and a way it moves", () => {
    for (const [id, part, g] of parts) {
      const n = g.getAttribute("position").count;
      expect(n).toBeGreaterThan(0);
      for (const [name, size] of [["position", 3], ["normal", 3], ["color", 4], ["info", 4], ["face", 4], ["move", 4]] as const) {
        const a = g.getAttribute(name) as BufferAttribute;
        expect([id, part, name, a.count, a.itemSize, (a.array as Float32Array).every(Number.isFinite)]).toEqual([id, part, name, n, size, true]);
      }
      // a corner lies on its own face, whose size is negative where it has no end, and its direction is one long
      const f = g.getAttribute("face"), d = g.getAttribute("normal"), off: number[] = [];
      for (let i = 0; i < n; i++) { const [x, y, w, h] = [f.getX(i), f.getY(i), Math.abs(f.getZ(i)), Math.abs(f.getW(i))]; if (!(w > 0 && h > 0 && x > -0.01 && y > -0.01 && x < w + 0.02 && y < h + 0.02) || Math.abs(Math.hypot(d.getX(i), d.getY(i), d.getZ(i)) - 1) > 0.001) off.push(i); }
      expect([id, part, off.slice(0, 3), mixed(g, "info")]).toEqual([id, part, [], 0]);
    }
  });

  test("a finished upgrade has on it all that was built on the old building", () => {
    for (const id of ids.filter((id) => DEFS[id].from)) for (const q of [0, 1, 2, 3]) {
      const { body, extra } = model(id), at = (g: BufferGeometry) => corners(g, q).map((i) => ["position", "normal"].flatMap((k) => [0, 1, 2].map((c) => g.getAttribute(k).getComponent(i, c).toFixed(3))).join()), whole = new Set(at(body)), added = at(extra!);
      expect([id, q, added.length > 100, added.filter((c) => !whole.has(c)).length]).toEqual([id, q, true, 0]);
    }
  });

  test("no light on a unit lies in the same plane as what is around it, where the two would flicker", () => {
    type P = [number, number];
    /** Whether two triangles have more than an edge in common. */
    const over = (a: P[], b: P[]) => [a, b].every((t) => t.every(([x, y], i) => {
      const [u, v] = t[(i + 1) % 3]!, nx = v - y, ny = x - u, l = Math.hypot(nx, ny) || 1, along = (q: P[]) => q.map(([c, d]) => (c * nx + d * ny) / l), p = along(a), q = along(b);
      return Math.max(...p) > Math.min(...q) + 0.03 && Math.max(...q) > Math.min(...p) + 0.03;
    }));
    for (const [id, part, g] of parts) if (DEFS[id].cls !== "building") for (const q of [2, 3]) {
      const { start, count } = (g.userData.lod as Lod)[q]!, planes = new Map<string, { lit: boolean; at: P[] }[]>();
      for (let i = start; i < start + count; i += 3) {
        const c = [0, 1, 2].map((k) => g.index!.array[i + k]!), [a, b, d] = c.map((n) => [0, 1, 2].map((k) => g.getAttribute("position").getComponent(n, k))) as [number[], number[], number[]];
        const u = b.map((x, k) => x - a[k]!), v = d.map((x, k) => x - a[k]!), n = [0, 1, 2].map((k) => u[(k + 1) % 3]! * v[(k + 2) % 3]! - u[(k + 2) % 3]! * v[(k + 1) % 3]!), l = Math.hypot(...n);
        if (l < 0.05) continue;
        const flat = n.map(Math.abs).indexOf(Math.max(...n.map(Math.abs))), key = [...n.map((x) => x / l), n.reduce((s, x, k) => s + (x / l) * a[k]!, 0), ...[0, 1, 2, 3].map((k) => g.getAttribute("move").getComponent(c[0]!, k))].map((x) => (x + 0).toFixed(2)).join();
        if (!planes.has(key)) planes.set(key, []);
        planes.get(key)!.push({ lit: g.getAttribute("info").getComponent(c[0]!, 1) > 0, at: [a, b, d].map((p) => p.filter((_, k) => k !== flat) as P) });
      }
      const both = [...planes].filter(([, all]) => all.some((x) => x.lit && all.some((y) => !y.lit && over(x.at, y.at)))).map(([key]) => key);
      expect([id, part, q, both]).toEqual([id, part, q, []]);
    }
  });

  test("no side of a model is inside out, in any version", () => {
    for (const id of ids) for (const [part, f] of [["body", plans[id].body], ["turret", plans[id].turret], ...Object.entries(plans[id].legs?.parts ?? {})] as [string, ((k: Kit) => void) | undefined][]) {
      if (f) expect([id, part, levels(f, 3).map((k) => measure(k).wrong)]).toEqual([id, part, [0, 0, 0, 0]]);
    }
  });

  test("each version has fewer triangles than the next, and in the simplest one sees whose it is", () => {
    for (const [id, part, g] of parts) {
      const lod = g.userData.lod as Lod;
      expect([id, part, lod.length, lod.every((l, i) => l.count > 0 && l.count % 3 === 0 && l.start === (i ? lod[i - 1]!.start + lod[i - 1]!.count : 0)), lod[3]!.start + lod[3]!.count]).toEqual([id, part, 4, true, g.index!.count]);
      expect([id, part, lod[0]!.count <= lod[1]!.count && lod[1]!.count <= lod[2]!.count && lod[2]!.count < lod[3]!.count]).toEqual([id, part, true]);
    }
    for (const id of ids) {
      const m = model(id), of = (q: number) => [m.body, m.turret].reduce((n, g) => n + (g ? (g.userData.lod as Lod)[q]!.count / 3 : 0), 0);
      expect([id, [m.body, m.turret].some((g) => g && corners(g, 0).some((i) => g.getAttribute("info").getX(i) === 1))]).toEqual([id, true]);
      expect([id, of(0) < of(3) / 7, DEFS[id].cls === "building" || !!m.legs || of(0) < 1000]).toEqual([id, true, true]); // hundreds of these are seen at once
    }
  });

  test("a model is about as large as the match takes it to be, and stands on the ground", () => {
    for (const id of ids) {
      const { body, turret, ty = 0, tz = 0 } = model(id), at = [[body, 0, 0], [turret, ty, tz]].flatMap(([g, up, fore]) => (g ? corners(g as BufferGeometry, 3).map((i) => { const p = (g as BufferGeometry).getAttribute("position"); return [Math.hypot(p.getX(i), p.getZ(i) + (fore as number)), p.getY(i) + (up as number)] as const; }) : []));
      const wide = Math.max(...at.map(([r]) => r)) / DEFS[id].radius, low = Math.min(...at.map(([, y]) => y));
      expect([id, wide > 0.75, wide < 2.1]).toEqual([id, true, true]);
      if (DEFS[id].cls !== "air" && !model(id).legs) expect([id, low > -0.15, low < 0.01]).toEqual([id, true, true]);
    }
  });

  const WALK: DefId[] = ["commander", "jotun", "fenrir"];
  test("whatever drives leaves tracks inside its own width, and whatever walks does not", () => {
    for (const id of ids) {
      const t = model(id).body.userData.track as [number, number] | null;
      expect([id, !!t, !!model(id).legs]).toEqual([id, DEFS[id].cls === "ground" && !WALK.includes(id), WALK.includes(id)]);
      if (t) expect(t[0] + t[1] / 2).toBeLessThan(DEFS[id].radius * 1.4);
    }
  });

  test("belts and wheels turn the way the unit drives, and look the same again after one link", () => {
    for (const id of ids) {
      const g = model(id).body, [p, info, move] = ["position", "info", "move"].map((k) => g.getAttribute(k)) as [BufferAttribute, BufferAttribute, BufferAttribute], mine = corners(g, 3).filter((i) => info.getW(i) === ROLL || info.getW(i) === SHIFT);
      expect([id, mine.length > 0]).toEqual([id, !!g.userData.track]);
      if (!mine.length) continue;
      const links = mine.filter((i) => info.getW(i) === SHIFT), y = links.map((i) => p.getY(i)), mid = (Math.min(...y) + Math.max(...y)) / 2, wheels = mine.filter((i) => info.getW(i) === ROLL);
      // forwards above, backwards on the ground: there a link stays where it is while the unit drives over it
      expect([id, links.every((i) => (p.getY(i) > mid ? move.getX(i) >= 0 : move.getX(i) <= 0)), wheels.length > 0, wheels.every((i) => move.getZ(i) > 0)]).toEqual([id, true, true, true]);
      for (const i of links) if (Math.abs(move.getY(i)) < 0.01) expect(Math.abs(move.getX(i))).toBeCloseTo(LINK, 1);
      const cell = (v: number) => Math.floor(v / 0.5), at = new Map<string, number[][]>();
      for (const i of mine) { const q = [p.getX(i), p.getY(i), p.getZ(i)], k = q.map(cell).join(); at.set(k, [...(at.get(k) ?? []), q]); }
      let lost = 0;
      for (const i of mine) { // the same sums as in the shader, once a whole link has gone by
        let [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
        const [a, b, turn] = [move.getX(i), move.getY(i), move.getZ(i)];
        if (info.getW(i) === SHIFT) { z += a; y += b; } else { const v = y - b, w = z - a; y = b + v * Math.cos(turn) - w * Math.sin(turn); z = a + v * Math.sin(turn) + w * Math.cos(turn); }
        let near = false;
        for (let u = -1; u <= 1 && !near; u++) for (let v = -1; v <= 1 && !near; v++) for (let w = -1; w <= 1 && !near; w++) near = !!at.get([cell(x) + u, cell(y) + v, cell(z) + w].join())?.some((q) => Math.hypot(q[0]! - x, q[1]! - y, q[2]! - z) < 0.25);
        if (!near) lost++;
      }
      expect([id, lost < mine.length * 0.05]).toEqual([id, true]);
    }
  });

  test("the size of a face survives the way to the pixel", () => {
    // the shader gets it with a small error that differs from pixel to pixel, and makes patterns from it
    for (const [id, part, g] of parts) {
      const f = g.getAttribute("face"), off = new Set<number>();
      for (let i = 0; i < f.count; i++) for (const size of [f.getZ(i), f.getW(i)]) if ((size * GRID) % 1) off.add(size);
      expect([id, part, [...off].slice(0, 3)]).toEqual([id, part, []]);
    }
  });

  test("it is dark under a model and light on top of it", () => {
    for (const id of ids.filter((id) => DEFS[id].cls !== "air" && !model(id).legs && !model(id).turret)) {
      const g = model(id).body, [p, n, c] = ["position", "normal", "color"].map((k) => g.getAttribute(k)) as [BufferAttribute, BufferAttribute, BufferAttribute], all = corners(g, 3), top = Math.max(...all.map((i) => p.getY(i)));
      const mean = (f: (i: number) => boolean) => { const l = all.filter(f); return l.reduce((s, i) => s + c.getW(i), 0) / l.length; };
      expect([id, mean((i) => n.getY(i) < -0.9 && p.getY(i) < top * 0.05) < 0.25, mean((i) => n.getY(i) > 0.9 && p.getY(i) > top * 0.8) > 0.35]).toEqual([id, true, true]);
    }
  });

  test("a body throws its shade on a turret that sits in front of the middle as on one in the middle", () => {
    // a block, and a plate that turns right over it. Where on the unit both are makes no difference
    const block = (z: number) => levels((k) => k.box(8, 4, 8, 0, 2, z, "#fff")), plate = levels((k) => k.box(8, 1, 8, 0, 1, 0, "#fff"));
    const light = (z: number, tz: number) => { const g = assemble(block(z), plate, 4, tz, true).turret!, [n, c] = [g.getAttribute("normal"), g.getAttribute("color")], l = corners(g, 3).filter((i) => n.getY(i) < -0.9); return l.reduce((v, i) => v + c.getW(i), 0) / l.length; };
    const middle = light(0, 0), front = light(12, 12), away = light(0, 12);
    expect(Math.abs(front - middle)).toBeLessThan(0.02);
    expect(away - middle).toBeGreaterThan(0.1);
  });

  test("a turret throws its shade where it sits, also when that is in front of the middle", () => {
    const [body, turret] = [levels((k) => { for (const z of [-12, 12]) k.box(8, 2, 8, 0, 1, z, "#fff"); }, 3), levels((k) => { k.box(6, 2, 6, 0, 1, 0, "#fff"); }, 3)];
    const light = (tz: number) => { const g = assemble(body, turret, 3, tz, true).body, [p, n, c] = ["position", "normal", "color"].map((k) => g.getAttribute(k)) as [BufferAttribute, BufferAttribute, BufferAttribute]; return [-1, 1].map((s) => { const l = corners(g, 3).filter((i) => n.getY(i) > 0.9 && p.getZ(i) * s > 0); return l.reduce((v, i) => v + c.getW(i), 0) / l.length; }); };
    const [back, front] = light(12) as [number, number], [b, f] = light(0) as [number, number];
    expect([front < back - 0.1, Math.abs(f - b) < 0.02]).toEqual([true, true]);
    const { body: trunk, turret: head, ty, tz } = plans.fenrir, grid = DEFS.fenrir.radius / 7, shade = (at: number) => [...assemble(levels(trunk, Math.max(2.4, grid)), levels(head!, Math.max(2.4, grid)), ty!, at, true).body.getAttribute("color").array].join(), drawn = [...model("fenrir").body.getAttribute("color").array].join();
    expect([drawn === shade(tz!), drawn === shade(0)]).toEqual([true, false]);
    expect(seat(new Matrix4(), model("fenrir")).elements.slice(12, 15)).toEqual([0, ty!, tz!]); // where the head is drawn
  });
});
