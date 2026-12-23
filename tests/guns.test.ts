import { describe, expect, test } from "bun:test";
import { Color, Matrix4, MeshBasicMaterial, Scene } from "three";
import { Batch } from "../src/render/scene.ts";
import { nextMuzzle } from "../src/render/guns.ts";
import { model } from "../src/render/models.ts";
import { DEFS, type DefId } from "../src/sim/defs.ts";
import type { Unit } from "../src/sim/sim.ts";

const ids = Object.keys(DEFS) as DefId[];
const armed = ids.filter((id) => DEFS[id].weapon && model(id).turret);

describe("the flash of a shot", () => {
  /** The corners of the turret, seen from above and along its guns, in front of `front`. */
  const corners = (id: DefId) => { const a = model(id).turret!.getAttribute("position"), out: { x: number; y: number; z: number }[] = []; for (let i = 0; i < a.count; i++) out.push({ x: a.getX(i), y: a.getY(i), z: a.getZ(i) }); const front = Math.max(...out.map((p) => p.z)); return out.filter((p) => p.z > front - 0.4); };
  const unit = (id: DefId, turret: number) => ({ def: DEFS[id], x: 500, y: 20, z: 700, heading: 1, turret }) as Unit;
  const shot = (u: Unit) => { const { def: { id }, turret } = u, [x, y, z] = nextMuzzle(u, { x: 0, y: 0, z: 0 }), dx = x - u.x, dz = z - u.z, sin = Math.sin(turret), cos = Math.cos(turret); return { x: dx * cos - dz * sin, y: y - u.y - model(id).ty!, z: dx * sin + dz * cos }; };

  test("is at the end of a barrel, whichever way the turret points", () => {
    for (const id of armed) for (const turret of [0, 0.7, 2.5, -1.8]) for (let n = 0, u = unit(id, turret); n < 3; n++) {
      const at = shot(u), front = corners(id), near = front.filter((p) => Math.hypot(p.x - at.x, p.y - at.y) < 3.2);
      expect([id, turret, at.z <= Math.max(...front.map((p) => p.z)) + 0.01 && at.z > Math.min(...front.map((p) => p.z)) - 0.01]).toEqual([id, turret, true]);
      // in the middle of what is there: something on each side of it
      expect([id, turret, n, near.some((p) => p.x > at.x), near.some((p) => p.x < at.x), near.some((p) => p.y > at.y), near.some((p) => p.y < at.y)]).toEqual([id, turret, n, true, true, true, true]);
    }
  });

  test("changes barrel from shot to shot where there are two", () => {
    const sides = (id: DefId) => { const u = unit(id, 0.4), v = unit(id, 0.4); return [u, u, v, u, u].map((w) => Math.round(shot(w).x * 2) / 2 + 0); };
    expect(sides("jotun")).toEqual([12.5, -12.5, 12.5, 12.5, -12.5]); // each unit by itself
    expect(sides("raider")).toEqual([1, -1, 1, 1, -1].map((s) => s * Math.abs(sides("raider")[0]!)));
    expect(Math.abs(sides("raider")[0]!)).toBeGreaterThan(0.4);
    expect(sides("commander")).toEqual([8, 8, 8, 8, 8]);
    expect(sides("tank")).toEqual([0, 0, 0, 0, 0]);
    expect(shot(unit("tank", 0)).z).toBeGreaterThan(12);
  });

  test("comes from where the match says when there is no turret", () => {
    expect(nextMuzzle({ def: DEFS.fighter, x: 1, y: 2, z: 3, turret: 0 } as Unit, { x: 7, y: 8, z: 9 })).toEqual([7, 8, 9]);
  });
});

test("a unit is solid all the way up when it is almost finished, and nothing at the start", () => {
  // the shader draws what is below progress x this height, and the rest as a grid of light
  for (const id of ids) for (const [part, g] of [["body", model(id).body], ["turret", model(id).turret]] as const) {
    if (!g) continue;
    const b = new Batch(g, new MeshBasicMaterial(), new Scene(), false), a = g.getAttribute("position");
    b.put(new Matrix4(), new Color(), 0.9995, 0, 0);
    const height = b.mesh.geometry.getAttribute("iInfo").getZ(0);
    let top = -Infinity;
    for (let i = 0; i < a.count; i++) top = Math.max(top, a.getY(i));
    expect([id, part, height * 0.9995 > top * 0.998, height < top * 1.02]).toEqual([id, part, true, true]);
  }
});
