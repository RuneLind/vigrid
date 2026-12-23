import { expect, test } from "bun:test";
import { Particles } from "../src/render/fx.ts";

/** What an explosion at this height makes, over land at height 10. Shape 2 is a glow that lies on the ground. */
const made = (y: number, big: number) => { const fx = new Particles(), out: { y: number; shape: number; size: number }[] = [], a = fx.mesh.geometry.getAttribute("aPos"), d = fx.mesh.geometry.getAttribute("aSiz"); fx.update(1); fx.boom(50, y, 50, big, 10); for (let i = 0; i < a.count; i++) if (a.getW(i) === 1) out.push({ y: a.getY(i), shape: d.getW(i), size: d.getX(i) }); return out; };

test("an explosion lights up the ground under it, and only when it is near enough", () => {
  for (const big of [0.5, 1.2, 2.4, 7]) {
    const low = made(14, big).filter((p) => p.shape === 2);
    expect([big, low.map((p) => p.y)]).toEqual([big, [11]]); // on the ground, not where it went off
    expect([big, made(10 + 60 * big, big).filter((p) => p.shape === 2)]).toEqual([big, []]);
    expect(made(10 + 60 * big, big).length).toBe(made(14, big).length - 1); // the rest of it is the same up there
  }
});
