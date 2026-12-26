import { describe, expect, test } from "bun:test";
import { Matrix4, Vector3 } from "three";
import { Gait } from "../src/render/legs.ts";
import { model } from "../src/render/models.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";

const turn = (a: number, b: number, k: number) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; };
const WALK = ["commander", "jotun", "fenrir"] as const;
type Seen = { feet: Vector3[]; body: Vector3; /** how high each foot is above where it stands */ high: number[]; /** how much higher the body is than the match has it */ up: number };

/** A unit on legs, drawn 60 times a second as in the game. `each` gets every picture. */
/** On normal map 7, where a ridge and a mountain lie beside the commander. */
function walker(id: (typeof WALK)[number]) {
  const s = new Sim(7, [{ name: "a" }, { name: "b" }]), c = s.commander(0)!, u: Unit = id === "commander" ? c : s.spawn(id, 0, c.x + 70, c.z + 20, 1), g = new Gait(s), l = model(id).legs!;
  let acc = 0, apart = 0;
  g.tick(u, l);
  const look = (a: number): Seen => {
    const h = turn(u.pheading, u.heading, a), w = g.sway(u, l, a), at = (p: number, q: number) => p + (q - p) * a, joints: Record<string, Matrix4[]> = { thigh: [], shin: [], foot: [] };
    const body = new Matrix4().makeRotationY(h).setPosition(at(u.px, u.x) + Math.cos(h) * w.side, at(u.py, u.y) + w.up, at(u.pz, u.z) - Math.sin(h) * w.side);
    g.pose(u, l, body, a, 0, (part, m) => { joints[part]!.push(m.clone()); });
    const from = (m: Matrix4) => new Vector3().setFromMatrixPosition(m), end = (m: Matrix4, long: number) => from(m).addScaledVector(new Vector3().setFromMatrixColumn(m, 1), -long);
    l.hips.forEach((hip, i) => {
      const [thigh, shin, foot] = [joints.thigh![i]!, joints.shin![i]!, joints.foot![i]!];
      apart = Math.max(apart, from(thigh).distanceTo(new Vector3(...hip).applyMatrix4(body)), end(thigh, l.thigh).distanceTo(from(shin)), end(shin, l.shin).distanceTo(from(foot)), ...[thigh, shin, foot].map((m) => Math.abs(m.determinant() - 1)));
    });
    const feet = joints.foot!.map(from);
    return { feet, body: from(body), up: w.up, high: feet.map((f) => f.y - s.height(f.x, f.z) - l.ankle) };
  };
  const out = {
    s, u, l, prints: 0,
    /** the largest gap there has been in a joint */
    apart: () => apart,
    run(seconds: number, speed: number, each: (now: Seen) => void) { for (let i = 0; i < (seconds / speed) * 60; i++) { for (acc += speed / 60; acc >= 0.1 - 1e-9; acc -= 0.1) { s.step(); out.prints += g.tick(u, l).length; } each(look(Math.min(1, acc / 0.1))); } },
    /** how far each foot is from where it belongs when the unit stands */
    off(now: Seen) { const sn = Math.sin(u.heading), cs = Math.cos(u.heading); return l.rest.map(([a, b], i) => Math.hypot(u.x + a * cs + b * sn - now.feet[i]!.x, u.z - a * sn + b * cs - now.feet[i]!.z)); },
  };
  return out;
}

