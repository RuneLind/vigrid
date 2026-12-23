import { describe, expect, test } from "bun:test";
import { model } from "../src/render/models.ts";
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
});
