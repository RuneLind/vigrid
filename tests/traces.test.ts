import { describe, expect, test } from "bun:test";
import type * as THREE from "three";
import { Particles } from "../src/render/fx.ts";
import { Traces } from "../src/render/traces.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";

/** A match with a few tanks on the move and a wreck, drawn at so many frames a second. It counts what is made. */
function show(speed = 1, fps = 60) {
  const s = new Sim(7, [{ name: "a" }, { name: "b" }]), b = s.commander(0)!, tanks = [0, 1, 2, 3].map((i) => s.spawn("tank", 0, b.x - 60 + i * 30, b.z + 60, 1)), fx = new Particles(), t = new Traces(s, fx), n = { dust: 0, marks: 0, wear: 0 };
  s.issue(0, { c: "order", units: tanks.map((u) => u.id), order: { t: "move", x: b.x - 500, z: b.z + 400 } });
  for (const k of ["add", "extra"] as const) if (k in fx) { const f = (fx as unknown as Record<string, (...a: number[]) => void>)[k]!.bind(fx); Object.assign(fx, { [k]: (...a: number[]) => { n.dust++; f(...a); } }); }
  const track = t.marks.track.bind(t.marks); t.marks.track = (...a) => { n.marks++; track(...a); };
  const wear = (t.marks as unknown as { wear: THREE.Mesh }).wear;
  const gl = { autoClear: true, setRenderTarget() {}, setClearColor() {}, clear() {}, render() { if (wear.visible) n.wear++; } } as unknown as THREE.WebGLRenderer;
  let acc = 0, time = 0;
  const steps: number[] = [];
  const show = {
    s, t, fx, n, tanks, b,
    /** how far the belts have rolled since the last frame: they are shown within one link */
    rolled: new Map<Unit, number>(),
    /** and in each frame, as the eye sees it: more than half a link forwards looks like going backwards */
    steps,
    /** @param on does the match go on? @returns what was made meanwhile */
    run(seconds: number, on = true) {
      const was = { ...n };
      for (let i = 0; i < seconds * fps; i++) {
        const dt = 1 / fps;
        if (on) for (acc += dt * speed; acc >= 0.1; acc -= 0.1) s.step();
        time += dt;
        t.frame(acc / 0.1, dt, 0);
        for (const u of tanks) { const last = at.get(u) ?? 0, k = Math.min(1, acc / 0.1), now = t.roll(u, u.px + (u.x - u.px) * k, u.pz + (u.z - u.pz) * k, u.heading); at.set(u, now); const step = ((now - last + 1.425) % 0.95) - 0.475; show.rolled.set(u, (show.rolled.get(u) ?? 0) + step); if (on && u.speed > 6) steps.push(step); t.dust(u, u.x, u.y, u.z, u.heading); }
        for (const w of s.wrecks.values()) t.fire(w, 0);
        t.paint(gl);
        fx.update(time);
      }
      return { dust: n.dust - was.dust, marks: n.marks - was.marks, wear: n.wear - was.wear, rolled: Math.max(...tanks.map((u) => Math.abs(show.rolled.get(u)!))) };
    },
  };
  const at = new Map<Unit, number>();
  return show;
}

