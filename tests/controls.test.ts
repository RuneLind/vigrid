import { beforeAll, describe, expect, test } from "bun:test";
import type { Scene3D } from "../src/render/scene.ts";
import { DEFS } from "../src/sim/defs.ts";
import { Nav } from "../src/sim/nav.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";

/** Something to listen to and shout at, instead of a browser. */
const target = () => { const on: Record<string, ((e: unknown) => void)[]> = {}; return { addEventListener: (t: string, f: (e: unknown) => void) => { (on[t] ??= []).push(f); }, emit: (t: string, e: object = {}) => on[t]?.forEach((f) => f(e)), focus() {}, setPointerCapture() {} }; };
const win = target(), page = target();
beforeAll(() => { Object.assign(globalThis, { innerWidth: 800, innerHeight: 600, window: win, document: page }); });

/** The player's hands on a map seen from straight above, where one pixel is one unit of ground. */
async function hands(s: Sim, sel: Unit[]) {
  const { Controls } = await import("../src/input/controls.ts"), canvas = target();
  const cam = { unitsPerPixel: 1, pick: (x: number, z: number) => ({ x, z }), project: (x: number, _: number, z: number) => ({ x, y: z, behind: false }) };
  const c = new Controls(s, { cam } as unknown as Scene3D, canvas as unknown as HTMLCanvasElement, 0, {} as never, { speed() {}, pause() {}, help() {}, changed() {} });
  c.select(sel.map((u) => u.id));
  const at = (p: { x: number; z: number }, more = {}) => ({ clientX: p.x, clientY: p.z, shiftKey: true, altKey: false, target: canvas, pointerId: 1, ...more });
  return {
    c,
    /** what the preview shows with Shift held and the cursor there */
    over(p: { x: number; z: number }) { win.emit("pointermove", at(p)); c.update(0); return c.overlay.next; },
    /** a click with two fingers */
    click(p: { x: number; z: number }, more = {}) { canvas.emit("pointerdown", at(p, { button: 2, ...more })); win.emit("pointerup", at(p, { button: 2, ...more })); },
  };
}
const setup = () => { const s = new Sim(7, [{ name: "A" }, { name: "B" }]), b = s.commander(0)!, p = Nav.center(s.nav.nearestFree(b.x + 60, b.z + 60)), e = s.spawn("engineer", 0, p.x, p.z, 1); s.step(); return { s, e }; };
/** An extractor that holds its metal spot, as one built in a match does. */
const mex = (s: Sim, owner: number, p: { id: string; x: number; z: number }) => { const m = s.spawn("mex", owner, p.x, p.z, 1); (s as unknown as { spotTaken: Map<string, number> }).spotTaken.set(p.id, m.id); return m; };
const far = (s: Sim) => s.commander(1)!;

describe("what the cursor gives away", () => {
  test("a wreck nobody of yours has been near", async () => {
    const { s, e } = setup(), h = await hands(s, [e]), p = Nav.center(s.nav.nearestFree(far(s).x + 90, far(s).z - 90)), cell = Nav.cell(p.x, p.z);
    s.wrecks.set(9999, { id: 9999, def: DEFS.tank, ...p, heading: 0, metal: 50, full: 50 });
    expect(s.players[0]!.explored[cell]).toBe(0);
    expect(h.over(p)).toEqual([{ t: "move", ...p }]);
    h.c.setMode("reclaim");
    expect(h.over(p)).toEqual([]);
    h.c.setMode(null);
    s.players[0]!.explored[cell] = 1;
    expect(h.over(p)).toEqual([{ t: "reclaim", target: 9999 }]);
  });

  test("an extractor the enemy has built out of sight", async () => {
    const { s, e } = setup(), h = await hands(s, [e]), p = s.map.spots.filter((q) => !s.players[0]!.explored[Nav.cell(q.x, q.z)]).at(-1)!, spot = { x: p.x, z: p.z };
    const free = h.over(spot);
    expect(free).toEqual([{ t: "build", def: "mex", ...spot }]);
    const m = mex(s, 1, p);
    for (let i = 0; i < 4; i++) s.step();
    expect(s.spotOwner(p.id)).toBe(1);
    s.players[0]!.ghosts.set(1, { id: 1, def: m.def, owner: 1, x: p.x + 200, z: p.z }); // knowing of another one says nothing
    expect(h.over(spot)).toEqual(free);
    // the click still sends the engineer there, as it always has
    h.click(spot, { shiftKey: false });
    expect(e.orders).toMatchObject([{ t: "move", fx: p.x, fz: p.z }]);
    // seen once, it is remembered, also after somebody else has destroyed it
    s.players[0]!.ghosts.set(m.id, { id: m.id, def: m.def, owner: 1, x: m.x, z: m.z });
    expect(h.over(spot)).toEqual([{ t: "move", ...spot }]);
    m.dead = true;
    expect(h.over(spot)).toEqual([{ t: "move", ...spot }]);
  });

  test("your own extractor is no place for another", async () => {
    const { s, e } = setup(), h = await hands(s, [e]), p = s.map.spots.filter((q) => s.spotOwner(q.id) === undefined).at(-1)!, m = mex(s, 0, p);
    expect(h.over({ x: p.x + 1, z: p.z })).toEqual([{ t: "repair", target: m.id }]);
    h.c.select([e.id, m.id]);
    expect(h.over(p)).toEqual([{ t: "move", x: p.x, z: p.z }]);
  });
});
