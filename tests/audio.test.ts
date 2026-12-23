import { describe, expect, test } from "bun:test";
import { AGAIN, Voices, alertFor, falloff, fresh, listen, workshop, type Cue, type Ear } from "../src/audio/mix.ts";
import { RATE, RECIPES, render } from "../src/audio/synth.ts";
import { Rng } from "../src/sim/rng.ts";
import { Sim, type Fx } from "../src/sim/sim.ts";

const duel = () => { const s = new Sim(7, [{ name: "a" }, { name: "b" }]); s.step(); s.fx.length = 0; return s; };
const ear = (x: number, z: number, dist = 260): Ear => ({ x, z, dist, wide: dist * 0.7 });
const hear = (s: Sim, e: Ear, fx: Fx[], viewer = 0): Cue[] => { s.fx = fx; return listen(s, viewer, e, new Rng(1).next.bind(new Rng(1))); };
const shot = (x: number, z: number, kind: "laser" | "shell" | "arty" | "missile" | "bomb" = "shell", big = 0.72): Fx => ({ k: "muzzle", kind, x, y: 0, z, big });
const boom = (x: number, z: number, big: number): Fx => ({ k: "boom", x, y: 0, z, big });

describe("what is heard", () => {
  const s = duel(), b = s.commander(0)!, foe = s.commander(1)!, here = ear(b.x, b.z), far = ear(b.x, b.z, 2750);
  const id = (f: Fx, e = here) => hear(s, e, [f]).map((c) => c.id);

  test("each weapon and size of explosion has its own sound", () => {
    expect(id(shot(b.x, b.z, "laser", 0.5))).toEqual(["zap"]);
    expect(id(shot(b.x, b.z, "laser", 2.2))).toEqual(["lance"]);
    expect(id(shot(b.x, b.z, "shell"))).toEqual(["cannon"]);
    expect(id(shot(b.x, b.z, "arty"))).toEqual(["howitzer"]);
    expect(id(shot(b.x, b.z, "missile"))).toEqual(["rocket"]);
    expect(id(shot(b.x, b.z, "bomb"))).toEqual(["bombs"]);
    expect([0.5, 1.3, 2.6, 7].flatMap((big) => id(boom(b.x, b.z, big)))).toEqual(["hit", "blast", "collapse", "doom"]);
    const beam = (big: number): Fx => ({ k: "beam", owner: 0, x0: b.x, y0: 0, z0: b.z, x1: b.x + 50, y1: 0, z1: b.z, big });
    expect(id(beam(4))).toEqual(["overcharge"]);
    expect(id(beam(0.5))).toEqual([]); // its muzzle is heard already
  });

  test("your own finished units are heard, big buildings are left to the alert", () => {
    const done = (def: "tank" | "solar" | "land_factory", owner = 0): Fx => ({ k: "done", owner, x: b.x, z: b.z, def });
    expect(id(done("tank"))).toEqual(["ready"]);
    expect(id(done("solar"))).toEqual(["built"]);
    expect(id(done("land_factory"))).toEqual([]);
    expect(id(done("tank", 1))).toEqual([]);
    expect(alertFor({ kind: "built", def: "land_factory" })).toBe("built");
    expect(alertFor({ kind: "built", def: "solar" })).toBeNull();
  });

  test("volume falls with distance, and the far side of the map is silent", () => {
    const at = (d: number) => hear(s, ear(b.x, b.z, d), [shot(b.x, b.z)])[0]?.gain ?? 0;
    expect(at(75)).toBeGreaterThan(at(260));
    expect(at(260)).toBeGreaterThan(at(700) * 2);
    expect(at(700)).toBeGreaterThan(0);
    expect(hear(s, ear(b.x + 1500, b.z), [shot(b.x, b.z)])).toEqual([]);
    expect(falloff(0)).toBe(1);
  });

  test("the whole map in view: only big explosions", () => {
    const all: Fx[] = [shot(b.x, b.z, "laser"), shot(b.x, b.z, "laser", 2.2), shot(b.x, b.z), shot(b.x, b.z, "arty"), shot(b.x, b.z, "missile"), shot(b.x, b.z, "bomb", 1.6), boom(b.x, b.z, 0.5), boom(b.x, b.z, 1.4), { k: "done", owner: 0, x: b.x, z: b.z, def: "tank" }];
    expect(hear(s, far, all)).toEqual([]);
    expect(hear(s, far, [...all, boom(b.x, b.z, 3.05)]).map((c) => c.id)).toEqual(["collapse"]);
    expect(id(boom(b.x, b.z, 7), far)).toEqual(["doom"]);
  });

  test("left on screen is left in the ears", () => {
    const pan = (dx: number) => hear(s, here, [shot(b.x + dx, b.z)])[0]!.pan;
    expect(pan(0)).toBe(0);
    expect(pan(-90)).toBeLessThan(-0.3);
    expect(pan(90)).toBeCloseTo(-pan(-90));
    expect(pan(170)).toBeLessThanOrEqual(0.8);
  });

  test("what the fog hides is not heard, not even close to it", () => {
    expect(s.sees(0, foe)).toBe(false);
    const there = ear(foe.x, foe.z), fx = () => [shot(foe.x, foe.z), boom(foe.x, foe.z, 7), { k: "beam", owner: 1, x0: foe.x, y0: 0, z0: foe.z, x1: foe.x, y1: 0, z1: foe.z, big: 4 } as Fx];
    expect(hear(s, there, fx())).toEqual([]);
    expect(hear(s, there, fx(), -1).map((c) => c.id)).toEqual(["cannon", "doom", "overcharge"]); // a spectator hears all
    foe.job = b.job = { id: foe.id } as never;
    expect(workshop(s, 0, there).gain).toBe(0);
    expect(workshop(s, 1, there).gain).toBeGreaterThan(0.05);
    foe.job = b.job = null;
    expect(workshop(s, 1, there).gain).toBe(0);
  });

  test("a salvo becomes a few louder sounds, spread between two steps of the match", () => {
    const one = hear(s, here, [shot(b.x, b.z)])[0]!, many = hear(s, here, Array.from({ length: 40 }, () => shot(b.x, b.z)));
    expect(many.length).toBe(3);
    expect(many.reduce((a, c) => a + c.gain ** 2, 0)).toBeGreaterThan((one.gain * 1.8) ** 2);
    expect(many.reduce((a, c) => a + c.gain ** 2, 0)).toBeLessThan((one.gain * 2.3) ** 2);
    for (const c of many) expect(c.delay).toBeLessThanOrEqual(0.1);
    expect(new Set(many.map((c) => c.delay)).size).toBe(3);
    // left and right stay apart
    expect(hear(s, here, [shot(b.x - 150, b.z), shot(b.x + 150, b.z)]).length).toBe(2);
  });
});

