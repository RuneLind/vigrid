import { describe, expect, test } from "bun:test";
import { GRID, model } from "../src/render/models.ts";
import { DEFS, type DefId } from "../src/sim/defs.ts";

const ids = Object.keys(DEFS) as DefId[], parts = ids.flatMap((id) => { const m = model(id); return [[id, "body", m.body] as const, ...(m.turret ? [[id, "turret", m.turret] as const] : [])]; });

describe("models", () => {
  test("every corner has a place, a direction, a colour and a surface", () => {
    for (const [id, part, g] of parts) {
      const n = g.getAttribute("position").count;
      expect(n).toBeGreaterThan(0);
      for (const [name, size] of [["position", 3], ["normal", 3], ["color", 3], ["info", 3], ["face", 4]] as const) {
        const a = g.getAttribute(name);
        expect([id, part, name, a.count, a.itemSize]).toEqual([id, part, name, n, size]);
        expect((a.array as Float32Array).every(Number.isFinite)).toBe(true);
      }
      // a corner lies on its own face, whose size is negative where it has no end
      const f = g.getAttribute("face"), off: number[] = [];
      for (let i = 0; i < n; i++) { const [x, y, w, h] = [f.getX(i), f.getY(i), Math.abs(f.getZ(i)), Math.abs(f.getW(i))]; if (!(w > 0 && h > 0 && x > -0.01 && y > -0.01 && x < w + 0.01 && y < h + 0.01)) off.push(i); }
      expect([id, part, off.slice(0, 3)]).toEqual([id, part, []]);
    }
  });

  test("the small parts come last, so that a far camera can leave them out and still see the team colour", () => {
    for (const [id, part, g] of parts) {
      const n = g.getAttribute("position").count, far = g.userData.far as number;
      expect([id, part, far > 0 && far <= n && far % 3 === 0]).toEqual([id, part, true]);
    }
    for (const id of ids) {
      const m = model(id), team = [m.body, m.turret].some((g) => { if (!g) return false; const a = g.getAttribute("info"); for (let i = 0; i < g.userData.far; i++) if (a.getX(i) > 0.5) return true; return false; });
      expect([id, team]).toEqual([id, true]);
    }
    const tank = model("tank").body;
    expect(tank.userData.far).toBeLessThan(tank.getAttribute("position").count / 2);
  });

  test("a gun flashes where its barrel ends", () => {
    for (const id of ids) {
      const t = model(id).turret, w = DEFS[id].weapon;
      if (!t || !w || w.kind === "laser") continue;
      const a = t.getAttribute("position"), tip = t.userData.tip as { y: number; z: number };
      let front = -Infinity, low = Infinity, high = -Infinity;
      for (let i = 0; i < a.count; i++) front = Math.max(front, a.getZ(i));
      for (let i = 0; i < a.count; i++) if (a.getZ(i) > front - 0.4) { low = Math.min(low, a.getY(i)); high = Math.max(high, a.getY(i)); }
      expect(tip.z).toBeCloseTo(front, 5);
      expect(tip.z).toBeGreaterThan(DEFS[id].radius * 0.3);
      expect([id, tip.y > low && tip.y < high]).toEqual([id, true]);
    }
    expect(model("tank").turret!.userData.tip.z).toBeGreaterThan(12);
  });

  test("whatever drives leaves tracks inside its own width, and whatever walks does not", () => {
    for (const id of ids) {
      const t = model(id).body.userData.track as [number, number] | null;
      expect([id, !!t]).toEqual([id, DEFS[id].cls === "ground" && id !== "commander" && id !== "jotun"]);
      if (t) expect(t[0] + t[1] / 2).toBeLessThan(DEFS[id].radius * 1.4);
    }
  });

  test("belts and wheels turn the way the unit drives", () => {
    for (const [id, part, g] of parts) {
      const [p, f, info] = ["position", "face", "info"].map((k) => g.getAttribute(k)) as [typeof g.attributes.position, typeof g.attributes.position, typeof g.attributes.position];
      let up = 0, down = 0;
      for (let i = 0; i < p.count; i += 3) {
        if (info.getZ(i) !== 1 || Math.abs(f.getZ(i)) > 500) continue; // 1: links and treads. The flank of a belt has no size.
        const at = [0, 1, 2].map((k) => ({ y: p.getY(i + k), z: p.getZ(i + k), q: f.getW(i) < 0 ? f.getY(i + k) : f.getX(i + k), nz: g.getAttribute("normal").getY(i + k) }));
        const [a, b] = [at[0]!, at.slice(1).sort((m, n) => Math.abs(n.q - at[0]!.q) - Math.abs(m.q - at[0]!.q))[0]!], ahead = (b.z - a.z) * (b.q - a.q); // the shader moves the links towards a greater q
        if (at[0]!.nz > 0.8) { up++; expect([id, part, "above", ahead > 0]).toEqual([id, part, "above", true]); }
        if (at[0]!.nz < -0.8) { down++; expect([id, part, "below", ahead < 0]).toEqual([id, part, "below", true]); }
      }
      const drives = part === "body" && !!g.userData.track;
      expect([id, part, up > 0, down > 0]).toEqual([id, part, drives, drives]);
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
});
