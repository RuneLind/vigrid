import { describe, expect, test } from "bun:test";
import { Color, Euler, Matrix4, MeshBasicMaterial, Scene, Vector3 } from "three";
import { Guns } from "../src/render/guns.ts";
import { KICK } from "../src/render/kit.ts";
import { model, solid } from "../src/render/models.ts";
import { Batch } from "../src/render/scene.ts";
import { DEFS, type DefId } from "../src/sim/defs.ts";
import { Sim, type Fx, type Projectile, type Unit } from "../src/sim/sim.ts";

const ids = Object.keys(DEFS) as DefId[];
const armed = ids.filter((id) => DEFS[id].weapon && model(id).turret);
type Shot = Extract<Fx, { k: "muzzle" }>;
/** How steeply these point up. The others shoot straight ahead. */
const UP: Partial<Record<DefId, number>> = { artillery: 0.5, flak: 0.6, heavy_flak: 0.6, aa_tower: 0.7 };
/** Seen along the guns: x to the left, y up, z to where they shoot. */
const along = (id: DefId, x: number, y: number, z: number) => { const s = Math.sin(UP[id] ?? 0), c = Math.cos(UP[id] ?? 0); return { x, y: y * c - z * s, z: y * s + z * c }; };

describe("where shots start", () => {
  /** The corners of the turret that are foremost, seen along its guns. at: where they are */
  const corners = (id: DefId) => { const a = model(id).turret!.getAttribute("position"), out = Array.from({ length: a.count }, (_, i) => ({ at: new Vector3().fromBufferAttribute(a, i), ...along(id, a.getX(i), a.getY(i), a.getZ(i)) })), front = Math.max(...out.map((p) => p.z)); return out.filter((p) => p.z > front - 0.4); };
  /** A few units by themselves. `shot` gives the flash of the next shot, seen along the gun. */
  const alone = (...list: { id: DefId; turret: number }[]) => {
    const units = list.map(({ id, turret }, i) => ({ id: i + 1, def: DEFS[id], x: 500, y: 20, z: 700, heading: 1, turret }) as Unit), guns = new Guns({ get: (id: number) => units[id - 1], projectiles: [] } as unknown as Sim);
    const flash = (u: Unit) => guns.shot({ k: "muzzle", by: u.id, kind: "laser", x: 7, y: 8, z: 9, big: 1 });
    guns.begin();
    return { units, guns, flash, shot: (u: Unit) => { const [x, y, z] = flash(u), dx = x - u.x, dz = z - u.z, fore = model(u.def.id).tz ?? 0, a = dx - Math.sin(u.heading) * fore, b = dz - Math.cos(u.heading) * fore, sin = Math.sin(u.turret), cos = Math.cos(u.turret); return along(u.def.id, a * cos - b * sin, y - u.y - model(u.def.id).ty!, a * sin + b * cos); } };
  };

  test("at the end of a barrel, whichever way the turret points", () => {
    for (const id of armed) for (const turret of [0, 0.7, 2.5, -1.8]) for (let n = 0, a = alone({ id, turret }); n < 3; n++) {
      const at = a.shot(a.units[0]!), front = corners(id), near = front.filter((p) => Math.hypot(p.x - at.x, p.y - at.y) < 3.2);
      expect([id, turret, at.z <= Math.max(...front.map((p) => p.z)) + 0.15 && at.z > Math.min(...front.map((p) => p.z)) - 0.01]).toEqual([id, turret, true]);
      // in the middle of what is there: something on each side of it
      expect([id, turret, n, near.some((p) => p.x > at.x), near.some((p) => p.x < at.x), near.some((p) => p.y > at.y), near.some((p) => p.y < at.y)]).toEqual([id, turret, n, true, true, true, true]);
    }
  });

  test("from one barrel after the other where there are two", () => {
    const sides = (id: DefId) => { const a = alone({ id, turret: 0.4 }, { id, turret: 0.4 }), [u, v] = a.units as [Unit, Unit]; return [u, u, v, u, u].map((w) => Math.round(a.shot(w).x * 2) / 2 + 0); };
    expect(sides("jotun")).toEqual([12.5, -12.5, 12.5, 12.5, -12.5]); // each unit by itself
    expect(sides("raider")).toEqual([1, -1, 1, 1, -1].map((s) => s * Math.abs(sides("raider")[0]!)));
    expect(Math.abs(sides("raider")[0]!)).toBeGreaterThan(0.4);
    expect(sides("commander")).toEqual([8, 8, 8, 8, 8]);
    expect(sides("tank")).toEqual([0, 0, 0, 0, 0]);
    const a = alone({ id: "tank", turret: 0 }); expect(a.shot(a.units[0]!).z).toBeGreaterThan(12);
  });

  test("at the end of the barrel as it is drawn, tilted on a slope", () => {
    for (const id of armed) {
      const a = alone({ id, turret: 0.4 }), u = a.units[0]!, body = new Matrix4().makeRotationFromEuler(new Euler(0.3, -0.9, 0.25, "YXZ")).setPosition(480, 33, 710), at = body.clone().multiply(new Matrix4().makeTranslation(0, model(id).ty!, model(id).tz ?? 0)).multiply(new Matrix4().makeRotationY(1.3)), ends = corners(id).map((p) => p.at.applyMatrix4(at));
      const off = () => { const f = new Vector3(...a.flash(u)); return Math.min(...ends.map((e) => e.distanceTo(f))); };
      a.guns.aim(u, new Matrix4(), 0); a.guns.begin(); a.guns.aim(u, body, 0.4 - 1.3); // the newest place counts
      expect([id, off() < 3.2, off() < 3.2]).toEqual([id, true, true]);
      a.guns.begin(); // and in the next frame it is not drawn
      expect([id, off() > 10]).toEqual([id, true]);
    }
  });

  test("the flash points the way the shot goes", () => {
    const near = (guns: Guns, want: number[]) => guns.way.forEach((v, i) => expect(v).toBeCloseTo(want[i]!, 5));
    const a = alone({ id: "tank", turret: 0.7 }), flying = { sx: 7, sy: 8, sz: 9, x: 10, y: 12, z: 9 } as Projectile;
    a.flash(a.units[0]!); near(a.guns, [Math.sin(0.7), 0, Math.cos(0.7)]); // a beam: where the gun points
    const guns = new Guns({ get: () => a.units[0], projectiles: [flying] } as unknown as Sim), shell: Shot = { k: "muzzle", by: 1, kind: "arty", x: 7, y: 8, z: 9, big: 1 };
    guns.begin(); guns.shot(shell); near(guns, [0.6, 0.8, 0]); // and what is thrown in a high arc leaves it upwards
    Object.assign(flying, { x: 7, y: 8 }); guns.shot(shell); near(guns, [Math.sin(0.7), 0, Math.cos(0.7)]);
  });

  test("the barrel that has fired jumps back and slides into place again, along the way it points", () => {
    const a = alone({ id: "jotun", turret: 0 }, { id: "tank", turret: 0 }), [u, v] = a.units as [Unit, Unit], after = (t: number, w = u) => { a.guns.begin(10 + t); return a.guns.kick(w); };
    a.guns.begin(10); expect(a.guns.kick(u)).toBe(0);
    a.flash(u);
    expect([after(0.045) < -0.99, after(0.045) >= -1, after(0.02) < -0.3, after(0.2) > after(0.1), after(0.3) > -0.2, after(0.5), after(0.045, v)]).toEqual([true, true, true, true, true, 0, 0]);
    a.guns.begin(10); a.flash(u); expect([after(0.045) < -1.99, after(0.045) >= -2, after(0.5)]).toEqual([true, true, 0]); // from -1 on it is the other one
    a.guns.begin(10); a.flash(v); a.flash(v); expect(after(0.045, v)).toBeGreaterThanOrEqual(-1); // which this one does not have
    for (const id of armed) {
      const g = model(id).turret!, [info, move] = [g.getAttribute("info"), g.getAttribute("move")], tips = g.userData.tips as unknown[], moves = new Set<string>();
      for (let i = 0; i < info.count; i++) if (info.getW(i) === KICK) moves.add([move.getX(i) >= 0.4, Math.sign(move.getY(i)), Math.round(move.getZ(i) * 100) / 100].join());
      if (id === "flak" || id === "heavy_flak" || id === "aa_tower") expect([id, moves.size]).toEqual([id, 0]); // rockets leave their box as it is. The lower jaw of Fenrir drops
      else expect([id, [...moves].sort()]).toEqual([id, [...(id === "fenrir" ? [[true, 0, 1.57]] : []), ...(tips.length === 1 ? [[true, 0, UP[id] ?? 0]] : [[true, 1, 0], [true, -1, 0]])].map((m) => m.join()).sort()]);
    }
  });

  test("a beam starts in the flash right before it, and without one at the gun of its own unit", () => {
    const a = alone({ id: "raider", turret: 0.4 }, { id: "commander", turret: 1.1 }), [u, v] = a.units as [Unit, Unit], beam = (by: Unit) => a.guns.beam({ k: "beam", by: by.id, owner: 0, x0: 7, y0: 8, z0: 9, x1: 0, y1: 0, z1: 0, big: 1 });
    v.x = 900;
    const flash = a.flash(u);
    expect(beam(u)).toEqual(flash);
    u.x += 40; expect(beam(u)[0]).toBeGreaterThan(flash[0] + 30); // a flash is good for one beam
    a.flash(u); expect(beam(v)[0]).toBeGreaterThan(890);
    expect(beam({ id: 5 } as Unit)).toEqual([7, 8, 9]);
  });

  test("where the match says when there is no turret, or no unit any more", () => {
    const a = alone({ id: "fighter", turret: 0 });
    expect(a.flash(a.units[0]!)).toEqual([7, 8, 9]);
    expect(a.flash({ id: 5 } as Unit)).toEqual([7, 8, 9]);
  });

  test("beams and shells start in the flash, and shells end where the match has them", () => {
    const s = new Sim(7, [{ name: "a" }, { name: "b" }]), c = s.commander(0)!, guns = new Guns(s), foe = s.spawn("solar", 1, c.x + 150, c.z + 60, 1), seen = { beam: 0, shell: 0, missile: 0, arty: 0 };
    foe.hp = 1e9;
    armed.forEach((id, i) => { const u = s.spawn(id, 0, c.x + 60 + (i % 3) * 30, c.z + Math.floor(i / 3) * 30, 1); u.orders = [{ t: "attack", target: foe.id }]; });
    s.players[0]!.energy = 1e5; c.orders = [{ t: "overcharge", target: foe.id }];
    const ends = new Map<Projectile, number[]>();
    let last: [Shot, number[]] | undefined, over = 0, joins = 0;
    for (let i = 0; i < 80; i++) {
      s.step(); guns.begin();
      const fresh: [Shot, number[]][] = [];
      for (const f of s.fx) {
        if (f.k === "muzzle") { fresh.push((last = [f, guns.shot(f)])); }
        else if (f.k === "beam") {
          const at = guns.beam(f);
          if (last && last[0].by === f.by && last[0].x === f.x0) { expect(at).toEqual(last[1] as typeof at); seen.beam++; }
          else { over++; expect(f.by).toBe(c.id); expect(Math.hypot(at[0] - c.x, at[2] - c.z)).toBeGreaterThan(8); } // the big shot of the commander has no flash
          last = undefined;
        }
      }
      s.fx.length = 0;
      for (const p of s.projectiles) {
        const shot = fresh.find(([f]) => f.x === p.sx && f.z === p.sz), start = guns.shell(p, 0), later = guns.shell(p, 1);
        if (shot) { start.forEach((v, k) => expect(v).toBeCloseTo(shot[1][k]!, 5)); if (p.kind !== "bomb") seen[p.kind]++; }
        else if (p.t > 0.4001 || p.t > p.dur) later.forEach((v, k) => expect(v).toBeCloseTo([p.x, p.y, p.z][k]!, 5));
        // no jumps on the way: from step to step it is where it was
        const was = ends.get(p); if (was) start.forEach((v, k) => expect(v).toBeCloseTo(was[k]!, 5));
        ends.set(p, later);
        const off = Math.hypot(later[0] - p.x, later[1] - p.y, later[2] - p.z), far = shot ? Math.hypot(shot[1][0]! - p.sx, shot[1][1]! - p.sy, shot[1][2]! - p.sz) : 0;
        if (shot && p.t < p.dur) { expect(off / far).toBeCloseTo(1 - p.t / Math.min(0.4, p.dur), 5); if (p.t > 0) joins++; }
      }
    }
    expect(joins).toBeGreaterThan(3);
    expect([over, seen.beam > 5, seen.shell > 5, seen.missile > 2, seen.arty > 1]).toEqual([1, true, true, true, true]);
  });
});