test("the player is told about the commander and the base, not about every tank", () => {
  expect(alertFor({ kind: "attacked", def: "commander" })).toBe("alarm");
  expect(alertFor({ kind: "attacked", def: "solar" })).toBe("warning");
  expect(alertFor({ kind: "lost", def: "engineer" })).toBe("warning");
  expect(alertFor({ kind: "attacked", def: "tank" })).toBeNull();
  expect(alertFor({ kind: "killed", def: "commander" })).toBeNull();
  expect(AGAIN.alarm).toBeGreaterThan(5);
});

test("shots an instant after the same shots are left out, other sounds are not", () => {
  const cue = (id: Cue["id"], pan = 0): Cue => ({ id, gain: 1, pan, rate: 1, far: 0, delay: 0 }), last = new Map<string, number>();
  expect(fresh([cue("zap"), cue("zap")], last, 1).length).toBe(2); // one salvo
  expect(fresh([cue("zap"), cue("zap", 0.8), cue("hit")], last, 1.03).length).toBe(2);
  expect(fresh([cue("zap")], last, 1.1).length).toBe(1);
});

test("the number of sounds is limited, and only a clearly louder one gets in", () => {
  const v = new Voices(8);
  for (let i = 0; i < 6; i++) expect(v.take("zap", 0.2 + i / 100, 0, 1)!.drop).toBe(0);
  expect(v.take("zap", 0.22, 0, 1)).toBeNull(); // enough of these
  expect(v.take("zap", 0.9, 0, 1)!.drop).toBe(1); // the quietest makes room
  expect(v.take("hit", 0.5, 0, 5)!.drop).toBe(0);
  expect(v.take("hit", 0.5, 0, 5)!.drop).toBe(0);
  expect(v.count).toBe(8);
  expect(v.take("doom", 0.21, 0, 1)).toBeNull(); // full
  expect(v.take("doom", 2, 0, 1)!.drop).toBe(2);
  expect(v.count).toBe(8);
  expect(v.take("zap", 0.01, 1.5, 1)!.drop).toBe(0); // the short ones are over
  expect(v.count).toBe(3);
});

test("every sound is clean: no gaps, clicks, clipping or constant offset, and the same every time", () => {
  for (const id of Object.keys(RECIPES) as (keyof typeof RECIPES)[]) {
    const y = render(id), n = y.length, d = RECIPES[id];
    let peak = 0, sum = 0, step = 0;
    for (let i = 0; i < n; i++) { const v = y[i]!; if (!Number.isFinite(v)) throw new Error(`${id}: sample ${i} is ${v}`); peak = Math.max(peak, Math.abs(v)); sum += v; if (i) step = Math.max(step, Math.abs(v - y[i - 1]!)); }
    expect(n).toBe(Math.round(d.len * RATE));
    expect(peak).toBeCloseTo(0.95, 3);
    expect(Math.abs(sum / n)).toBeLessThan(0.01);
    if (d.loop) expect(Math.abs(2 * y[0]! - y[1]! - y[n - 1]!)).toBeLessThan(0.02); // the line goes on where it left off
    else { expect(Math.abs(y[0]!)).toBeLessThan(0.02); expect(Math.abs(y[n - 1]!)).toBeLessThan(0.001); }
  }
  expect(render("zap", 1)).toEqual(render("zap", 1));
  expect(render("zap", 1)).not.toEqual(render("zap", 2));
});