describe("what driving and fighting leave behind", () => {
  test("stands still while the match does", () => {
    const m = show(), wreck = m.s.spawn("tank", 0, m.b.x + 60, m.b.z, 1);
    (m.s as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(wreck, 1e6, 1);
    const busy = m.run(3);
    expect(m.s.wrecks.size).toBe(1);
    expect([busy.dust > 50, busy.marks > 20, busy.wear > 3, busy.rolled > 50]).toEqual([true, true, true, true]);
    expect(m.tanks.every((u) => u.speed > 6)).toBe(true); // stopped in the middle of it
    const before = m.run(0).rolled;
    expect(m.run(20, false)).toEqual({ dust: 0, marks: 0, wear: 0, rolled: before });
    expect(m.run(1).dust).toBeGreaterThan(10); // and then it goes on, without catching up
    expect(m.run(0).rolled - before).toBeLessThan(80);
  });

  test("belts roll as far as the unit drives, at every speed of the match", () => {
    for (const speed of [0.5, 1, 4]) {
      const m = show(speed, 1200), from = m.tanks.map((u) => ({ x: u.x, z: u.z })), length = m.tanks.map(() => 0);
      for (let i = 0; i < 40; i++) { m.run(0.1 / speed); m.tanks.forEach((u, k) => { length[k]! += Math.hypot(u.x - from[k]!.x, u.z - from[k]!.z); from[k] = { x: u.x, z: u.z }; }); }
      m.tanks.forEach((u, k) => { expect(length[k]!).toBeGreaterThan(80); expect(Math.abs(m.rolled.get(u)! / length[k]! - 1)).toBeLessThan(0.05); });
    }
  });

  test("belts never seem to stand still or run backwards", () => {
    for (const speed of [0.5, 1, 2, 4]) {
      const m = show(speed); // at 60 frames a second a tank drives more than half a link in each
      m.run(2 / speed); m.steps.length = 0; m.run(3 / speed);
      expect(m.steps.length).toBeGreaterThan(100);
      expect([speed, Math.min(...m.steps) > 0.03, Math.max(...m.steps) < 0.4]).toEqual([speed, true, true]);
    }
  });

  test("a match at high speed throws up no more dust a second than one at normal speed", () => {
    const [slow, fast] = [1, 4].map((speed) => { const m = show(speed); m.run(1 / speed); return m.run(2 / speed + 0.5).dust / (2 / speed + 0.5); }) as [number, number];
    expect(slow).toBeGreaterThan(10);
    expect(fast / slow).toBeLessThan(1.8);
  });

  test("dust and wreck fire never cut an explosion short", () => {
    const m = show(), { s, t, fx, b } = m, army = Array.from({ length: 560 }, (_, i) => s.spawn("tank", 0, b.x, b.z, 1)), wrecks = Array.from({ length: 300 }, () => s.spawn("tank", 0, b.x, b.z, 1));
    for (const w of wrecks) (s as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(w, 1e6, 1);
    const [born, life] = ["aPos", "aVel"].map((k) => (fx.mesh.geometry.getAttribute(k) as THREE.InstancedBufferAttribute)) as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute], set = born.setXYZW.bind(born);
    let time = 0, cut = 0, made = 0, faint = 0, small = false;
    born.setXYZW = (i, ...v) => { if (born.getW(i) >= 0 && born.getW(i) + life.getW(i) > time) cut++; if (small) faint++; else made++; return set(i, ...v); };
    for (let i = 0; i < 6 * 60; i++) {
      s.tick += i % 6 ? 0 : 1; time += 1 / 60;
      fx.update(time);
      t.frame((i % 6) / 6, 1 / 60, -1);
      small = true;
      for (const u of army) { u.speed = 60; t.dust(u, u.x, u.y, u.z, 0); }
      for (const w of s.wrecks.values()) t.fire(w, 0);
      small = false;
      for (let k = 0; k < 5; k++) fx.muzzle(0, 0, 0, 0.72, 0);
      if (i % 3) for (let k = 0; k < 2; k++) fx.boom(0, 0, 0, 1.2, 0);
    }
    expect(made).toBeGreaterThan(6 * 3500); // as many as a battle of 560 units makes
    expect(faint).toBeGreaterThan(6 * 1000);
    expect(cut).toBe(0);
  });
});

describe("the list of particles", () => {
  const lists = (fx: Particles) => ["aPos", "aVel", "aCol", "aSiz"].map((k) => fx.mesh.geometry.getAttribute(k) as THREE.InstancedBufferAttribute);
  const dust = (fx: Particles, life: number) => fx.extra(1, 2, 3, 0, 0, 0, life, 1, 1, 0, 0, 0, 0, 0);

  test("what has changed since the last frame, and nothing else, goes to the graphics card", () => {
    const fx = new Particles(), card = lists(fx).map((a) => (a.array as Float32Array).slice());
    let time = 0, sent = 0;
    for (let i = 0; i < 700; i++) {
      fx.update((time += 1 / 60));
      if (i % 9) for (let k = 0; k < 4; k++) fx.boom(i, k, 0, 1.2, 0);
      if (i % 4) for (let k = 0; k < 30; k++) dust(fx, 0.2);
      for (const a of lists(fx)) a.clearUpdateRanges(); // as three.js does once it has sent them
      fx.update(time);
      lists(fx).forEach((a, k) => { for (const r of a.updateRanges) { card[k]!.set((a.array as Float32Array).subarray(r.start, r.start + r.count), r.start); if (!k) sent += r.count / 4; } });
    }
    lists(fx).forEach((a, k) => expect(Buffer.compare(Buffer.from(card[k]!.buffer), Buffer.from((a.array as Float32Array).buffer))).toBe(0));
    expect(sent).toBeGreaterThan(30000); // both rings have gone round
    expect(sent).toBeLessThan(700 * 200);
  });

  test("dust thins out as there is more of it, never takes the place of what still lives, and comes back", () => {
    const fx = new Particles(), [born, life] = lists(fx) as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute], set = born.setXYZW.bind(born), random = Math.random;
    let time = 0, cut = 0, made = 0;
    born.setXYZW = (i, ...v) => { made++; if (born.getW(i) >= 0 && born.getW(i) + life.getW(i) > time) cut++; return set(i, ...v); };
    const burst = (n: number) => { made = 0; fx.update(time); for (let i = 0; i < n; i++) dust(fx, 2); return made / n; };
    expect(burst(1000)).toBe(1);
    burst(8000);
    expect(burst(1000)).toBeLessThan(0.5);
    Math.random = () => 0; // luck lets everything in
    try { burst(30000); } finally { Math.random = random; }
    expect(cut).toBe(0);
    time += 1; expect(burst(1000)).toBeLessThan(0.05);
    time += 1.5; expect(burst(1000)).toBe(1);
  });
});