describe("units on legs", () => {
  test("a foot on the ground stays where it is while the body walks over it, and no joint comes apart", () => {
    for (const id of WALK) for (const speed of [0.5, 1, 4]) {
      const w = walker(id), { s, u } = w, most = { commander: [4, 15], jotun: [7, 20], fenrir: [4.5, 20] }[id] as [number, number], down = w.l.hips.map(() => 0), from = { x: u.x, z: u.z };
      s.issue(0, { c: "order", units: [u.id], order: { t: "move", x: u.x + (id === "jotun" ? 260 : 330), z: u.z + (id === "jotun" ? 240 : 260) } }); // over a ridge, and round a mountain
      let last: Seen | undefined, slid = 0, fast = 0, under = 0, up = 0, frames = 0, bare = 0, jolt = 0;
      w.run(20, speed, (now) => {
        frames++;
        now.high.forEach((h, i) => {
          down[i] = h < 0.03 ? down[i]! + 1 : 0; under = Math.min(under, h); up = Math.max(up, h);
          if (!last) return;
          const d = Math.hypot(now.feet[i]!.x - last.feet[i]!.x, now.feet[i]!.z - last.feet[i]!.z);
          if (down[i]! > 6 / speed + 1) slid = Math.max(slid, d); // it slides in a little as it comes down
          fast = Math.max(fast, (d * 60) / speed);
        });
        if (now.high.every((h) => h > 0.7)) bare++;
        if (last) jolt = Math.max(jolt, (Math.abs(now.up - last.up) * 60) / speed);
        last = now;
      });
      expect(Math.hypot(u.x - from.x, u.z - from.z)).toBeGreaterThan(150);
      expect([id, speed, w.apart() < 0.001, under > -0.01, slid < 0.02, up > w.l.lift * 0.6]).toEqual([id, speed, true, true, true, true]);
      expect([id, speed, fast < u.def.speed * most[0], jolt < most[1], bare]).toEqual([id, speed, true, true, 0]); // neither feet nor body jump, and it never flies
      expect([id, speed, w.prints > 15, frames > 100]).toEqual([id, speed, true, true]);
    }
  });

  test("when it speeds up in the middle of a step, the foot in the air hurries, so that the other one is not left behind", () => {
    type Foot = { to: { x: number }; start: number; dur: number };
    for (const id of WALK) {
      const { s, u, l } = walker(id);
      let all = 0;
      for (let phase = 0; phase < 8; phase++) { // it goes slowly at first, and starts to run at any time in a step
        const g = new Gait(s);
        let behind = 0;
        u.heading = u.pheading = Math.PI / 2; g.tick(u, l);
        for (let i = 0; i < 40; i++) {
          s.tick++; u.x += (i < 12 + phase ? 0.12 : 1) * u.def.speed * 0.1; g.tick(u, l);
          (g as unknown as { all: Map<number, { feet: Foot[] }> }).all.get(u.id)!.feet.forEach((f, k) => { if (i > 11 && f.start + f.dur <= s.tick * 0.1) behind = Math.max(behind, u.x + l.rest[k]![1] - f.to.x); });
        }
        all += behind / l.stride / 8;
      }
      expect([id, all > 0.4, all < 0.7]).toEqual([id, true, true]);
    }
  });

  test("they step round when the body turns, and stand as they should when it has stopped", () => {
    for (const id of WALK) {
      const w = walker(id), { u } = w, x = u.x, z = u.z;
      let far = 0, end: Seen | undefined;
      w.run(4, 1, (now) => {
        u.x = u.px = x; u.z = u.pz = z; u.orders = [];
        u.pheading = u.heading; if (w.s.tick < 14) u.heading += 0.03; // a good half turn altogether
        far = Math.max(far, ...w.off(now)); end = now;
      });
      expect([id, w.prints > 3, far < Math.hypot(...w.l.rest[0]!) * 1.6, Math.max(...w.off(end!)) < w.l.stride * 0.2, end!.high.every((h) => Math.abs(h) < 0.01)]).toEqual([id, true, true, true, true]);
    }
  });

  test("they bend their knees on a slope, so that no foot hangs in the air", () => {
    const { s, u, l } = walker("commander"), places: number[] = [];
    let steep = 0, bent = 0;
    for (let k = 0; k < 300; k++) {
      const x = 100 + ((k * 0.7548776662) % 1) * 1850, z = 100 + ((k * 0.569840291) % 1) * 1850, slope = Math.hypot(s.height(x + 6, z) - s.height(x - 6, z), s.height(x, z + 6) - s.height(x, z - 6)) / 12;
      if (s.height(x, z) < 1 || slope > 0.6) continue; // nobody walks there
      const g = new Gait(s);
      u.x = u.px = x; u.z = u.pz = z; u.y = u.py = s.height(x, z); u.heading = u.pheading = k;
      for (let i = 0; i < 30; i++) { s.tick++; g.tick(u, l); }
      const { up, side } = g.sway(u, l, 1);
      g.pose(u, l, new Matrix4().makeRotationY(k).setPosition(x + Math.cos(k) * side, u.y + up, z - Math.sin(k) * side), 1, 0, (part, m) => { if (part === "foot") places.push(m.elements[13]! - s.height(m.elements[12]!, m.elements[14]!) - l.ankle); });
      if (slope > 0.35) { steep++; if (up < -0.2) bent++; } else if (slope < 0.02) expect(up).toBeGreaterThan(-0.05); // upright where it is level
    }
    expect([steep > 20, bent > steep / 2, places.length > 400, Math.min(...places) > -0.01, Math.max(...places) < 0.2]).toEqual([true, true, true, true, true]);
  });

  test("nobody steps while the match stands, or on being seen again somewhere else", () => {
    const w = walker("commander"), { s, u, l } = w, g = new Gait(s);
    expect(g.tick(u, l)).toEqual([]); expect(g.tick(u, l)).toEqual([]);
    s.tick++; u.x += 200; expect(g.tick(u, l)).toEqual([]);
    s.tick++; expect(g.tick(u, l)).toEqual([]);
    expect(g.sway(u, l, 0.5)).toEqual({ up: 0, side: 0, tip: 0 });
  });

  test("a unit that is still being made stands on the floor it is made on", () => {
    for (const id of WALK) {
      const { s, l } = walker(id), at: number[] = [];
      new Gait(s).pose(null, l, new Matrix4().makeTranslation(700, 45, 600), 1, 45, (part, m) => { if (part === "foot") at.push(m.elements[13]! - l.ankle); });
      expect(at.map((y) => Math.round(y * 1000) / 1000)).toEqual(l.hips.map(() => 45));
    }
  });
});
