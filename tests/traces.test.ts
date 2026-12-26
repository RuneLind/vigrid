import { describe, expect, test } from "bun:test";
import type * as THREE from "three";
import { Particles } from "../src/render/fx.ts";
import { Traces } from "../src/render/traces.ts";
import type { Woods } from "../src/render/woods.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";
import { sameLuck } from "./luck.ts";

sameLuck();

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

type Made = { dust: number; wear: number; speed: number };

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

  test("goes at the pace of the match", () => {
    const [half, one, four] = [0.5, 1, 4].map((speed) => { const m = show(speed); m.run(2 / speed); const was = m.tanks.map((u) => u.speed), made = m.run(9 / speed); return { ...made, speed: was[0]! }; }) as unknown as [Made, Made, Made];
    // tracks wear off a little every 150 / 255 seconds of the match, however fast it goes
    for (const m of [half, one, four]) expect(Math.abs(m.wear - 9 / (150 / 255))).toBeLessThan(1.01);
    // four tanks throw up as much dust in the same stretch at half speed, so half as much a second; at high speed there is no more a second than at normal speed
    const want = 4 * one.speed * 0.13 * 9;
    for (const m of [half, one]) expect(Math.abs(m.dust / want - 1)).toBeLessThan(0.35);
    expect(four.dust / one.dust).toBeLessThan(0.5);
  });

  test("a wreck burns for 22 seconds of the match, less and less", () => {
    for (const speed of [1, 4]) {
      const m = show(speed), wrecks = Array.from({ length: 12 }, (_, i) => m.s.spawn("tank", 0, m.b.x + 60 + i, m.b.z, 1));
      m.tanks.forEach((u) => { u.dead = true; });
      for (const w of wrecks) (m.s as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(w, 1e6, 1);
      // flames and smoke of one wreck in a second, in stretches of so many seconds of the match
      const [start, middle, , end, last, after] = [5, 6, 5, 4, 2.3, 5].map((t) => m.run(t / speed).dust / (t / speed) / 12) as [number, number, number, number, number, number];
      expect([speed, start > 20, start < 33, middle < start, end > 1.5, end < start / 2, last < end, last > 0, after]).toEqual([speed, true, true, true, true, true, true, true, 0]);
    }
  });

  test("a wreck glows and burns less and less, and not at all where the player does not see it", () => {
    const m = show(), v = m.s.spawn("tank", 1, m.b.x + 60, m.b.z, 1);
    (m.s as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(v, 1e6, 0);
    m.run(0.2);
    const w = [...m.s.wrecks.values()][0]!;
    /** Seconds of the match, seen by a player or by one who watches both sides (-1): how hot the wreck is after them, and how much fire and smoke came from it. */
    const watch = (viewer: number, sees: boolean, seconds: number) => {
      const was = m.n.dust;
      for (let i = 0; i < seconds * 10; i++) { m.s.tick++; m.s.players[0]!.visible.fill(sees ? 1 : 0); m.t.frame(0, 0.1, viewer); m.t.fire(w, 0); }
      return [m.t.heat(w), m.n.dust - was] as [number, number];
    };
    const [fresh, much] = watch(0, true, 2); expect([Math.abs(fresh - 0.9) < 0.02, much > 20]).toEqual([true, true]);
    expect(watch(0, false, 2)).toEqual([0, 0]);
    const [both, some] = watch(-1, false, 2); expect([Math.abs(both - 0.72) < 0.02, some > 15]).toEqual([true, true]);
    expect(watch(0, true, 17)[0]).toBe(0);
    expect(watch(0, true, 2)).toEqual([0, 0]); // burnt out
  });

  test("a burning wreck has flames, smoke and a glow on the ground", () => {
    const m = show(), wreck = m.s.spawn("tank", 0, m.b.x + 60, m.b.z, 1), made = { flame: 0, smoke: 0, glow: 0 };
    (m.s as unknown as { hurt(v: Unit, dmg: number, by: number): void }).hurt(wreck, 1e6, 1);
    for (const u of m.tanks) u.dead = true;
    m.fx.extra = (...a) => { made[a[14] === 2 ? "glow" : a[13] ? "flame" : "smoke"]++; };
    m.run(5);
    expect([made.flame > 40, made.smoke > 12, made.glow > 5]).toEqual([true, true, true]);
  });

  test("no track across a stretch that nobody saw, or after a jump", () => {
    const s = new Sim(7, [{ name: "a" }, { name: "b" }]), c = s.commander(0)!, t = new Traces(s, new Particles()), u = s.spawn("tank", 1, c.x + 60, c.z, 1), made: number[] = [], see = (on: boolean) => { s.players[0]!.visible.fill(on ? 1 : 0); };
    t.marks.track = (a, b) => { made.push(Math.hypot(b.x - a.x, b.z - a.z)); };
    const go = (far: number) => { u.z += far; s.tick++; t.frame(0, 0.1, 0); };
    see(true); go(0); go(4); expect(made).toEqual([4]);
    see(false); for (let i = 0; i < 5; i++) go(4);
    see(true); go(4); go(4); expect(made).toEqual([4, 4]);
    go(200); go(4); expect(made).toEqual([4, 4, 4]);
  });

  test("tracks go when another player looks at the land, and new ones are left for that one", () => {
    const m = show(), made: string[] = [], paint = () => m.t.paint({ autoClear: true, setRenderTarget() {}, setClearColor() {}, clear() { made.push("clear"); }, render() { made.push("draw"); } } as unknown as THREE.WebGLRenderer);
    m.t.frame(0, 0.1, 0); m.t.marks.scorch(100, 100, 5, 1); paint(); m.t.marks.scorch(100, 100, 5, 1); paint();
    expect(made.splice(0)).toEqual(["clear", "draw", "draw"]);
    m.t.marks.scorch(100, 100, 5, 1); m.t.forget();
    expect((m.t.marks as unknown as { n: number }).n).toBe(0);
    paint(); expect(made.splice(0)).toEqual(["clear", "draw"]);
    m.t.marks.scorch(100, 100, 5, 1); paint(); expect(made).toEqual(["draw"]);
  });

  test("tracks behind belts and wheels, one foot after the other behind legs, and nothing behind what is out of sight", () => {
    const s = new Sim(7, [{ name: "a" }, { name: "b" }]), c = s.commander(0)!, t = new Traces(s, new Particles()), made: { k: string; x: number; z: number; side: number }[] = [];
    t.marks.track = (a, b) => { made.push({ k: "track", x: b.x, z: b.z, side: Math.hypot(b.x - a.x, b.z - a.z) }); };
    t.marks.foot = (x, z, _, w) => { made.push({ k: "foot", x, z, side: w }); };
    const walk = (id: "tank" | "commander" | "jotun" | "fenrir", owner: 0 | 1, viewer: number) => {
      const u = id === "commander" ? s.commander(owner)! : s.spawn(id, owner, owner ? 1500 : c.x + 80, owner ? 1500 : c.z + 80, 1);
      u.heading = 0; made.length = 0;
      for (let i = 0; i < 30; i++) { u.z += 2; s.tick++; t.frame(0, 0.1, viewer); }
      const mine = made.filter((m) => Math.abs(m.x - u.x) < u.def.radius * 1.5 && Math.abs(m.z - u.z) < 70);
      return { mine, sides: mine.map((m) => Math.sign(Math.round(m.x - u.x))) };
    };
    const tank = walk("tank", 0, 0);
    expect(tank.mine.every((m) => m.k === "track")).toBe(true);
    expect(tank.mine.reduce((n, m) => n + m.side, 0)).toBeGreaterThan(54); // without holes, along the 58 it drove
    const { sides, mine } = walk("commander", 0, 0);
    expect([mine.length > 4, mine.every((m) => m.k === "foot"), sides.every((v, i) => !i || v === -sides[i - 1]!)]).toEqual([true, true, true]);
    const wide = [mine[0]!.side];
    // on four legs: one in front and the one across from it behind
    for (const [id, far] of [["jotun", 12], ["fenrir", 8]] as const) {
      const w = walk(id, 0, 0), pairs = Array.from({ length: w.mine.length >> 1 }, (_, i) => [i * 2, i * 2 + 1].map((k) => ({ side: w.sides[k]!, z: w.mine[k]!.z })).sort((a, b) => b.z - a.z));
      expect([id, pairs.length > 1, w.mine.length % 2, pairs.every(([a, b]) => a!.side === -b!.side && a!.z - b!.z > far), pairs.every(([a], i) => !i || a!.side === -pairs[i - 1]![0]!.side)]).toEqual([id, true, 0, true, true]);
      for (const v of s.units) if (v.def.id === id) v.dead = true;
      wide.push(w.mine[0]!.side);
    }
    expect(wide).toEqual([2, 5.6, 2.8]); // each as wide as its foot
    expect(walk("tank", 1, 0).mine).toEqual([]);
    expect(walk("tank", 1, -1).mine.length).toBeGreaterThan(5);
  });

  test("what drives over trees pushes them ahead of it, and so does a large explosion, but not one high in the air", () => {
    const s = new Sim(7, [{ name: "a" }, { name: "b" }]), c = s.commander(0)!, felled: number[][] = [], t = new Traces(s, new Particles(), { fell: (...a: number[]) => { felled.push(a.map((v) => Math.round(v * 100) / 100)); } } as unknown as Woods), u = s.spawn("tank", 0, c.x + 60, c.z, 1), y = s.height(c.x, c.z);
    c.dead = true;
    const go = (x: number, z: number, viewer = 0) => { felled.length = 0; u.x += x; u.z += z; s.tick++; t.frame(0, 0.1, viewer); return felled.map(([, , r, dx, dz]) => [r! > 2, dx, dz]); };
    go(0, 0); expect([go(3, 4), go(0, 0), go(-4, 0)]).toEqual([[[true, 0.6, 0.8]], [], [[true, -1, 0]]]);
    felled.length = 0; t.scorch(c.x, y + 4, c.z, 0.9); t.scorch(c.x, y + 60, c.z, 2); expect(felled).toEqual([]);
    t.scorch(c.x, y + 4, c.z, 2); expect(felled.map((f) => f.length)).toEqual([3]); // in all directions
  });

  test("a heavy foot throws up dust as it comes down, but not in water", () => {
    const dust = (id: "scout" | "commander" | "jotun" | "fenrir", wet = false) => {
      const s = new Sim(7, [{ name: "a" }, { name: "b" }]), c = s.commander(0)!, fx = new Particles(), t = new Traces(s, fx), u = id === "commander" ? c : s.spawn(id, 0, c.x + 80, c.z + 80, 1);
      let n = 0, feet = 0;
      fx.extra = () => { n++; }; const foot = t.marks.foot.bind(t.marks); t.marks.foot = (...a) => { feet++; foot(...a); };
      if (wet) s.height = () => 0;
      if (u !== c) c.dead = true;
      for (let i = 0; i < 30; i++) { u.z += 2; s.tick++; t.frame(0, 0.1, 0); }
      return feet ? n / feet : n;
    };
    expect([dust("scout"), dust("commander") > 0, dust("jotun") > 2 * dust("commander"), dust("fenrir") > 2 * dust("commander"), dust("jotun", true)]).toEqual([0, true, true, true, 0]);
  });

  test("burnt ground only where something big enough went off near it", () => {
    const s = new Sim(7, [{ name: "a" }, { name: "b" }]), c = s.commander(0)!, t = new Traces(s, new Particles()), y = s.height(c.x, c.z), burnt: number[] = [];
    t.marks.scorch = (_x, _z, r, strength) => { burnt.push(r); expect([strength > 0.4, strength <= 1]).toEqual([true, true]); };
    t.scorch(c.x, y + 4, c.z, 0.4); t.scorch(c.x, y + 40, c.z, 2); expect(burnt).toEqual([]);
    t.scorch(c.x, y + 4, c.z, 0.5); t.scorch(c.x, y + 14, c.z, 2); expect(burnt).toEqual([7, 19]);
    const water = Array.from({ length: 128 * 128 }, (_, i) => [(i % 128) * 16 + 8, Math.floor(i / 128) * 16 + 8] as const).find(([x, z]) => s.height(x, z) === 0)!;
    t.scorch(water[0], 1, water[1], 2); expect(burnt.length).toBe(2);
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
      const m = show(speed); // at normal speed and 60 frames a second a tank drives more than half a link in each
      m.run(2 / speed); m.steps.length = 0; m.run(3 / speed);
      expect(m.steps.length).toBeGreaterThan(100);
      expect([speed, Math.min(...m.steps) > 0.03, Math.max(...m.steps) < 0.4]).toEqual([speed, true, true]);
    }
  });

  test("belts roll back when the unit drives backwards, slow or fast", () => {
    for (const step of [0.1, 0.3, 0.6]) {
      const s = new Sim(7, [{ name: "a" }, { name: "b" }]), u = s.commander(0)!, t = new Traces(s, new Particles()), at = [0, 1, 2, 3].map((i) => t.roll(u, 500, 500 - i * step, 0));
      for (let i = 1; i < 4; i++) { const seen = ((at[i]! - at[i - 1]! + 1.425) % 0.95) - 0.475; expect([step, seen < -0.09, seen > -0.4]).toEqual([step, true, true]); }
    }
  });

  test("a match at high speed throws up no more dust a second than one at normal speed", () => {
    const [slow, fast] = [1, 4].map((speed) => { const m = show(speed); m.run(1 / speed); return m.run(6 / speed + 1).dust / (6 / speed + 1); }) as [number, number];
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
    let time = 0, sent = 0, made = 0;
    const set = lists(fx)[0]!.setXYZW.bind(lists(fx)[0]!); lists(fx)[0]!.setXYZW = (...a) => { made++; return set(...a); };
    for (let i = 0; i < 700; i++) {
      fx.update((time += 1 / 60));
      if (i % 9) for (let k = 0; k < 4; k++) fx.boom(i, k, 0, 1.2, 0);
      if (i % 4) for (let k = 0; k < 30; k++) dust(fx, 0.2);
      for (const a of lists(fx)) a.clearUpdateRanges(); // as three.js does once it has sent them
      fx.update(time);
      lists(fx).forEach((a, k) => { for (const r of a.updateRanges) { card[k]!.set((a.array as Float32Array).subarray(r.start, r.start + r.count), r.start); if (!k) sent += r.count / 4; } });
      if (i % 5 === 0) lists(fx).forEach((a, k) => expect(Buffer.compare(Buffer.from(card[k]!.buffer), Buffer.from((a.array as Float32Array).buffer))).toBe(0));
    }
    expect(sent).toBeGreaterThan(30000); // both rings have gone round
    expect(sent).toBeLessThan(made * 1.3); // and little that was sent before
  });

  test("dust thins out as there is more of it, never takes the place of what still lives, and comes back", () => {
    const fx = new Particles(), [born, life] = lists(fx) as [THREE.InstancedBufferAttribute, THREE.InstancedBufferAttribute], set = born.setXYZW.bind(born), random = Math.random;
    let time = 0, cut = 0, made = 0;
    born.setXYZW = (i, ...v) => { made++; if (born.getW(i) >= 0 && born.getW(i) + life.getW(i) > time) cut++; return set(i, ...v); };
    const burst = (n: number) => { made = 0; fx.update(time); for (let i = 0; i < n; i++) dust(fx, 2); return made / n; };
    expect(burst(1000)).toBe(1);
    burst(14000);
    expect(burst(1000)).toBeLessThan(0.5);
    Math.random = () => 0; // luck lets everything in
    try { burst(30000); } finally { Math.random = random; }
    expect(cut).toBe(0);
    time += 1; expect(burst(1000)).toBeLessThan(0.05);
    time += 1.5; expect(burst(1000)).toBe(1);
  });

  test("what is still to come keeps its place, and shows at its time", () => {
    const fx = new Particles(), [born] = lists(fx) as [THREE.InstancedBufferAttribute], waiting = () => { let n = 0; for (let i = 0; i < born.count; i++) if (born.getX(i) === 77) n++; return n; };
    fx.update(1);
    for (let i = 0; i < 50; i++) { fx.add(77, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 1, 1, 1, 1, 0, 3); fx.extra(77, 0, 0, 0, 0, 0, 0.5, 1, 1, 0, 1, 1, 1, 1, 0, 3); }
    for (let i = 0; i < born.count; i++) if (born.getX(i) === 77) expect(born.getW(i)).toBe(4);
    expect(waiting()).toBe(100);
    for (let i = 1; i < 170; i++) { fx.update(1 + i / 60); for (let k = 0; k < 400; k++) { fx.add(0, 0, 0, 0, 0, 0, 0.1, 1, 1, 0, 1, 1, 1, 1); fx.extra(0, 0, 0, 0, 0, 0, 0.1, 1, 1, 0, 1, 1, 1, 1); } } // both rings go round
    expect(waiting()).toBe(100);
    fx.update(5); for (let n = 0; n < 5; n++) { fx.update(5 + n); for (let k = 0; k < 10000; k++) { fx.add(0, 0, 0, 0, 0, 0, 0.1, 1, 1, 0, 1, 1, 1, 1); fx.extra(0, 0, 0, 0, 0, 0, 0.1, 1, 1, 0, 1, 1, 1, 1); } }
    expect(waiting()).toBe(0);
  });
});