describe("a unit that is not finished", () => {
  /** How far up a part is solid. The shader draws what is above that as a grid of light. */
  const upTo = (id: DefId, part: "body" | "turret", progress: number) => { const b = new Batch(model(id)[part]!, new MeshBasicMaterial(), new Scene(), null); b.put(new Matrix4(), new Color(), progress, 0, 0, solid(id, part, progress)); return b.mesh.geometry.getAttribute("iInfo").getZ(0); };
  const span = (id: DefId, part: "body" | "turret") => { const a = model(id)[part]!.getAttribute("position"), y = Array.from({ length: a.count }, (_, i) => a.getY(i)); return [Math.min(...y), Math.max(...y)] as const; };

  test("is solid all the way up when it is almost finished, and has nothing solid at the start", () => {
    for (const id of ids) for (const part of ["body", "turret"] as const) {
      if (!model(id)[part]) continue;
      const [low, top] = span(id, part), z = upTo(id, part, 0.9995);
      expect([id, part, z > top * 0.998, z < top * 1.02, upTo(id, part, 0.0001) <= Math.max(low, top * 0.001)]).toEqual([id, part, true, true, true]);
    }
  });

  test("gets its turret when the body under it is there", () => {
    for (const id of ids.filter((id) => model(id).turret)) for (let p = 0.02; p < 1; p += 0.02) {
      const [low] = span(id, "turret"), [, top] = span(id, "body");
      if (upTo(id, "turret", p) > low) expect([id, p, upTo(id, "body", p) >= top * 0.999]).toEqual([id, p, true]);
    }
    const half = (id: DefId, part: "body" | "turret") => { const [low, top] = span(id, part); return (low + top) / 2; };
    expect(upTo("tank", "body", 0.25)).toBeCloseTo(half("tank", "body"), 5);
    expect(upTo("tank", "turret", 0.75)).toBeCloseTo(half("tank", "turret"), 5);
    expect(upTo("solar", "body", 0.5)).toBeCloseTo(half("solar", "body"), 5);
  });
});
