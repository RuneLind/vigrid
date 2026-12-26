import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Scene3D } from "../src/render/scene.ts";
import { DRAWN, StrategicCamera } from "../src/render/camera.ts";
import { ALL, BOTH } from "../src/render/sight.ts";
import { CELL, DEFS, SIZES, wasOnce, type DefId, type SizeName } from "../src/sim/defs.ts";
import { MAX_ORDERS, Sim, type Unit } from "../src/sim/sim.ts";

/** Something to listen to and shout at, instead of a browser. */
const target = () => { const on: Record<string, ((e: unknown) => void)[]> = {}; return { addEventListener: (t: string, f: (e: unknown) => void, o?: { signal?: AbortSignal }) => { (on[t] ??= []).push(f); o?.signal?.addEventListener("abort", () => { on[t] = on[t]!.filter((g) => g !== f); }); }, emit: (t: string, e: object = {}) => on[t]?.forEach((f) => f(e)), focus() {}, setPointerCapture() {} }; };
const win = target(), page = target();
let marks = 0; // text marked on the page
const browser = { innerWidth: 800, innerHeight: 600, window: win, document: page, getSelection: () => ({ removeAllRanges: () => { marks = 0; } }) };
beforeAll(() => { Object.assign(globalThis, browser); });
afterAll(() => { for (const k of Object.keys(browser)) delete (globalThis as Record<string, unknown>)[k]; }); // other test files share this process

let last: { dispose(): void } | null = null;
/** The player's hands on a map seen from straight above, where one pixel is one unit of ground. */
async function hands(s: Sim, sel: Unit[], side = 0, seen?: StrategicCamera) {
  const { Controls } = await import("../src/input/controls.ts"), canvas = target(), heard: string[] = [], went: string[] = [];
  const cam = seen ?? { unitsPerPixel: 1, pick: (x: number, z: number) => ({ x, z }), project: (x: number, _: number, z: number) => ({ x, y: z, behind: false, scale: 1 }), bounds: () => ({ x0: 0, z0: 0, x1: s.map.size.world, z1: s.map.size.world }), pan: (x: number, y: number) => went.push(`pan ${x} ${y}`), zoom: (f: number, x?: number, y?: number) => went.push(`zoom ${f} at ${x ?? "the"} ${y ?? "middle"}`),
    orbit: (x: number, y: number) => went.push(`turn ${x} ${y}`), straighten: () => went.push("straight"), free: 0, dist: 200, w: 800, h: 600 };
  const c = new Controls(s, { cam } as unknown as Scene3D, canvas as unknown as HTMLCanvasElement, side, { scroll: "pan", zoomSpeed: 1 }, { speed() {}, pause() {}, help: () => heard.push("help"), tree: () => heard.push("tree"), full: () => heard.push("full"), changed() {}, sound: (id) => heard.push(id) });
  last?.dispose(); last = c; // or those of the test before would hear the same keys
  c.select(sel.map((u) => u.id));
  const press = (e: object) => { canvas.emit("pointerdown", e); win.emit("pointerdown", e); }; // as on a page, the window hears it too, after the map
  const at = (p: { x: number; z: number }, more = {}) => ({ clientX: p.x, clientY: p.z, shiftKey: true, altKey: false, target: canvas, pointerId: 1, ...more });
  return {
    c,
    /** the sounds since the last time somebody asked */
    heard: () => heard.splice(0),
    /** what the preview shows with Shift held and the cursor there */
    over(p: { x: number; z: number }) { win.emit("pointermove", at(p)); c.update(0); return c.overlay.next; },
    /** a line drawn with two fingers, not let go of yet */
    draw(path: { x: number; z: number }[], more: object) { press(at(path[0]!, { button: 2, ...more })); for (const p of path.slice(1)) win.emit("pointermove", at(p, more)); c.update(0); return c.overlay.next; },
    pull(path: { x: number; z: number }[], more = {}) { for (const p of path) win.emit("pointermove", at(p, more)); },
    /** the wheel, or two fingers on a touchpad */
    wheel(p: { x: number; z: number }, more = {}) { canvas.emit("wheel", at(p, { deltaX: 0, deltaY: 0, deltaMode: 0, ctrlKey: false, metaKey: false, preventDefault() {}, ...more })); },
    cam,
    drop(p: { x: number; z: number }, more = {}) { win.emit("pointerup", at(p, { button: 2, ...more })); },
    /** a button that is down and stays down */
    hold(p: { x: number; z: number }, button: number, more = {}) { press(at(p, { button, ...more })); c.update(0); },
    /** a plain click, as a mode waits for */
    tap(p: { x: number; z: number }, more = {}) { press(at(p, { button: 0, shiftKey: false, ...more })); win.emit("pointerup", at(p, { button: 0, shiftKey: false, ...more })); },
    /** how the view was moved since the last time somebody asked */
    went: () => went.splice(0),
    /** fingers on the glass, each with a number of its own */
    finger: {
      down(p: { x: number; z: number }, pointerId = 1) { press(at(p, { button: 0, shiftKey: false, pointerType: "touch", pointerId })); },
      move(p: { x: number; z: number }, pointerId = 1) { win.emit("pointermove", at(p, { button: -1, shiftKey: false, pointerType: "touch", pointerId })); c.update(0); },
      up(p: { x: number; z: number }, pointerId = 1) { win.emit("pointerup", at(p, { button: 0, shiftKey: false, pointerType: "touch", pointerId })); c.update(0); },
      off(p: { x: number; z: number }, pointerId = 1) { win.emit("pointercancel", at(p, { button: 0, shiftKey: false, pointerType: "touch", pointerId })); c.update(0); },
      tap(p: { x: number; z: number }) { this.down(p); this.up(p); },
      /** down for long enough to be more than a tap */
      hold(p: { x: number; z: number }) { this.down(p); c.update(0.2); c.update(0.2); },
    },
    /** a click with two fingers */
    click(p: { x: number; z: number }, more = {}) { press(at(p, { button: 2, ...more })); win.emit("pointerup", at(p, { button: 2, ...more })); },
  };
}
const setup = (id: DefId = "engineer", size?: SizeName) => { const s = new Sim(7, [{ name: "A" }, { name: "B" }], size), b = s.commander(0)!, p = s.nav.center(s.nav.nearestFree(b.x + 60, b.z + 60)), e = s.spawn(id, 0, p.x, p.z, 1); s.step(); return { s, e }; };
/** An extractor that holds its metal spot, as one built in a match does. */
const mex = (s: Sim, owner: number, p: { id: string; x: number; z: number }, def: DefId = "mex") => { const m = s.spawn(def, owner, p.x, p.z, 1); (s as unknown as { spotTaken: Map<string, number> }).spotTaken.set(p.id, m.id); return m; };
const far = (s: Sim) => s.commander(1)!;

test("a click on the head or the tail of a Fenrir finds it, also with its head turned, but not on one that only radar sees", async () => {
  const { s, e } = setup("tank"), f = s.spawn("fenrir", 1, e.x + 90, e.z, 1); s.step(); f.heading = f.turret = Math.PI / 2;
  const h = await hands(s, [e]), found = (x: number, z = 0) => h.c.unitAt(f.x + x, f.z + z)?.id === f.id;
  expect([-32, -24, 0, 22, 29, 32, -36].map((x) => found(x))).toEqual([true, true, true, true, true, false, false]);
  expect([found(9, 21), found(22, 21)]).toEqual([false, false]); // beside it
  h.click({ x: f.x + 28, z: f.z }, { shiftKey: false });
  expect(e.orders).toMatchObject([{ t: "attack", target: f.id }]);
  f.turret = 0; // it looks to its side, that is along z
  expect([found(29), found(9, 21), found(9, 28), found(-24)]).toEqual([false, true, false, true]);
  f.turret = Math.PI / 2;
  s.sees = () => false; s.detects = () => true;
  expect([found(0), found(28), found(-28)]).toEqual([true, false, false]);
});

test("as long as the model of a Fenrir is drawn a click on any part of it finds it, and none beside it; farther off only its middle counts", async () => {
  const { s, e } = setup("tank"), f = s.spawn("fenrir", 1, 1000, 1000, 1), cam = new StrategicCamera(() => 0, s.map.size); f.y = 0; cam.w = 1280; cam.h = 800;
  const h = await hands(s, [e], 0, cam), finds = (p: { x: number; y: number }) => h.c.unitAt(p.x, p.y)?.id === f.id;
  s.sees = s.detects = () => true;
  type Place = readonly [side: number, up: number, fore: number];
  /** where a place on the body is on the screen, or one on the head, which turns 9.5 in front of the middle */
  const at = ([x, y, z]: Place, head = false) => { const turn = head ? f.turret : f.heading, on = head ? 9.5 : 0; return cam.project(1000 + Math.sin(f.heading) * on + Math.sin(turn) * (z - on) + Math.cos(turn) * x, y, 1000 + Math.cos(f.heading) * on + Math.cos(turn) * (z - on) - Math.sin(turn) * x); };
  const head = { snout: [0, 30, 29], ear: [3, 38, 14.5], neck: [3, 27, 7] } as const, body = { back: [0, 28, -9], tail: [0, 20.6, -32] } as const, missed: string[] = [];
  for (const dist of [75, 100, 200, 500, 620, 800, 999, 1000, 1020, DRAWN - 1]) for (let i = 0; i < 8; i++) for (const look of [0, Math.PI / 2, Math.PI]) {
    cam.jump(1000, 1000, dist); f.heading = (i * Math.PI) / 4; f.turret = f.heading + look;
    for (const [name, p] of Object.entries(head)) if (!finds(at(p, true))) missed.push(`${name} at ${dist}, side ${i}, head turned ${look}`);
    for (const [name, p] of Object.entries(body)) if (!finds(at(p))) missed.push(`${name} at ${dist}, side ${i}, head turned ${look}`);
  }
  expect(missed).toEqual([]);
  // seen from its side: in front of the snout, over the ears, over the back, behind the tail
  const beside: Place[] = [[0, 30, 35], [0, 49, 18], [0, 36, -14], [0, 20.6, -37]], found: string[] = [];
  for (const dist of [75, 100, 200]) for (const side of [1, -1]) { cam.jump(1000, 1000, dist); f.heading = f.turret = (side * Math.PI) / 2; for (const p of beside) if (finds(at(p))) found.push(`${p} at ${dist}, side ${side}`); }
  expect(found).toEqual([]);
  cam.h = 1300;
  for (const dist of [DRAWN, 1100, 1400]) { cam.jump(1000, 1000, dist); const m = cam.project(1000, 12, 1000); expect([0, 15, 35, 45].map((x) => finds({ x: m.x + x, y: m.y }))).toEqual([true, true, false, false]); }
  // its middle is just in front of the camera and its head behind it: no click on the screen is near
  cam.jump(1000, 1000, 75); f.heading = f.turret = 0;
  const p = cam.pose.at, t = cam.tilt; f.z = p.z + (Math.sin(t) * (p.y - 12) - 5) / Math.cos(t);
  expect([cam.project(f.x, 12, f.z).behind, cam.project(f.x, 32, f.z + 20).behind, finds({ x: 640, y: 650 })]).toEqual([false, true, false]);
});

test("U asks for the tech tree, whatever is going on, but Ctrl+U is the browser's and a U in a text is a letter", async () => {
  const { s, e } = setup(), h = await hands(s, [e]), press = (key: string, more = {}) => win.emit("keydown", { key, code: "", target: {}, preventDefault() {}, ...more });
  h.heard();
  press("u"); press("U"); expect(h.heard()).toEqual(["tree", "tree"]);
  press("?"); h.c.help(); h.c.tree(); expect(h.heard()).toEqual(["help", "help", "tree"]); // their buttons call these
  press("b"); press("u"); expect([h.heard(), h.c.buildKeys]).toEqual([["tree"], true]);
  h.c.startPlace("solar"); press("u"); expect([h.heard(), h.c.overlay.place?.def]).toEqual([["tree"], "solar"]);
  h.c.select([s.spawn("land_factory_2", 0, e.x + 60, e.z, 1).id]); h.heard(); press("u"); expect(h.heard()).toEqual(["tree"]);
  h.c.look(1); press("u"); expect(h.heard()).toEqual(["tree"]); // through the other side's eyes
  for (const more of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }, { target: { closest: () => ({}) } }]) press("u", more);
  expect(h.heard()).toEqual([]);
  h.c.dispose();
});

test("a button or an arrow key that is down when the tree or the controls open does nothing more under them", async () => {
  for (const key of ["", "u", "?", "tree", "help"]) { // the last two are what their buttons call
    const { s, e } = setup(), h = await hands(s, [e]), plain = { shiftKey: false }, open = (more = {}) => { if (key === "tree" || key === "help") h.c[key](); else if (key) win.emit("keydown", { key, code: "", target: {}, preventDefault() {}, ...more }); };
    const site = s.findPlacement("solar", e.x + 60, e.z)!, off = { x: site.x + 40, z: site.z + 40 }, did = !key; // without a dialog each of them does what it is for
    h.hold(site, 2, plain); open(); h.drop(site, plain); expect([key, "a walk", e.orders.length > 0]).toEqual([key, "a walk", did]);
    s.issue(0, { c: "stop", units: [e.id] }); h.c.startPlace("solar"); h.over(site); h.hold(site, 0, plain); open(); h.drop(site, { button: 0, ...plain });
    expect([key, "a building", e.orders.length > 0, h.c.overlay.place?.def]).toEqual([key, "a building", did, did ? undefined : "solar"]);
    h.c.cancel(); h.c.select([e.id]); h.hold(site, 0, plain); h.pull([off]); open(); expect([key, "a box", !!h.c.box]).toEqual([key, "a box", did]);
    h.drop(off, { button: 0, ...plain }); expect([key, "a box", h.c.selection.length]).toEqual([key, "a box", did ? 0 : 1]);
    h.c.select([e.id, s.commander(0)!.id]); h.draw([site, { x: site.x + 30, z: site.z }, off], plain); expect(!!h.c.overlay.line).toBe(true); open(); expect([key, "a line", !!h.c.overlay.line]).toEqual([key, "a line", did]);
    h.drop(off, plain);
    win.emit("keydown", { key: "ArrowLeft", code: "", target: {}, preventDefault() {} }); open(); expect([key, "an arrow", (h.c as unknown as { keys: Set<string> }).keys.size]).toEqual([key, "an arrow", did ? 1 : 0]);
    h.over(off); open({ shiftKey: true }); expect([key, "the routes", h.c.overlay.showOrders]).toEqual([key, "the routes", did]); // Shift shows them
    h.c.dispose();
  }
});

test("F asks for full screen, except where it is the letter of a structure", async () => {
  const { s, e } = setup(), h = await hands(s, [e]), press = (key: string, more = {}) => win.emit("keydown", { key, code: "", target: {}, preventDefault() {}, ...more });
  h.heard();
  press("f");
  expect(h.heard()).toEqual(["full"]);
  for (const more of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }, { target: { closest: () => ({}) } }]) press("f", more);
  expect(h.heard()).toEqual([]);
  press("b"); press("f");
  expect([h.c.overlay.place?.def, h.heard()]).toEqual(["radar", []]);
  press("f"); // the structure is chosen, so the letters are free again
  expect([h.c.overlay.place?.def, h.heard()]).toEqual(["radar", ["full"]]);
  h.c.dispose();
});

test("each thing a factory can make has a key of its own, none of them one that does something else", async () => {
  const { factoryMenu } = await import("../src/input/controls.ts"), { s, e } = setup();
  for (const d of Object.values(DEFS)) if (d.build && d.cls === "building") {
    const keys = factoryMenu([s.spawn(d.id, 0, e.x + 60, e.z, 1)], 0)!.choices.map((c) => c.key);
    const upgrade = d.build.options.findIndex((id) => DEFS[id].from), units = d.build.options.length - +(upgrade >= 0);
    expect([d.id, keys]).toEqual([d.id, [...["q", "w", "e", "r", "a", "s", "d", "z", "", ""].slice(0, units), ...(upgrade < 0 ? [] : ["d"])]]); // an upgrade is last, and on D wherever it is. The ninth and tenth units of a factory have no key left: F is full screen, X the army, C the commander, V the view
  }
  expect(factoryMenu([s.spawn("forge", 0, e.x + 60, e.z, 1)], 0)!.choices.map((c) => `${c.key} ${c.def}`)).toEqual(["q jotun", "w fenrir"]);
  const heavy = factoryMenu([s.spawn("land_factory_2", 0, e.x + 60, e.z, 1)], 0)!.choices;
  expect(heavy.map((c) => `${c.key} ${c.def}`)).toEqual(["q engineer", "w scout", "e raider", "r tank", "a artillery", "s flak", "d heavy_tank", "z sniper", " engineer_2", " heavy_flak"]); // what comes later takes no key from what is there
});

test("the list of keys names each unit that has a button but no key", async () => {
  const { factoryMenu } = await import("../src/input/controls.ts"), { s, e } = setup(), page = await Bun.file(new URL("../index.html", import.meta.url)).text();
  const bare = factoryMenu([s.spawn("land_factory_2", 0, e.x + 60, e.z, 1)], 0)!.choices.filter((c) => !c.key).map((c) => DEFS[c.def].name);
  expect(page.match(/selected factory\. (.*?) (?:has|have) a button but no key/)?.[1]?.split(" and ")).toEqual(bare);
});

test("with factories of two levels selected the keys follow the higher one, and each order goes to those that can take it", async () => {
  const { s, e } = setup(), [a, b] = [0, 1].map((i) => s.spawn("land_factory", 0, e.x + 60, e.z + 90 * i, 1)) as [Unit, Unit], two = s.spawn("land_factory_2", 0, e.x + 160, e.z, 1);
  const press = (key: string, more = {}) => win.emit("keydown", { key, code: "", target: {}, preventDefault() {}, ...more }), queues = () => [a, b, two].map((f) => f.queue.splice(0).map((q) => `${q.n} ${q.def}`).join());
  const h = await hands(s, [a, b, two]); h.heard();
  press("d"); expect(queues()).toEqual(["", "", "1 heavy_tank"]);
  press("z"); expect(queues()).toEqual(["", "", "1 sniper"]);
  press("r"); expect(queues()).toEqual(["1 tank", "1 tank", "1 tank"]);
  press("R", { shiftKey: true }); expect(queues()).toEqual(["5 tank", "5 tank", "5 tank"]);
  h.c.queueUnit("land_factory_2", 1); expect(queues()).toEqual(["1 land_factory_2", "1 land_factory_2", ""]); // the button
  expect(h.heard()).not.toContain("refused");
  h.c.select([a.id]); press("D", { shiftKey: true }); expect(queues()).toEqual(["1 land_factory_2", "", ""]);
  h.c.dispose();
});

test("one press of the upgrade key goes to every extractor selected, and with factories among them the extractors come last and have no key", async () => {
  const { factoryMenu } = await import("../src/input/controls.ts"), { s, e } = setup(), [a, b] = s.map.spots.slice(0, 2).map((p) => mex(s, 0, p)) as [Unit, Unit], deep = mex(s, 0, s.map.spots[2]!, "mex_2"), foe = mex(s, 1, s.map.spots[3]!), site = mex(s, 0, s.map.spots[4]!);
  site.progress = 0.5;
  const all = [a, b, deep, foe, site], press = (key: string, more = {}) => win.emit("keydown", { key, code: "", target: {}, preventDefault() {}, ...more }), queues = () => all.map((f) => f.queue.splice(0).map((q) => `${q.n} ${q.def}`).join()), both = ["1 mex_2", "1 mex_2", "", "", ""], none = both.map(() => "");
  const menu = (...sel: Unit[]) => factoryMenu(sel, 0)?.choices, up = (key: string) => ({ def: "mex_2" as const, key });
  const h = await hands(s, all); h.heard();
  for (const more of [{}, { shiftKey: true }]) { press("d", more); expect([queues(), h.heard()]).toEqual([both, ["select"]]); }
  for (const key of "qwerasz") press(key); expect(queues()).toEqual(none);
  h.c.queueUnit("mex_2", 1); h.heard(); press("d"); expect(h.heard()).toEqual(["refused"]); // on order already
  h.c.queueUnit("mex_2", -1); expect(queues()).toEqual(none); // the two-finger click
  expect([menu(...all), menu(deep), menu(foe), menu(site)]).toEqual([[up("d")], undefined, undefined, undefined]);
  // the same key as the land factory's
  const land = s.spawn("land_factory", 0, e.x + 60, e.z, 1), air = s.spawn("air_factory", 0, e.x + 160, e.z, 1), two = s.spawn("land_factory_2", 0, e.x + 260, e.z, 1);
  expect(menu(land)!.find((c) => DEFS[c.def].from)!.key).toBe("d");
  for (const f of [land, air, two]) for (const sel of [[a, f, b], [f, a]]) expect(menu(...sel)).toEqual([...menu(f)!, up("")]);
  expect(menu(a, air, land)!.slice(2)).toEqual([{ def: "air_factory_2", key: "d" }, { def: "land_factory_2", key: "" }, up("")]);
  h.c.select([a, land, b].map((u) => u.id)); press("d"); expect([queues(), land.queue.splice(0)]).toEqual([none, [{ def: "land_factory_2", n: 1 }]]);
  h.c.queueUnit("mex_2", 1); expect([queues(), land.queue]).toEqual([both, []]); // the button
  // nor does a click on the ground set a rally point for one
  h.c.select([a.id]); h.click({ x: 900, z: 900 }); expect(a.rally).toBeNull();
  h.c.dispose();
});

describe("the keys of a factory go by your own factories, the finished ones first", () => {
  const press = (key: string, more = {}) => win.emit("keydown", { key, code: "", target: {}, preventDefault() {}, ...more });
  const start = async (def: DefId, owner: number, progress: number) => {
    const { s, e } = setup(), own = s.spawn("land_factory", 0, e.x + 60, e.z, 1), other = s.spawn(def, owner, e.x + 160, e.z, progress), h = await hands(s, [own, other]);
    return { h, own, other, queues: () => [own, other].map((f) => f.queue.splice(0).map((q) => `${q.n} ${q.def}`).join()) };
  };
  test("one still being built does not choose what they make, whatever its level", async () => {
    const { h, own, other, queues } = await start("forge", 0, 0.5);
    for (const both of [[own, other], [other, own]]) {
      h.c.select(both.map((f) => f.id));
      press("q"); expect(queues()).toEqual(["1 engineer", ""]);
      press("d"); expect(queues()).toEqual(["1 land_factory_2", ""]);
    }
    h.c.select([other.id]); press("q"); expect(queues()).toEqual(["", "1 jotun"]); // alone it does
    h.c.dispose();
  });
  test("one still being built takes orders too, by key and by button, but not from the enemy", async () => {
    const { h, own, other, queues } = await start("land_factory", 0, 0.5);
    press("q"); expect(queues()).toEqual(["1 engineer", "1 engineer"]);
    h.c.queueUnit("tank", 1); expect(queues()).toEqual(["1 tank", "1 tank"]);
    h.c.select([other.id]); h.heard();
    press("Q", { shiftKey: true }); press("d"); h.c.queueUnit("tank", 2); h.c.queueUnit("tank", -1);
    expect(h.heard()).toEqual(["select", "select", "select", "select"]);
    expect(queues()).toEqual(["", "5 engineer,1 land_factory_2,1 tank"]);
    other.owner = 1; press("q"); h.c.queueUnit("tank", 1); expect([queues(), h.heard()]).toEqual([["", ""], []]);
    h.c.dispose();
  });
  test("with a tank selected too the letters are the factory's, finished or not", async () => {
    for (const progress of [0.5, 1]) {
      const { s, e } = setup(), f = s.spawn("land_factory", 0, e.x + 60, e.z, progress), t = s.spawn("tank", 0, e.x + 30, e.z, 1), h = await hands(s, [f, t]);
      t.orders = [{ t: "move", x: 900, z: 900 }]; press("s"); press("a");
      expect([progress, f.queue.map((q) => q.def), t.orders.length, h.c.mode]).toEqual([progress, ["flak", "artillery"], 1, null]);
      h.c.dispose();
    }
  });
  test("one still being built goes before an extractor, which has no key then", async () => {
    const { factoryMenu } = await import("../src/input/controls.ts"), { s, e } = setup(), site = s.spawn("land_factory", 0, e.x + 60, e.z, 0.5), m = mex(s, 0, s.map.spots[0]!);
    for (const both of [[site, m], [m, site]]) expect(factoryMenu(both, 0)).toEqual({ maker: site, choices: [...factoryMenu([site], 0)!.choices, { def: "mex_2", key: "" }] });
  });
  test("the menu is that of your own, though the enemy has a higher level", async () => {
    const { factoryMenu } = await import("../src/input/controls.ts"), { h, own, other, queues } = await start("land_factory_2", 1, 1);
    for (const both of [[own, other], [other, own]]) expect(factoryMenu(both, 0)!.maker.id).toBe(own.id);
    expect(factoryMenu([other], 0)).toBeNull();
    press("d"); expect(queues()).toEqual(["1 land_factory_2", ""]);
    h.c.dispose();
  });
  test("of what another factory makes, the menu has only the upgrade, and no key for it", async () => {
    const { factoryMenu } = await import("../src/input/controls.ts"), { s, e } = setup(), [air, one, two] = (["air_factory", "land_factory", "land_factory_2"] as const).map((d, i) => s.spawn(d, 0, e.x + 90 * i, e.z, 1)) as [Unit, Unit, Unit], menu = (...sel: Unit[]) => factoryMenu(sel, 0)!.choices;
    for (const both of [[air, two], [two, air]]) expect(menu(...both)).toEqual([...menu(two), { def: "air_factory_2", key: "" }]);
    expect(menu(air, one)).toEqual([...menu(air), { def: "land_factory_2", key: "" }]);
  });
  test("with a builder selected too the letters are the builder's", async () => {
    const { s, e } = setup(), f = s.spawn("land_factory", 0, e.x + 60, e.z, 1), h = await hands(s, []);
    for (const both of [[f, e], [e, f]]) {
      h.c.select(both.map((u) => u.id));
      for (const k of "qwerasdz") press(k);
      expect([f.queue, h.c.mode]).toEqual([[], "attackMove"]); // from A, the last of them that a builder knows and that is not Stop
      press("e"); expect(h.c.mode).toBe("reclaim");
    }
    h.c.dispose();
  });
});

test("a letter with Ctrl or Alt is the browser's, and orders nothing in a factory", async () => {
  const { s, e } = setup(), f = s.spawn("land_factory", 0, e.x + 60, e.z, 1), t = s.spawn("tank", 0, e.x + 30, e.z, 1), h = await hands(s, [f, t]), press = (key: string, more = {}) => win.emit("keydown", { key, code: "", target: {}, preventDefault() {}, ...more });
  h.heard();
  for (const two of ["land_factory", "land_factory_2"] as const) {
    f.def = DEFS[two];
    for (const more of [{ ctrlKey: true }, { altKey: true }]) for (const k of "qwerasdz") press(k, more);
    expect([f.queue, h.c.mode, h.heard()]).toEqual([[], null, []]); // nor does it fall through to the tank
  }
  h.c.dispose();
});

test("a letter with Ctrl or Alt is the browser's, and picks no structure", async () => {
  const { s, e } = setup(), h = await hands(s, [e]), press = (key: string, more = {}) => win.emit("keydown", { key, code: "", target: {}, preventDefault() {}, ...more });
  press("b");
  for (const more of [{ ctrlKey: true }, { altKey: true }]) for (const k of "qwerasdfzxcv") {
    press(k, more);
    expect([k, h.c.overlay.place, h.c.buildKeys, h.c.overlay.viewer]).toEqual([k, null, true, 0]);
  }
  press("q"); expect(h.c.overlay.place?.def).toBe(DEFS.engineer.build!.options[0]);
  h.c.dispose();
});

test("an army without a builder keeps the order it is about to get", async () => {
  const { s, e } = setup(), h = await hands(s, [s.spawn("tank", 0, e.x + 30, e.z, 1)]);
  win.emit("keydown", { key: "a", code: "", target: {}, preventDefault() {} }); h.c.update(0);
  expect(h.c.mode).toBe("attackMove");
  h.c.dispose();
});

test("a builder that dies takes the choice of a structure with it, and F is full screen again", async () => {
  const { s, e } = setup(), h = await hands(s, [e, s.spawn("land_factory", 0, e.x + 60, e.z, 1)]), press = (key: string) => win.emit("keydown", { key, code: "", target: {}, preventDefault() {} });
  press("b"); h.c.update(0);
  expect(h.c.buildKeys).toBe(true);
  e.dead = true; s.step(); h.c.update(0); h.heard();
  expect([h.c.selection.map((u) => u.def.id), h.c.buildKeys]).toEqual([["land_factory"], false]);
  press("f");
  expect(h.heard()).toEqual(["full"]);
  h.c.dispose();
});

describe("builders of two levels", () => {
  const press = (key: string, more = {}) => win.emit("keydown", { key, code: "", target: {}, preventDefault() {}, ...more });
  const pair = async (order: DefId[]) => { const { s, e } = setup(), sindre = s.spawn("engineer_2", 0, e.x + 24, e.z, 1), b = s.commander(0)!, all = { engineer: e, engineer_2: sindre, commander: b } as Record<string, Unit>, h = await hands(s, order.map((id) => all[id]!)); return { s, e, sindre, b, h }; };

  test("D, C and V after B are the bastion, the fusion plant and the Forge with a Sindre among them, in any order, and nothing without one. Every other letter means the same for all", async () => {
    const keys: [string, DefId, boolean][] = [["q", "mex", false], ["w", "solar", false], ["e", "land_factory", false], ["r", "air_factory", false], ["a", "laser_tower", false], ["s", "aa_tower", false], ["d", "bastion", true], ["f", "radar", false], ["z", "silo", false], ["x", "fabricator", false], ["c", "fusion", true], ["v", "forge", true]];
    expect(keys.map(([, id]) => id)).toEqual(DEFS.engineer_2.build!.options);
    for (const order of [["engineer_2"], ["engineer", "engineer_2"], ["engineer_2", "engineer"], ["commander", "engineer_2"], ["engineer_2", "commander"], ["engineer"], ["commander"], ["commander", "engineer"]] as DefId[][]) for (const [k, id, big] of keys) {
      const def = big && !order.includes("engineer_2") ? undefined : id;
      const { h } = await pair(order), was = h.c.selection;
      press("b"); press(k);
      // a letter that stands for nothing does not jump to the commander or change the view either
      expect([order, k, h.c.overlay.place?.def, h.c.overlay.viewer, h.c.selection === was || h.c.selection.length]).toEqual([order, k, def, 0, order.length]);
      if (!def) expect(h.c.buildKeys).toBe(true);
    }
  });

  test("a fusion plant goes to the Sindre alone, at once, queued or in a row, and the others go on with what they had", async () => {
    for (const row of [false, true]) {
      const { s, e, sindre, b, h } = await pair(["engineer", "commander", "engineer_2"]), away = s.findPlacement("radar", b.x - 80, b.z)!;
      for (const u of [e, b]) s.issue(0, { c: "order", units: [u.id], order: { t: "build", def: "radar", ...away } });
      s.issue(0, { c: "order", units: [sindre.id], order: { t: "move", x: 1024, z: 1024 } });
      s.canPlace = () => true;
      const at = s.snap("fusion", 1024, 900), works = (u: Unit) => u.orders.map((o) => (o.t === "build" ? o.def : o.t));
      press("b"); press("c"); expect(h.over(at)).toEqual([{ t: "build", def: "fusion", ...at }]);
      h.heard();
      if (row) { h.hold(at, 0); h.pull([{ x: at.x + 200, z: at.z }]); h.drop({ x: at.x + 200, z: at.z }, { button: 0, shiftKey: false }); } else h.tap(at);
      expect([row, works(sindre), works(e), works(b), h.heard(), h.c.overlay.place]).toEqual([row, Array(row ? 3 : 1).fill("fusion"), ["radar"], ["radar"], ["place"], null]);
      // with Shift it comes after what the Sindre has, and what all can build goes to all
      press("b"); press("v"); h.tap({ x: 1024, z: 1200 }, { shiftKey: true }); press("Escape"); press("b"); press("w"); h.tap({ x: 1100, z: 700 }, { shiftKey: true });
      expect([works(sindre).slice(-2), works(e), works(b)]).toEqual([["forge", "solar"], ["radar", "solar"], ["radar", "solar"]]);
    }
  });

  test("a fusion plant that is being placed goes when the last Sindre does, and stays while there is another. A solar array stays", async () => {
    for (const [def, second, stays] of [["fusion", false, false], ["fusion", true, true], ["solar", false, true]] as const) {
      const { s, sindre, e, h } = await pair(["engineer", "engineer_2"]);
      if (second) h.c.select([s.spawn("engineer_2", 0, e.x, e.z + 30, 1).id], true);
      h.c.startPlace(def); h.c.update(0);
      s["hurt"](sindre, 1e6, 1); s.step(); h.c.update(0);
      expect([def, second, h.c.overlay.place?.def === def, h.c.selection.includes(e)]).toEqual([def, second, stays, true]);
      // the menu that waits for a letter is then the engineer's
      h.c.cancel(); press("b"); h.c.update(0); press("c"); expect([def, second, h.c.overlay.place?.def]).toEqual([def, second, second ? "fusion" : undefined]);
    }
  });

  describe("a button that is down when the placing is called off", () => {
    type Hands = Awaited<ReturnType<typeof pair>>;
    const die = (t: Hands, ...us: Unit[]) => { for (const u of us) t.s["hurt"](u, 1e6, 1); t.s.step(); };
    /** Ways to call it off, and what is being placed. The last builder dies, the last that can build this dies, the match ends, or a key says so. */
    const ways: [string, DefId, (t: Hands) => void][] = [
      ["the last builder dies", "solar", (t) => die(t, t.e, t.sindre)],
      ["the last Sindre dies", "fusion", (t) => die(t, t.sindre)],
      ["the match ends", "solar", (t) => { t.s.over = { winner: 0 }; }],
      ["Escape", "solar", () => press("Escape")],
      ["a mode", "solar", () => press("p")],
      ["B", "solar", () => press("b")],
      ["B and Escape", "solar", () => { press("b"); press("Escape"); }],
      ["another structure", "solar", () => { press("b"); press("x"); }],
      ["a group", "solar", () => press("1", { code: "Digit1" })],
    ];
    /** Fingers down with a tank among the selected, `then` something, and up again. */
    const run = async (def: DefId | null, button: number, drag: boolean, shiftKey: boolean, then: (t: Hands) => void) => {
      const t = await pair(["engineer", "engineer_2"]), { s, e, h } = t, tank = s.spawn("tank", 0, e.x, e.z + 40, 1), at = s.findPlacement("fusion", 1024, 900)!, to = { x: at.x + 200, z: at.z };
      let panned = 0; Object.assign(h.c["scene"].cam, { pan: () => { panned++; }, bounds: () => ({ x0: 0, z0: 0, x1: SIZES.normal.world, z1: SIZES.normal.world }) });
      h.c.select([t.sindre.id, e.id, tank.id]); press("1", { code: "Digit1", altKey: true });
      if (def) h.c.startPlace(def);
      h.over(at); h.hold(at, button, { shiftKey }); if (drag) h.pull([to]);
      then(t); h.over({ x: at.x + (drag ? 200 : 0), z: at.z }); h.heard(); panned = 0;
      const shown = h.c.overlay.next.length;
      const chosen = h.c.selection.map((u) => u.id), next = [h.c.mode, h.c.buildKeys, h.c.overlay.place?.def ?? null];
      if (drag) h.pull([{ x: to.x + 30, z: to.z }]);
      h.drop({ x: at.x + (drag ? 230 : 0), z: at.z }, { button, shiftKey }); h.c.update(0);
      return { t, tank, panned, shown, kept: h.c.selection.map((u) => u.id).join() === chosen.join(), waits: [h.c.mode, h.c.buildKeys, h.c.overlay.place?.def ?? null].join() === next.join(), orders: [tank, e, t.sindre].flatMap((u) => u.orders.map((o) => o.t)), sounds: h.heard() };
    };

    for (const button of [0, 2]) test(`${button ? "right" : "left"}: letting go orders and selects nothing, and the preview says so`, async () => {
      const wrong: string[] = []; let seen = 0;
      for (const [name, def, then] of ways) for (const drag of [false, true]) for (const shift of [false, true]) {
        const { shown, kept, waits, orders, sounds } = await run(def, button, drag, shift, then);
        seen++; if (shown || !kept || !waits || orders.length || sounds.length) wrong.push(`${name}${drag ? ", drag" : ""}${shift ? ", Shift" : ""}: ${[shown ? "previewed" : "", kept ? "" : "selection changed", waits ? "" : "what came instead is gone", ...orders, ...sounds].filter(Boolean).join(" ")}`);
      }
      expect([seen, wrong]).toEqual([36, []]);
    });

    test("the next press is an ordinary one again", async () => {
      const { t, tank } = await run("fusion", 2, true, false, (t) => die(t, t.sindre));
      t.h.click({ x: 1024, z: 900 }, { shiftKey: false }); expect([tank, t.e].map((u) => u.orders.map((o) => o.t))).toEqual([["move"], ["move"]]);
      t.h.tap({ x: 1024, z: 900 }); expect(t.h.c.selection).toEqual([]);
    });

    test("the middle button goes on moving the view", async () => {
      for (const [name, def, then] of ways) { const { panned, kept, orders } = await run(def, 1, true, false, then); expect([name, panned, kept, orders]).toEqual([name, 1, true, []]); }
    });

    test("with only the menu open, or a placing that goes on, letting go does what it did", async () => {
      const menu = (t: Hands) => { press("b"); t.h.c.update(0); die(t, t.e, t.sindre); };
      expect((await run(null, 2, false, false, menu)).orders).toEqual(["move"]);
      expect((await run(null, 0, false, false, menu)).kept).toBe(false);
      expect((await run("solar", 0, false, false, (t) => die(t, t.sindre))).orders).toEqual(["build"]);
    });
  });

  test("another selection ends the placing, and a click on half a fusion plant sends an engineer to help with it", async () => {
    const { s, e, sindre, h } = await pair(["engineer_2"]);
    press("1", { code: "Digit1", altKey: true }); h.c.select([e.id]); press("2", { code: "Digit2", altKey: true });
    for (const more of [{}, { shiftKey: true }]) { press("1", { code: "Digit1" }); press("b"); press("c"); expect(h.c.overlay.place?.def).toBe("fusion"); press("2", { code: "Digit2", ...more }); expect(h.c.overlay.place).toBeNull(); }
    const at = s.findPlacement("fusion", e.x + 80, e.z)!; s.issue(0, { c: "order", units: [sindre.id], order: { t: "build", def: "fusion", ...at } });
    for (let i = 0; i < 100; i++) s.step();
    const site = s.units.find((u) => u.def.id === "fusion")!; h.c.select([e.id]); h.heard();
    expect(h.over(site)).toEqual([{ t: "repair", target: site.id }]);
    h.click(site, { shiftKey: false }); expect([e.orders, h.heard()]).toEqual([[{ t: "repair", target: site.id }], ["order"]]);
    // Tab finds an idle Sindre too
    s.issue(0, { c: "stop", units: [sindre.id] }); h.c["scene"].cam.flyTo = () => {}; const found: string[] = [];
    for (let i = 0; i < 2; i++) { press("Tab"); found.push(h.c.selection[0]!.def.id); }
    expect(found.sort()).toEqual(["commander", "engineer_2"]);
  });
});

describe("a line drawn with two fingers", () => {
  test("previews the order that letting go will give", async () => {
    const { s, e } = setup(), b = s.commander(0)!, h = await hands(s, [e, b]), solar = s.spawn("solar", 0, b.x - 150, b.z, 1), path = [0, 1, 2, 3, 4].map((i) => ({ x: b.x + 60 + i * 20, z: b.z + 120 }));
    for (const altKey of [false, true]) {
      expect(h.draw(path, { altKey })).toEqual([{ t: altKey ? "attackMove" : "move", ...path[2]! }]);
      h.drop(path.at(-1)!, { altKey, shiftKey: false });
      expect([e, b].map((u) => u.orders.map((o) => o.t))).toEqual([[altKey ? "attackMove" : "move"], [altKey ? "attackMove" : "move"]]);
    }
    // the key alone changes it too
    h.draw(path, {});
    win.emit("keydown", { key: "Alt", altKey: true, shiftKey: true, target: {} });
    h.c.update(0);
    expect(h.c.overlay.next).toMatchObject([{ t: "attackMove" }]);
    win.emit("keyup", { key: "Alt", altKey: false, shiftKey: true });
    h.c.update(0);
    expect(h.c.overlay.next).toMatchObject([{ t: "move" }]);
    h.drop(path.at(-1)!);
    // and so does Alt pressed while Command is down
    h.draw(path, {});
    win.emit("keydown", { key: "Alt", altKey: true, shiftKey: true, metaKey: true, target: {} });
    h.c.update(0);
    expect(h.c.overlay.next).toMatchObject([{ t: "attackMove" }]);
    win.emit("keyup", { key: "Alt", altKey: false, shiftKey: true });
    h.drop(path.at(-1)!);
    // while something else is about to be ordered, letting go only calls that off
    for (const begin of [() => h.c.setMode("patrol"), () => h.c.startPlace("solar")]) for (const late of [false, true]) {
      for (const u of [e, b]) u.orders = [];
      if (!late) begin();
      h.draw(path, {});
      if (late) { begin(); h.c.update(0); }
      expect(h.c.overlay.next).toEqual([]);
      expect(h.c.overlay.line).toBeNull();
      h.drop(path.at(-1)!);
      expect([e.orders, b.orders, h.c.mode, h.c.overlay.place]).toEqual([[], [], null, null]);
    }
    // one unit and a building make no line
    e.orders = [];
    const foe = s.spawn("tank", 1, b.x + 30, b.z + 30, 1);
    for (const more of [solar, foe]) {
      h.c.select([e.id, more.id]);
      expect(h.draw(path, {})).toEqual([]);
      h.drop(path.at(-1)!);
    }
    expect(e.orders).toEqual([]);
  });
});

describe("a line, and something else before letting go", () => {
  const press = (key: string, more = {}) => win.emit("keydown", { key, code: "", shiftKey: true, target: {}, preventDefault() {}, ...more });
  test("letting go goes by what is active then, and the preview says the same", async () => {
    const { s, e } = setup(), b = s.commander(0)!, h = await hands(s, [e, b]), { c } = h, us = [e, b];
    const curve = Array.from({ length: 13 }, (_, i) => ({ x: b.x + 60 + i * 12, z: b.z + 120 + 40 * Math.sin(i / 4) })), half = curve.slice(0, 7), on = curve.slice(7);
    press("2", { code: "Digit2", altKey: true });
    const run = (first: () => void, then: () => void, rest: boolean) => {
      c.select(us.map((u) => u.id));
      for (const u of us) u.orders = [];
      first();
      h.draw(half, {});
      then();
      press("Shift");
      if (rest) h.pull(on);
      c.update(0);
      const next = c.overlay.next, line = c.overlay.line?.length ?? 0;
      h.drop((rest ? on : half).at(-1)!, { shiftKey: false });
      return { next, line, got: us.map((u) => u.orders.map((o) => ({ t: o.t, ...("fx" in o ? { x: o.fx, z: o.fz } : {}) }))) };
    };
    const nothing = () => {}, mode = () => press("p"), place = () => c.startPlace("solar"), escape = () => press("Escape"), keys = () => press("b");
    let seen = 0;
    for (const rest of [false, true]) {
      const line = run(nothing, nothing, rest), off = { next: [], line: 0, got: [[], []] };
      // it is a line indeed: each its own place on it, at either end
      expect(line.next).toMatchObject([{ t: "move" }]);
      expect(line.line).toBeGreaterThan(rest ? 9 : 4);
      expect(new Set(line.got.flat().map((o) => `${o.t}${o.x}`)).size).toBe(2);
      for (const first of [nothing, mode, place]) {
        const after = first === place ? off : line; // when a placing is called off, so is the line
        const cases: [string, () => void, typeof line | typeof off][] = [
          ["nothing", nothing, first === nothing ? line : off],
          ["a mode", mode, off],
          ["a placement", place, off],
          ["a mode and Escape", () => { mode(); escape(); }, after],
          ["Escape", escape, first === nothing ? off : after], // with nothing to call off, Escape lets go of the units
          ["B", keys, after],
          ["B and Escape", () => { keys(); escape(); }, after],
          ["a group", () => press("2", { code: "Digit2", shiftKey: false }), after],
          ["stop", () => press("s"), first === nothing ? line : off],
        ];
        for (const [name, then, want] of cases) { expect([first.name, name, rest, run(first, then, rest)]).toEqual([first.name, name, rest, want]); seen++; c.cancel(); }
      }
    }
    expect(seen).toBe(54);
    // the window loses the keyboard: whatever was begun is over
    h.draw(half, {});
    win.emit("blur");
    for (const u of us) u.orders = [];
    h.drop(half.at(-1)!);
    c.update(0);
    expect([e.orders, b.orders, c.overlay.line]).toEqual([[], [], null]);
    // also when the button was let go of over another window
    h.draw(half, {});
    win.emit("blur");
    h.draw(on, {});
    expect(c.overlay.line![0]).toEqual(on[0]!);
    h.drop(on.at(-1)!);
  });

  test("Command belongs to the browser, and only the button that calls a mode off hides what it would do", async () => {
    const { s, e } = setup(), b = s.commander(0)!, h = await hands(s, [e, b]), { c } = h, g = { x: b.x + 90, z: b.z + 90 };
    for (const k of ["a", "p", "s", "g", "b", "m", "c", "x", "Escape", "Tab"]) {
      e.orders = [{ t: "move", ...g }];
      win.emit("keydown", { key: k, code: "", metaKey: true, shiftKey: false, target: {}, preventDefault() {} });
      expect([k, c.mode, c.buildKeys, c.selection.length, e.orders.length]).toEqual([k, null, false, 2, 1]);
    }
    c.overlay.showOrders = false;
    win.emit("keydown", { key: "Shift", metaKey: true, shiftKey: true, target: {} });
    expect(c.overlay.showOrders).toBe(true);
    c.setMode("attackMove");
    expect(h.over(g)).toEqual([{ t: "attackMove", ...g }]);
    h.hold(g, 0);
    expect(c.overlay.next).toEqual([{ t: "attackMove", ...g }]);
    h.drop(g, { button: 0 });
    c.setMode("attackMove");
    h.hold(g, 2);
    expect(c.overlay.next).toEqual([]);
    h.drop(g);
    c.startPlace("solar");
    const site = s.findPlacement("solar", b.x + 60, b.z)!;
    expect(h.over(site)).toMatchObject([{ t: "build" }]);
    h.hold(site, 2);
    expect(c.overlay.next).toEqual([]);
    h.drop(site);
  });
});

describe("what the cursor gives away", () => {
  test.each(Object.keys(SIZES) as SizeName[])("a wreck nobody of yours has been near, on a %s map", async (size) => {
    const { s, e } = setup("engineer", size), h = await hands(s, [e]), p = s.nav.center(s.nav.nearestFree(far(s).x + 90, far(s).z - 90)), cell = s.nav.cell(p.x, p.z);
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
    const { s, e } = setup(), h = await hands(s, [e]), p = s.map.spots.filter((q) => !s.players[0]!.explored[s.nav.cell(q.x, q.z)]).at(-1)!, spot = { x: p.x, z: p.z };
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

  test("a remembered building that has been destroyed out of sight", async () => {
    const kinds = (Object.keys(DEFS) as DefId[]).filter((id) => DEFS[id].cls === "building");
    expect(kinds.length).toBe(15);
    for (const id of kinds) for (const older of [false, true]) {
      const { s, e } = setup(), h = await hands(s, [e]), me = s.players[0]!, p = s.map.spots.filter((q) => !me.explored[s.nav.cell(q.x, q.z)]).at(-1)!, at = wasOnce(DEFS[id], "mex") ? p : s.findPlacement(id, p.x + 90, p.z)!, spot = { x: at.x, z: at.z };
      const wreck = (x: number, z: number) => { const n = s["nextId"]++; s.wrecks.set(n, { id: n, def: DEFS.tank, x, z, heading: 0, metal: 50, full: 50 }); return n; }, hover = () => { const plain = h.over(spot); h.c.setMode("reclaim"); const reclaim = h.over(spot); h.c.setMode(null); return { plain, reclaim }; };
      const old = older ? wreck(at.x, at.z) : 0, m = wasOnce(DEFS[id], "mex") ? mex(s, 1, p, id) : s.spawn(id, 1, at.x, at.z, 1);
      me.explored.fill(1);
      me.ghosts.set(m.id, { id: m.id, def: m.def, owner: 1, x: m.x, z: m.z });
      const alive = hover();
      // what was there before the building is no secret, and still there to take
      expect(alive.reclaim).toEqual(older ? [{ t: "reclaim", target: old }] : []);
      s["kill"](m, 0);
      const own = [...s.wrecks.values()].find((w) => w.id !== old && w.x === m.x && w.z === m.z)!.id;
      expect(hover()).toEqual(alive);
      // another wreck beside it is offered, also when the search comes to it after the hidden one
      const beside = wreck(at.x + 30, at.z);
      expect(h.over({ x: at.x + 30, z: at.z })).toEqual([{ t: "reclaim", target: beside }]);
      s.wrecks.delete(beside);
      // once somebody has been there, the wreck is there to take, whatever else one remembers
      me.ghosts.delete(m.id);
      for (const [n, x, z] of [[1, m.x + 200, m.z], [2, m.x, m.z + 200]] as const) me.ghosts.set(n, { id: n, def: m.def, owner: 1, x, z });
      s.wrecks.delete(old);
      expect(hover()).toEqual({ plain: [{ t: "reclaim", target: own }], reclaim: [{ t: "reclaim", target: own }] });
    }
  });

  test("your own extractor is no place for another", async () => {
    const { s, e } = setup(), h = await hands(s, [e]), p = s.map.spots.filter((q) => s.spotOwner(q.id) === undefined).at(-1)!, m = mex(s, 0, p);
    expect(h.over({ x: p.x + 1, z: p.z })).toEqual([{ t: "repair", target: m.id }]);
    h.c.select([e.id, m.id]);
    expect(h.over(p)).toEqual([{ t: "move", x: p.x, z: p.z }]);
  });
});

describe("an order the match refuses", () => {
  test("becomes a move only when it was to build something", async () => {
    const { s, e } = setup(), h = await hands(s, [e]), [p, q] = s.map.spots.filter((v) => !s.players[0]!.explored[s.nav.cell(v.x, v.z)] && s.spotOwner(v.id) === undefined).slice(-2) as [{ id: string; x: number; z: number }, { id: string; x: number; z: number }];
    // taken as it is
    h.click(p, { shiftKey: false });
    expect(e.orders).toMatchObject([{ t: "build", def: "mex", x: p.x, z: p.z }]);
    // and put after the others only with Shift
    const [v, w] = [60, 90].map((dz) => s.nav.center(s.nav.nearestFree(e.x + 40, e.z + dz))) as [{ x: number; z: number }, { x: number; z: number }];
    h.click(v);
    expect(e.orders.map((o) => o.t)).toEqual(["build", "move"]);
    h.click(w, { shiftKey: false });
    expect(e.orders).toMatchObject([{ t: "move", fx: w.x, fz: w.z }]);
    h.click(p, { shiftKey: false });
    // refused, and put after what is already queued
    mex(s, 1, q);
    h.click(q);
    expect(e.orders).toMatchObject([{ t: "build" }, { t: "move", fx: q.x, fz: q.z }]);
    h.click(q, { shiftKey: false });
    expect(e.orders).toMatchObject([{ t: "move", fx: q.x, fz: q.z }]);
    // somebody without a gun does not walk up to the enemy
    const at = s.nav.center(s.nav.nearestFree(e.x + 60, e.z)), foe = s.spawn("tank", 1, at.x, at.z, 1), before = [...e.orders];
    s["updateFog"]();
    expect(h.over(foe)).toEqual([{ t: "attack", target: foe.id }]);
    h.click(foe, { shiftKey: false });
    expect(e.orders).toEqual(before);
  });
});

describe("what one hears", () => {
  test("one answer to each click, whatever it turned into", async () => {
    const { s, e } = setup(), b = s.commander(0)!, h = await hands(s, [e, b]), me = s.players[0]!, g = s.nav.center(s.nav.nearestFree(b.x + 80, b.z + 90)), plant = s.spawn("land_factory", 0, b.x - 120, b.z, 1);
    expect(h.heard()).toEqual(["select"]);
    h.click(g);
    expect(h.heard()).toEqual(["order"]);
    // an extractor the match takes, and one it refuses because of something out of sight: the units go and look instead
    const free = s.map.spots.filter((q) => !s.players.some((_, i) => s.sees(i, { owner: -1, x: q.x, z: q.z }))), [good, taken] = [free[0]!, free[1]!];
    me.explored.fill(1);
    mex(s, 1, taken);
    h.click(good);
    expect(h.heard()).toEqual(["place"]);
    h.click(taken);
    expect([e.orders.at(-1)!.t, h.heard()]).toEqual(["move", ["place"]]); // the same sound as for a free one: the ear must not find it
    // a line, and what a mode finds and does not find
    h.draw([0, 1, 2, 3].map((i) => ({ x: g.x + i * 20, z: g.z })), {});
    h.drop({ x: g.x + 60, z: g.z });
    expect(h.heard()).toEqual(["order"]);
    for (const [at, id] of [[g, "refused"], [b, "order"]] as const) {
      h.c.select([e.id]);
      h.c.setMode("guard");
      h.heard();
      h.tap(at);
      expect(h.heard()).toEqual([id]);
    }
    h.c.stop();
    expect(h.heard()).toEqual(["order"]);
    // a factory answers for its rally point and its queue
    h.c.select([plant.id]);
    h.heard();
    h.click(g);
    h.c.queueUnit("tank", 1);
    expect(h.heard()).toEqual(["order", "select"]);
    // once the match is over, nothing is taken any more
    s.over = { winner: 0 } as never;
    h.c.select([e.id]);
    h.heard();
    h.click(g);
    expect(h.heard()).toEqual(["refused"]);
  });

  test("an order that nobody takes is refused", async () => {
    const { s, e } = setup(), b = s.commander(0)!, h = await hands(s, [e]), ground = s.nav.center(s.nav.nearestFree(b.x + 80, b.z + 90));
    h.heard();
    for (const mode of ["guard", "repair"] as const) { h.c.setMode(mode); h.tap(e); expect([mode, h.heard(), e.orders]).toEqual([mode, ["refused"], []]); }
    // with somebody else along, that one takes it
    h.c.select([e.id, b.id]); h.c.setMode("guard"); h.heard(); h.tap(e);
    expect([h.heard(), b.orders.length]).toEqual([["order"], 1]);
    // one place left in the queue, and then none
    h.c.select([e.id]); h.heard();
    e.orders = Array.from({ length: MAX_ORDERS - 1 }, () => ({ t: "move" as const, ...ground }));
    h.click(ground); h.click(ground);
    expect([h.heard(), e.orders.length]).toEqual([["order", "refused"], MAX_ORDERS]);
    h.c.select([e.id, b.id]); h.heard(); b.orders = e.orders.slice();
    h.draw([0, 1, 2, 3].map((i) => ({ x: ground.x + i * 20, z: ground.z })), {}); h.drop({ x: ground.x + 60, z: ground.z });
    expect(h.heard()).toEqual(["refused"]);
    // a builder with a full queue: the tank beside it is not sent off instead, as it is when the match refuses to build
    const tank = s.spawn("tank", 0, b.x + 40, b.z + 40, 1), [free, taken] = s.map.spots.filter((q) => !s.players.some((_, i) => s.sees(i, { owner: -1, x: q.x, z: q.z }))) as [typeof s.map.spots[0], typeof s.map.spots[0]];
    s.players[0]!.explored.fill(1);
    mex(s, 1, taken);
    h.c.select([e.id, tank.id]); h.heard(); h.click(free);
    expect([h.heard(), tank.orders]).toEqual([["refused"], []]);
    h.click(taken); h.click(taken);
    expect([h.heard(), tank.orders.map((o) => o.t)]).toEqual([["refused", "refused"], ["move", "move"]]); // it goes, but the ear must not find the extractor
    // selecting nothing is silent
    h.c.select([]); expect(h.heard()).toEqual([]);
    // the units are gone, and the mode is still on
    h.c.setMode("patrol"); h.c.overlay.selected.clear(); h.tap(ground);
    expect(h.heard()).toEqual(["refused"]);
  });

  test("one click is one sound, however many answer", async () => {
    const { s, e } = setup(), b = s.commander(0)!, h = await hands(s, [e]), ground = s.nav.center(s.nav.nearestFree(b.x + 80, b.z + 90)), plants = [-1, 1].map((i) => s.spawn("land_factory", 0, b.x - 120, b.z + 60 * i, 1)), foe = s.spawn("tank", 1, b.x + 100, b.z, 1);
    const free = s.map.spots.find((q) => !s.players.some((_, i) => s.sees(i, { owner: -1, x: q.x, z: q.z })))!;
    s.step();
    const all = () => { h.c.select([e.id, ...plants.map((f) => f.id)]); h.heard(); };
    s.players[0]!.explored.fill(1);
    all(); h.click(ground); expect(h.heard()).toEqual(["order"]);
    all(); h.click(free); expect([h.heard(), plants.map((f) => f.rally && Math.round(f.rally.x))]).toEqual([["place"], plants.map(() => Math.round(free.x))]);
    all(); h.click(foe); expect(h.heard()).toEqual(["refused"]); // an engineer cannot attack, and that counts for more than the rally point
    h.c.select(plants.map((f) => f.id)); h.heard();
    h.click(ground); expect(h.heard()).toEqual(["order"]);
    h.c.queueUnit("tank", 1); expect([h.heard(), plants.map((f) => f.queue.length)]).toEqual([["select"], [1, 1]]);
    // a building placed with Shift held
    const site = [...Array(400).keys()].map((i) => s.snap("solar", b.x - 300 + (i % 20) * 30, b.z - 300 + Math.floor(i / 20) * 30)).find((q) => s.canPlace("solar", q.x, q.z))!;
    for (const [orders, added, ids] of [[0, 1, ["place"]], [MAX_ORDERS, 0, ["refused"]]] as const) {
      h.c.select([e.id]); e.orders = Array.from({ length: orders }, () => ({ t: "move" as const, ...ground })); h.c.startPlace("solar"); h.heard();
      h.over(site); h.tap(site, { shiftKey: true });
      expect([orders, e.orders.length - orders, h.heard()]).toEqual([orders, added, [...ids]]);
    }
    // and one that does not fit
    h.c.select([e.id]); e.orders = []; h.c.startPlace("solar"); h.heard();
    h.over(plants[0]!); h.tap(plants[0]!);
    expect([e.orders, h.heard()]).toEqual([[], ["refused"]]);
  });

  test("a metal spot sounds the same with and without an extractor nobody has seen", async () => {
    const { s, e } = setup(), b = s.commander(0)!, h = await hands(s, [e]), tank = s.spawn("tank", 0, b.x + 40, b.z + 40, 1), plant = s.spawn("land_factory", 0, b.x - 120, b.z, 1);
    const [free, taken] = s.map.spots.filter((q) => !s.players.some((_, i) => s.sees(i, { owner: -1, x: q.x, z: q.z }))) as [typeof s.map.spots[0], typeof s.map.spots[0]], full = Array.from({ length: MAX_ORDERS }, () => ({ t: "move" as const, x: 100, z: 100 }));
    s.players[0]!.explored.fill(1);
    mex(s, 1, taken);
    for (const who of [[e], [e, b], [e, tank], [e, plant], [e, b, tank, plant]]) for (let queues = 0; queues < 8; queues++) for (const shiftKey of [false, true]) {
      const [one, other] = [free, taken].map((spot) => {
        [e, b, tank].forEach((u, i) => { u.orders = (queues >> i) & 1 ? full.slice() : []; });
        h.c.select(who.map((u) => u.id)); h.heard();
        h.click(spot, { shiftKey });
        return h.heard();
      });
      const room = !shiftKey || who.some((u) => u.def.build && u.def.cls !== "building" && !((queues >> [e, b, tank].indexOf(u)) & 1));
      expect([who.map((u) => u.def.id), queues, shiftKey, one, other]).toEqual([who.map((u) => u.def.id), queues, shiftKey, [room ? "place" : "refused"], [room ? "place" : "refused"]]);
    }
  });

  test("a factory answers for what happens to its queue", async () => {
    const { s } = setup(), b = s.commander(0)!, plant = s.spawn("land_factory", 0, b.x - 120, b.z, 1), h = await hands(s, [plant]), says = (n: number) => { h.heard(); h.c.queueUnit("tank", n); return [h.heard(), plant.queue.map((q) => q.n)]; };
    expect(says(-1)).toEqual([["refused"], []]);
    expect(says(5)).toEqual([["select"], [5]]);
    expect(says(-1)).toEqual([["select"], [4]]);
    expect(says(99)).toEqual([["select"], [99]]);
    expect(says(1)).toEqual([["refused"], [99]]);
    const other = s.spawn("land_factory", 0, b.x + 160, b.z, 1);
    h.c.select([plant.id, other.id]);
    expect([says(1), other.queue.map((q) => q.n)]).toEqual([[["select"], [99]], [1]]); // one of two is enough
    other.queue = [{ def: "tank", n: 99 }]; plant.queue = [];
    expect(says(1)).toEqual([["select"], [1]]);
    h.c.select([plant.id]);
    plant.queue = []; plant.making = { def: "scout", progress: 0.5 };
    expect(says(-1)).toEqual([["refused"], []]); // it is making something else
    plant.making = { def: "tank", progress: 0.5 };
    expect(says(-1)).toEqual([["select"], []]); // the one being made is called off
    expect(plant.making).toBeNull();
    s.over = { winner: 0 } as never;
    expect(says(1)).toEqual([["refused"], []]);
    h.click({ x: b.x, z: b.z + 100 });
    expect(h.heard()).toEqual(["refused"]);
  });
});

describe("placing a row", () => {
  test("letting go orders every building the preview shows", async () => {
    const { s, e } = setup(), step = (DEFS.solar.size + 1) * CELL, room = (x: number, z: number, i: number, k: number) => { const p = s.snap("solar", x + i * step, z + k * step); return s.canPlace("solar", p.x, p.z) ? p : null; };
    // a place near the builder with room for four to the east and to the south
    const from = [...Array(900).keys()].map((n) => ({ x: e.x - 240 + (n % 30) * 16, z: e.z - 240 + Math.floor(n / 30) * 16 })).find((p) => [0, 1, 2, 3].every((i) => room(p.x, p.z, i, 0) && room(p.x, p.z, 0, i)))!;
    for (const [i, k] of [[1, 0], [0, 1]] as const) for (const shiftKey of [false, true]) {
      const h = await hands(s, [e]), row = [0, 1, 2, 3].map((n) => room(from.x, from.z, n * i, n * k)!);
      e.orders = [{ t: "move", x: 500, z: 500 }];
      h.c.startPlace("solar");
      h.hold(from, 0);
      h.pull([{ x: from.x + i * step * 1.5, z: from.z + k * step * 1.5 }, { x: from.x + i * step * 3.2, z: from.z + k * step * 3.2 }]);
      h.c.update(0);
      expect(h.c.overlay.place!.at).toEqual(row);
      h.drop(row[3]!, { button: 0, shiftKey });
      // the row replaces what the builder was doing, unless Shift is held
      expect(e.orders).toEqual([...(shiftKey ? [{ t: "move", x: 500, z: 500 } as const] : []), ...row.map((p) => ({ t: "build", def: "solar", ...p }) as const)]);
      expect([h.heard(), h.c.overlay.place === null]).toEqual([["select", "place"], !shiftKey]);
      h.c.dispose();
    }
  });
});

test("a click on the map unmarks text, which would hold back a model's next report", async () => {
  const { s, e } = setup(), h = await hands(s, [e]);
  marks = 1; h.c.update(0); expect(marks).toBe(1);
  h.tap(e); expect(marks).toBe(0);
});

describe("through the eyes of the other side", () => {
  const SIZED = ["normal", "large"] as const;
  const press = (key: string, more = {}) => win.emit("keydown", { key, code: "", shiftKey: false, altKey: false, target: {}, preventDefault() {}, ...more });

  test.each(SIZED)("one can look, but not give orders, and back on one's own side nothing is left of it, on a %s map", async (size) => {
    const { s, e } = setup("engineer", size), h = await hands(s, [e]), foe = far(s), g = s.nav.center(s.nav.nearestFree(foe.x + 60, foe.z)), tank = s.spawn("tank", 1, g.x, g.z, 1);
    expect([h.c.me, h.c.eyes, h.c.views, h.c.unitAt(foe.x, foe.z)]).toEqual([0, 0, [0, 1], null]);
    h.c.startPlace("solar"); h.c.look(1);
    expect(h.c.overlay).toMatchObject({ viewer: 1, plans: true, place: null });
    expect([h.c.me, h.c.eyes, h.c.selection]).toEqual([-1, 1, []]);
    expect([h.c.unitAt(foe.x, foe.z)?.id, h.c.unitAt(e.x, e.z)]).toEqual([foe.id, null]);
    // neither the other side's units nor one's own do what a click, a line, a key or a mode says
    for (const u of [foe, e]) {
      h.c.select([u.id]);
      h.click(g, { shiftKey: false }); h.draw([g, { x: g.x + 50, z: g.z }, { x: g.x + 90, z: g.z }], {}); h.drop(g);
      for (const k of ["a", "b", "s", "x", "c"]) press(k);
      expect([h.c.mode, h.c.buildKeys, h.over(g), foe.orders, e.orders]).toEqual([null, false, [], [], []]);
    }
    // a box takes that side's army, and a group remembers it
    h.c.select([]); s.spawn("tank", 0, g.x + 20, g.z, 1);
    h.c["scene"].cam.bounds = () => ({ x0: 0, x1: s.map.size.world, z0: 0, z1: s.map.size.world });
    canvasBox(h, { x: g.x - 90, z: g.z - 90 }, { x: g.x + 90, z: g.z + 90 });
    expect(h.c.selection).toEqual([tank]);
    press("1", { code: "Digit1", altKey: true }); press("v");
    expect([h.c.me, h.c.overlay.plans, h.c.selection]).toEqual([0, false, []]);
    s["updateFog"](); s.players[0]!.visible.fill(0); press("1", { code: "Digit1" });
    expect(h.c.selection).toEqual([]);
    h.c.select([e.id]); h.click(g, { shiftKey: false });
    expect(e.orders.length).toBe(1);
  });

  test("V shows the next view, unless a builder of one's own is about to build", async () => {
    const forge = DEFS.engineer_2.build!.options[11];
    // what is chosen, who is selected with the tank, and then: whose eyes, and what is being placed
    for (const [chosen, who, viewer, place] of [
      ["nothing", "own", 1, undefined], ["nothing", "none", 1, undefined], ["keys", "own", 0, forge], ["place", "own", 0, "solar"],
      ...(["keys", "place"] as const).flatMap((c) => (["dead", "foe", "factory"] as const).map((w) => [c, w, 1, undefined] as const)),
    ] as const) for (const drag of chosen === "place" ? [null, 0, 1, 2] : [null]) {
      const { s, e } = setup("engineer_2"), at = s.commander(1)!, foe = s.spawn("engineer_2", 1, at.x + 60, at.z, 1), tank = s.spawn("tank", 0, 1100, 1024, 1), f = s.spawn("land_factory", 0, 900, 1100, 1);
      const h = await hands(s, who === "none" ? [tank] : who === "foe" ? [e, foe, tank] : who === "factory" ? [e, f, tank] : [e, tank]), cam = h.c["scene"].cam, p = { x: 1024, z: 900 };
      let panned = 0; cam.pan = () => { panned++; }; cam.bounds = () => ({ x0: 0, x1: 2048, z0: 0, z1: 2048 });
      if (chosen === "keys") press("b"); else if (chosen === "place") h.c.startPlace("solar");
      if (drag !== null) { h.hold(p, drag); h.pull([{ x: p.x + 60, z: p.z }]); }
      if (!["own", "none"].includes(who)) { s["hurt"](e, 1e6, 1); s.step(); h.c.update(0); }
      if (drag === 1) { const n = panned; h.pull([{ x: p.x + 80, z: p.z }]); expect([who, panned]).toEqual([who, n + 1]); } // the death of a builder does not stop the map under one's hand
      press("v"); h.c.update(0);
      const now = [chosen, who, drag, h.c.overlay.viewer, h.c.overlay.place?.def, h.c.buildKeys]; expect(now).toEqual([chosen, who, drag, viewer, place, false]);
      if (!viewer) expect(h.c.selection.map((u) => u.id)).toEqual([e.id, tank.id]);
      if (viewer && drag !== null) { h.pull([{ x: p.x + 90, z: p.z }]); expect(h.c.box).toBeNull(); h.drop({ x: p.x + 90, z: p.z }, { button: drag, shiftKey: false }); expect([h.c.box, h.c.selection, tank.orders]).toEqual([null, [], []]); }
      h.c.look(1); expect(h.c.overlay).toMatchObject({ viewer: 1, place: null }); // the buttons always do
      press("v"); expect(h.c.overlay.viewer).toBe(0);
    }
  });

  test.each(SIZED)("after the match one can look at everything, and draw a box there, on a %s map", async (size) => {
    const { s, e } = setup("engineer", size), h = await hands(s, [e]), b = s.commander(0)!;
    s.over = { winner: 0 }; h.c.look(-1);
    expect([h.c.views, h.c.me, h.c.eyes, h.c.selection]).toEqual([[-1, 0, 1], 0, 0, [e]]);
    h.c["scene"].cam.bounds = () => ({ x0: 0, x1: s.map.size.world, z0: 0, z1: s.map.size.world });
    canvasBox(h, { x: b.x - 20, z: b.z - 20 }, { x: b.x + 20, z: b.z + 20 });
    expect(h.c.selection).toEqual([b]);
    const seen: number[] = [];
    for (let i = 0; i < 3; i++) { press("v"); seen.push(h.c.overlay.viewer); }
    expect(seen).toEqual([0, 1, -1]);
  });

  test("who only watches turns the fog on and off with O, and it is as it was when one comes back to both sides", async () => {
    const { s, e } = setup(), h = await hands(s, [e], -1), viewer = () => h.c.overlay.viewer, after = (key: string, more = {}) => { press(key, more); return viewer(); };
    expect([viewer(), h.c.fog, h.c.graphs]).toEqual([ALL, false, true]);
    expect([after("o"), h.c.fog, h.c.selection, h.c.overlay.plans, h.c.eyes]).toEqual([BOTH, true, [e], false, -1]); // only the fog has changed
    expect([after("v"), after("o"), h.c.fog, after("v")]).toEqual([0, 0, true, 1]); // a side has its own fog
    expect([after("v"), after("v"), after("v"), after("v")]).toEqual([BOTH, 0, 1, BOTH]);
    expect([after("o"), after("v"), after("v"), after("v")]).toEqual([ALL, 0, 1, ALL]);
    h.c.setFog(true); expect(viewer()).toBe(BOTH);
    h.c.look(1); h.c.setFog(false); expect(viewer()).toBe(1); h.c.look(-1); expect(viewer()).toBe(ALL);
    for (const more of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) { press("t", more); expect([after("o", more), h.c.graphs]).toEqual([ALL, true]); } // those are the browser's
    press("t"); expect(h.c.graphs).toBe(false); press("t"); expect(h.c.graphs).toBe(true);
  });

  test("who plays gets neither the graphs nor both sides before the match is over", async () => {
    const { s, e } = setup(), h = await hands(s, [e]);
    press("t"); press("o");
    expect([h.c.open, h.c.graphs, h.c.fog, h.c.overlay.viewer]).toEqual([false, false, false, 0]);
    s.over = { winner: 0 }; h.c.look(-1); press("t"); press("o");
    expect([h.c.open, h.c.graphs, h.c.fog, h.c.overlay.viewer]).toEqual([true, true, true, BOTH]);
  });

  test("when the match is over no key asks where an order should go, and what one was about to order is dropped", async () => {
    const { s } = setup(), boss = s.commander(0)!, h = await hands(s, [boss]), busy = () => { h.c.update(0); return [h.c.mode, h.c.buildKeys, h.c.overlay.place?.def ?? null]; }, none = [null, false, null];
    const keys: [string, ReturnType<typeof busy>][] = [["b", [null, true, null]], ["a", ["attackMove", false, null]], ["p", ["patrol", false, null]], ["g", ["guard", false, null]], ["m", ["move", false, null]], ["r", ["repair", false, null]], ["e", ["reclaim", false, null]], ["d", ["overcharge", false, null]]];
    for (const [k, on] of keys) { press("Escape"); h.c.select([boss.id]); press(k); expect(busy()).toEqual(on); s.over = { winner: 0 }; expect(busy()).toEqual(none); press(k); expect(busy()).toEqual(none); s.over = null; }
    h.c.startPlace("mex"); expect(busy()).toEqual([null, false, "mex"]); s.over = { winner: 0 }; expect(busy()).toEqual(none);
    h.c.select([boss.id]); press("b"); press("q"); expect(busy()).toEqual(none);
  });
});
/** A box drawn with one finger. */
function canvasBox(h: Awaited<ReturnType<typeof hands>>, a: { x: number; z: number }, b: { x: number; z: number }): void {
  h.hold(a, 0); h.pull([b]); h.drop(b, { button: 0, shiftKey: false });
}

describe("the angle of the view", () => {
  const key = (k: string, more = {}, t = "keydown") => win.emit(t, { key: k, code: "", target: {}, preventDefault() {}, ...more }), at = (...x: number[]) => x.map((v) => ({ x: v, z: 300 }));

  test("for one who watches it follows the pointer while Command or Ctrl is held, and stays when the key is let go", async () => {
    for (const held of [{ metaKey: true }, { ctrlKey: true }]) {
      const { s } = setup(), h = await hands(s, [], -1);
      h.pull(at(300, 303, 306), held); expect(h.went()).toEqual([]); // the hand shakes a little when it reaches for the key
      h.pull([{ x: 310, z: 300 }, { x: 330, z: 270 }], held); expect(h.went()).toEqual(["turn 4 0", "turn 20 -30"]);
      h.pull([{ x: 340, z: 270 }]); expect(h.went()).toEqual([]);
      h.pull([{ x: 500, z: 290 }], held); expect(h.went()).toEqual([]); // it begins where the pointer is now
    }
  });

  test("a hand that moves to the side goes up and down a little too, and that does not tilt the view", async () => {
    const { s } = setup(), h = await hands(s, [], -1), held = { metaKey: true }, go = (...p: [number, number][]) => { h.pull([{ x: 300, z: 300 }, ...p.map(([x, z]) => ({ x, z }))], held); key("Meta", { metaKey: false }, "keyup"); return h.went(); };
    expect(go([320, 304], [400, 290], [500, 312])).toEqual(["turn 20 0", "turn 80 0", "turn 100 0"]);
    expect(go([320, 304], [400, 322], [410, 318])).toEqual(["turn 20 0", "turn 80 18", "turn 10 -4"]); // until it is clear that it is meant, and then all of it counts
    expect(go([301, 303], [400, 290])).toEqual(["turn 99 0"]); // nor does it when it shook before it began
    expect(go([302, 310], [303, 306])).toEqual(["turn 2 10", "turn 1 -4"]); // one that goes up or down more than to the side means it at once
    expect(go([400, 306], [302, 319], [303, 330])).toEqual(["turn 100 0", "turn -98 0", "turn 1 11"]); // but not one that has been to the side and comes back
  });

  test("however the hand moves: as long as the pointer is no further away than a hand shakes nothing happens and a click counts, and then the view follows it", async () => {
    const { s, e } = setup(), h = await hands(s, [], -1), held = { metaKey: true, shiftKey: false }, steps = [-5, 0, 4, 9, 21], all = steps.flatMap((x) => steps.map((y) => ({ x, y }))), wrong: unknown[] = [];
    for (const a of all) for (const b of all) for (const c of all) {
      const path = [a, b, c], put = path.map(({ x, y }) => ({ x: e.x + x, z: e.z + y })), first = path.findIndex(({ x, y }) => Math.hypot(x, y) > 6), high = path.findIndex(({ y }, i) => { const up = Math.abs(y); return up > 20 || (up > 6 && path.slice(0, i + 1).every((p) => Math.abs(p.x) < up)); });
      const want = path.flatMap(({ x, y }, i) => { const was = path[i - 1] ?? { x: 0, y: 0 }; return first >= 0 && i >= first ? [`turn ${x - was.x} ${high >= 0 && i >= high ? y - was.y : 0}`] : []; });
      h.c.select([]); h.pull([e].map(({ x, z }) => ({ x, z })), held); h.hold({ x: e.x, z: e.z }, 0, held); h.pull(put, held); h.drop(put[2]!, { button: 0, ...held }); key("Meta", { metaKey: false }, "keyup");
      const went = h.went(), chosen = h.c.selection.includes(e); if (went.join() !== want.join() || chosen !== first < 0) wrong.push({ path, want, went, chosen });
    }
    expect(wrong.slice(0, 3)).toEqual([]);
  });

  test("for one who plays it does so only when the match is over", async () => {
    const { s, e } = setup(), h = await hands(s, [e]), all = () => { h.pull(at(300, 320, 340), { metaKey: true }); key("n"); return h.went(); };
    expect(all()).toEqual([]);
    s.over = { winner: 0 }; expect(all()).toEqual(["turn 20 0", "turn 20 0", "straight"]);
  });

  test("N is the usual angle again, but with Ctrl or Command it is a new window", async () => {
    const { s } = setup(), h = await hands(s, [], -1);
    key("n", { ctrlKey: true }); key("n", { metaKey: true }); expect(h.went()).toEqual([]);
    key("n"); expect(h.went()).toEqual(["straight"]);
  });

  test("a button that is down meanwhile draws no box and selects nothing, and a click alone still selects", async () => {
    const { s, e } = setup(), boss = s.commander(0)!, h = await hands(s, [boss], -1), meta = { metaKey: true, shiftKey: false }, off = { x: e.x + 200, z: e.z }, back = { x: e.x, z: e.z };
    h.hold(off, 0, meta); h.pull([{ x: e.x + 100, z: e.z }, back], meta); expect([h.c.box, h.went()]).toEqual([null, ["turn -100 0"]]);
    h.drop(back, { button: 0, ...meta }); expect(h.c.selection).toEqual([boss]);
    h.hold(off, 0, { shiftKey: false }); h.pull([back]); expect(h.c.box).not.toBeNull(); h.pull([{ x: e.x - 9, z: e.z }, off], meta); expect(h.c.box).toBeNull(); // a box that was begun before
    h.drop(off, { button: 0, ...meta }); expect(h.c.selection).toEqual([boss]);
    h.pull([back]); h.tap(back, meta); expect(h.c.selection).toEqual([e]);
    h.went(); h.hold(off, 1); h.pull([back, off], meta); expect(h.went()).toEqual(["pan 0 0", "turn 200 0"]); h.pull([back]); expect(h.went()).toEqual(["pan 200 0"]); // the middle button moves the view before and after
  });

  test("a zoom goes to the middle while the angle changes, or it would go wherever the pointer has got to", async () => {
    const { s } = setup(), h = await hands(s, [], -1), roll = (more = {}) => { h.wheel({ x: 500, z: 200 }, { deltaY: 10, wheelDeltaY: -30, ...more }); return h.went().map((w) => w.replace(/[\d.]+ /, "")); }, meta = { metaKey: true };
    expect(roll(meta)).toEqual(["zoom at 500 200"]);
    h.pull(at(300, 330, 360), meta); h.went(); expect(roll(meta)).toEqual(["zoom at the middle"]);
    key("Meta", { metaKey: false }, "keyup"); expect(roll({ altKey: true })).toEqual(["zoom at 500 200"]);
    h.pull(at(300, 330, 360), meta); h.went(); win.emit("blur", {}); expect(roll(meta)).toEqual(["zoom at 500 200"]); // another window has the keys
    expect(roll({ ctrlKey: true })).toEqual(["zoom at 500 200"]); h.pull(at(300, 330)); expect(h.went()).toEqual([]); // two fingers that pinch look like Ctrl and a wheel
  });

  test("so does two fingers on a touchpad in Safari, and + and − with Ctrl held, but fingers on the glass zoom where they are", async () => {
    const { s } = setup(), h = await hands(s, [], -1), held = { ctrlKey: true }, pinch = (scale: number) => ["gesturestart", "gesturechange"].forEach((type, i) => page.emit(type, { type, scale: i ? scale : 1, clientX: 510, clientY: 220, preventDefault() {} }));
    const ways: Record<string, () => void> = { wheel: () => h.wheel({ x: 500, z: 200 }, { deltaY: 10, wheelDeltaY: -30, ...held }), apart: () => pinch(2), together: () => pinch(0.5), ...Object.fromEntries(["+", "=", "-"].map((k) => [k, () => { key(k, held); h.c.update(0.1); key(k, held, "keyup"); }])) };
    const each = () => Object.entries(ways).map(([way, go]) => { h.went(); go(); return `${way}: ${h.went().map((w) => w.replace(/^zoom [\d.]+ /, "")).join()}`; }), all = (where: string, pinched = where) => Object.keys(ways).map((way) => `${way}: ${/apart|together/.test(way) ? pinched : where}`);
    h.pull(at(500), held); h.c["my"] = 200; expect(each()).toEqual(all("at 500 200", "at 510 220"));
    h.pull([{ x: 540, z: 200 }, { x: 500, z: 200 }], held); expect(each()).toEqual(all("at the middle"));
    h.finger.down({ x: 100, z: 300 }, 1); h.finger.down({ x: 200, z: 300 }, 2); h.went(); h.finger.move({ x: 300, z: 300 }, 2); expect(h.went()).toEqual(["pan -50 0", "zoom 0.5 at 200 300"]); h.finger.up({ x: 300, z: 300 }, 2); h.finger.up({ x: 100, z: 300 }, 1);
    key("Control", {}, "keyup"); h.pull([{ x: 500, z: 200 }]); expect(each()).toEqual(all("at 500 200", "at 510 220"));
  });

  test("whatever opens over a match ends a turn that has begun, and lets go of the keys: the help, the tech tree and the last screen", async () => {
    const { s } = setup(), h = await hands(s, [], 0), held = { metaKey: true }, on = { ...held, target: {} }; s.over = { winner: 0 };
    for (const [name, open] of [["help", () => h.c.help()], ["tree", () => h.c.tree()], ["end", () => h.c.done()]] as const) {
      key("ArrowLeft"); h.pull(at(300, 330), held); h.c.update(0.1); expect([name, h.went()]).toEqual([name, ["turn 30 0", "pan -90 0"]]);
      open(); h.pull(at(360, 500), on); h.c.update(0.1); expect([name, h.went()]).toEqual([name, []]);
      h.pull(at(360, 390), held); expect([name, h.went()]).toEqual([name, ["turn 30 0"]]); key("Meta", {}, "keyup"); // back on the map it begins anew
    }
    const main = await Bun.file(new URL("../src/main.ts", import.meta.url)).text(), last = main.slice(main.indexOf("private finish()"), main.indexOf(`("end").showModal()`)); expect(last).toContain("this.ctl.done()");
  });

  test("when the last screen comes up both sides are in sight, without fog", async () => {
    const { s } = setup(), h = await hands(s, [], 0); expect(h.c.overlay.viewer).toBe(0); s.over = { winner: 0 };
    h.c.done(); expect([h.c.overlay.viewer, h.c.eyes]).toEqual([ALL, 0]);
    const w = await hands(s, [], -1); w.c.setFog(true); expect(w.c.overlay.viewer).toBe(BOTH); w.c.done(); expect(w.c.overlay.viewer).toBe(ALL);
  });

  test("it begins on the map, not on a panel", async () => {
    const { s } = setup(), h = await hands(s, [], -1);
    h.pull(at(300, 330, 360), { metaKey: true, target: {} }); expect(h.went()).toEqual([]);
    h.pull(at(400, 430), { metaKey: true }); h.pull(at(460), { metaKey: true, target: {} }); expect(h.went()).toEqual(["turn 30 0", "turn 30 0"]); // and goes on over one
  });

  test("a pointer that leaves the window and comes back elsewhere begins anew, or the view would turn by all of the way between", async () => {
    const { s } = setup(), h = await hands(s, [], -1), held = { metaKey: true };
    h.pull(at(300, 330), held); expect(h.went()).toEqual(["turn 30 0"]);
    win.emit("pointerout", { relatedTarget: {} }); h.pull(at(340), held); expect(h.went()).toEqual(["turn 10 0"]); // from the map to a panel it goes on
    win.emit("pointerout", { relatedTarget: null }); h.pull([{ x: 20, z: 550 }], held); expect(h.went()).toEqual([]);
    h.pull([{ x: 50, z: 550 }], held); expect(h.went()).toEqual(["turn 30 0"]);
  });

  test("an arrow key counts no more once Command is down, as a Mac does not tell when it is let go of then", async () => {
    const { s } = setup(), h = await hands(s, [], -1);
    key("ArrowLeft"); h.c.update(0.1); expect(h.went()).toEqual(["pan -90 0"]);
    key("Meta", { metaKey: true }); h.c.update(0.1); expect(h.went()).toEqual([]);
  });

  test("of what lies around a turned view only what is in the picture counts as in view, and what is near is easy to hit", async () => {
    const { s, e } = setup(), twin = s.spawn("engineer", 0, e.x - 300, e.z, 1), h = await hands(s, [], -1), on = { x: e.x, z: e.z }, cam = h.cam as unknown as { free: number; bounds: () => object; project: (x: number, y: number, z: number) => object }, box = cam.bounds();
    const both = [{ x: e.x - 350, z: e.z - 50 }, { x: e.x + 50, z: e.z + 50 }] as const;
    canvasBox(h, ...both); expect(h.c.selection).toContain(twin);
    cam.bounds = () => ({ ...box, free: { sees: (x: number) => x > e.x - 100 } }); canvasBox(h, ...both); expect([twin, e].map((u) => h.c.selection.includes(u))).toEqual([false, true]);
    const beside = e.x + e.def.radius * 3; expect([h.c.unitAt(on.x, on.z), h.c.unitAt(beside, on.z)]).toEqual([e, null]);
    cam.free = 1; cam.project = (x, _, z) => ({ x, y: z, behind: false, scale: 4 }); expect(h.c.unitAt(beside, on.z)).toBe(e); // four times as near as the middle, so it looks four times as large
  });
});

describe("fingers", () => {
  const by = (p: { x: number; z: number }, x: number, z = 0) => ({ x: p.x + x, z: p.z + z }), told = (u: Unit) => u.orders.map((o) => o.t);
  /** An engineer and two tanks, far enough from each other and from everything else for a finger. */
  const field = async (sel: (t: { e: Unit; a: Unit; b: Unit }) => Unit[]) => {
    const s = new Sim(7, [{ name: "A" }, { name: "B" }]), p = { x: 1024, z: 1000 }, e = s.spawn("engineer", 0, p.x, p.z, 1), a = s.spawn("tank", 0, p.x + 100, p.z, 1), b = s.spawn("tank", 0, p.x + 200, p.z, 1);
    s.step();
    const t = { s, e, a, b }, h = await hands(s, sel(t)); h.heard();
    return { ...t, h, f: h.finger, picked: () => h.c.selection.map((u) => u.id), free: { x: p.x + 60, z: p.z + 120 } };
  };

  test("a tap selects one's own unit, sends the selected anywhere else, and deselects when nobody takes orders", async () => {
    const t = await field(() => []), { f, a, b, h } = t;
    f.tap(by(a, 15)); expect([t.picked(), a.orders]).toEqual([[a.id], []]); // a finger is not that exact; a mouse has 11 pixels
    f.tap(t.free); expect([t.picked(), a.orders]).toMatchObject([[a.id], [{ t: "move", x: t.free.x, z: t.free.z }]]);
    f.tap(b); expect([t.picked(), told(a)]).toEqual([[b.id], ["move"]]); // with a mouse the other button would guard it
    const foe = t.s.spawn("tank", 1, 1024, 1090, 1); for (let i = 0; i < 10; i++) t.s.step(); // until it is seen
    f.tap(foe); expect([t.picked(), b.orders]).toMatchObject([[b.id], [{ t: "attack", target: foe.id }]]);
    h.c.select([]); f.tap(foe); expect(t.picked()).toEqual([foe.id]);
    f.tap(t.free); expect(t.picked()).toEqual([]);
    const solar = t.s.spawn("solar", 0, 1200, 1200, 1); f.tap(solar); expect(t.picked()).toEqual([solar.id]); f.tap(t.free); expect(t.picked()).toEqual([]);
  });

  test("two taps select all of that type, and a tap with a factory selected sets its rally point", async () => {
    const t = await field(() => []), { f, a, b } = t;
    f.tap(a); f.tap(a); expect(t.picked()).toEqual([a.id, b.id]);
    const plant = t.s.spawn("land_factory", 0, 1300, 1300, 1);
    t.h.c.select([plant.id]); f.tap(t.free); expect([t.picked(), plant.rally]).toMatchObject([[plant.id], { x: t.free.x, z: t.free.z }]);
  });

  test("one finger moves the map from where it went down, two zoom around their middle, and none of it is an order", async () => {
    const t = await field(({ a }) => [a]), { f, h, a } = t, p = t.free;
    f.down(p); f.move(by(p, 6)); expect(h.went()).toEqual([]);
    f.move(by(p, 30, 5)); f.move(by(p, 40, 5)); expect(h.went()).toEqual(["pan -30 -5", "pan -10 0"]);
    f.up(by(p, 40, 5));
    f.down({ x: 100, z: 300 }, 1); f.down({ x: 200, z: 300 }, 2); f.move({ x: 300, z: 300 }, 2);
    expect(h.went()).toEqual(["pan -50 0", "zoom 0.5 at 200 300"]);
    page.emit("gesturestart", { type: "gesturestart", scale: 1, preventDefault() {} }); page.emit("gesturechange", { type: "gesturechange", scale: 2, preventDefault() {} }); // Safari says it once more
    expect(h.went()).toEqual([]);
    f.up({ x: 100, z: 300 }, 1); f.move({ x: 310, z: 300 }, 2); expect(h.went()).toEqual(["pan -10 0"]); // no jump when one of them lifts
    f.up({ x: 310, z: 300 }, 2);
    expect([a.orders, t.picked(), h.c.box, h.heard()]).toEqual([[], [a.id], null, []]);
  });

  test("a pinch that goes on when a screen has opened over the map zooms no more, and the next one does", async () => {
    for (const name of ["help", "tree", "end", "window"] as const) {
      const { f, h } = await field(() => []), open = { help: () => h.c.help(), tree: () => h.c.tree(), end: () => h.c.done(), window: () => win.emit("blur") }, pinch = (type: string, scale: number) => page.emit(`gesture${type}`, { type: `gesture${type}`, scale, clientX: 200, clientY: 300, preventDefault() {} });
      f.down({ x: 100, z: 300 }, 1); f.down({ x: 200, z: 300 }, 2); pinch("start", 1); f.move({ x: 300, z: 300 }, 2); pinch("change", 2); expect([name, h.went()]).toEqual([name, ["pan -50 0", "zoom 0.5 at 200 300"]]);
      open[name](); f.move({ x: 320, z: 300 }, 2); pinch("change", 2.2); f.up({ x: 100, z: 300 }, 1); pinch("change", 2.3); pinch("end", 2.3); f.up({ x: 320, z: 300 }, 2); expect([name, h.went()]).toEqual([name, []]);
      pinch("start", 1); pinch("change", 2); expect([name, h.went()]).toEqual([name, [expect.stringMatching(/^zoom 0\.\d+ at 200 300$/)]]); // on the touchpad of the same iPad
    }
  });

  test("a finger that lies still can draw a box, and one that lifts again was a slow tap", async () => {
    const t = await field(() => []), { f, h, a, b, e } = t;
    f.hold(by(e, -60, -60)); expect([h.c.held !== null, h.c.box]).toEqual([true, null]);
    f.move(by(b, 60, 60)); expect([h.c.held, h.c.box !== null, h.went()]).toEqual([null, true, []]);
    f.up(by(b, 60, 60)); expect([t.picked(), h.c.box]).toEqual([[a.id, b.id], null]); // the army, without the engineer
    f.hold(t.free); f.up(t.free); expect([t.picked(), told(a), told(b)]).toEqual([[a.id, b.id], ["move"], ["move"]]);
    f.hold(by(e, -60, -60)); f.move(e); f.down(t.free, 2); expect(h.c.box).toBeNull(); // a second finger means the map
    f.up(e); f.up(t.free, 2); expect(t.picked()).toEqual([a.id, b.id]);
    f.hold(by(e, -60, -60)); f.move(e); f.off(e); expect([h.c.box, t.picked()]).toEqual([null, [a.id, b.id]]);
    h.c.select([a.id]); a.orders = []; f.down(t.free); f.off(t.free); expect(a.orders).toEqual([]); // the browser took it
  });

  test("a building goes where one taps or where a held finger lifts, a row where it is drawn, and a bad place stays on show", async () => {
    const t = await field(({ e }) => [e]), { f, h, e, s } = t, at = s.findPlacement("solar", 1024, 1200)!, place = () => { h.c.update(0); return h.c.overlay.place?.ok ?? null; };
    win.emit("pointerdown", { pointerType: "touch" }); h.c.startPlace("solar"); expect(place()).toEqual([]); // with a finger on its button, so it is nowhere yet
    f.down(at); expect(place()).toEqual([]); f.move(by(at, 50)); f.up(by(at, 50)); expect([place(), e.orders]).toEqual([[], []]); // only the map was moved
    f.tap(at); expect([place(), e.orders]).toEqual([null, [{ t: "build", def: "solar", ...at }]]);
    e.orders = []; h.c.startPlace("solar"); f.hold(at); expect(place()).toEqual([true]); f.up(at); expect([place(), e.orders]).toEqual([null, [{ t: "build", def: "solar", ...at }]]);
    e.orders = []; h.c.startPlace("solar"); f.hold(at); f.move(by(at, 120)); const row = place()!; f.up(by(at, 120)); expect([row.length > 1, e.orders.length]).toEqual([true, row.filter(Boolean).length]);
    e.orders = []; h.c.startPlace("solar"); h.heard();
    let bad = { x: 0, z: 0 }; for (let x = 100; x < 1900; x += 16) for (let z = 100; z < 1900; z += 16) { const q = s.snap("solar", x, z); if (!s.canPlace("solar", q.x, q.z)) bad = q; } // a cliff or water
    f.tap(bad); expect([h.heard(), place(), e.orders]).toEqual([["refused"], [false], []]);
    f.down(t.free); f.move(by(t.free, 40)); f.up(by(t.free, 40)); expect(place()).toEqual([]); // it would slide along with the glass
  });

  test("a mode takes the next tap, and a tap whose building or mode was called off meanwhile does nothing", async () => {
    const t = await field(({ a }) => [a]), { f, h, a, b, e } = t;
    h.c.setMode("guard"); f.tap(b); expect([a.orders, h.c.mode, t.picked()]).toEqual([[{ t: "guard", target: b.id }], null, [a.id]]);
    h.c.setMode("move"); f.tap(b); expect(a.orders).toMatchObject([{ t: "move", x: b.x, z: b.z }]);
    a.orders = []; h.c.setMode("patrol"); f.down(t.free); h.c.escape(); f.up(t.free); expect([a.orders, t.picked()]).toEqual([[], [a.id]]);
    h.c.select([e.id]); h.c.startPlace("solar"); f.hold(t.free); h.c.escape(); f.up(t.free); expect([e.orders, t.picked()]).toEqual([[], [e.id]]);
  });

  test("Queue stands for Shift until it is turned off, let go of, or the match is seen through other eyes", async () => {
    const t = await field(({ a }) => [a]), { f, h, a, b } = t, c = h.c;
    c.setQueue(true); expect(c.overlay.showOrders).toBe(true);
    f.tap(t.free); f.tap(by(t.free, 80)); expect(told(a)).toEqual(["move", "move"]);
    f.tap(b); expect(t.picked()).toEqual([a.id, b.id]); f.tap(b); // too soon to be a tap of its own: both tanks
    c.setQueue(false); f.tap(t.free); expect([told(a), c.overlay.showOrders]).toEqual([["move"], false]);
    c.setQueue(true); c.setMode("patrol"); c.escape(); expect([c.queue, c.mode]).toEqual([true, null]);
    c.escape(); expect([c.queue, t.picked()]).toEqual([false, []]);
    c.setQueue(true); c.look(1); expect(c.queue).toBe(false);
    f.tap(b); f.tap(t.free); expect(told(b)).toEqual(["move"]); // from before: who only looks gives no orders
  });

  test("the mouse is as exact as before after a finger, and a finger does not hover", async () => {
    const t = await field(() => []), { f, h, a } = t;
    f.tap(a); expect(h.c.overlay.hover).toBe(0);
    h.over(a); expect(h.c.overlay.hover).toBe(a.id); h.over(by(a, 18)); expect(h.c.overlay.hover).toBe(0);
    h.tap(t.free); expect([t.picked(), a.orders]).toEqual([[], []]); // the left button deselects
  });

  test("a dialog or another window ends what the fingers did", async () => {
    const t = await field(({ a }) => [a]), { f, h, a } = t;
    for (const end of [() => h.c.help(), () => win.emit("blur")]) { f.down(t.free); end(); f.up(t.free); f.hold(t.free); f.move(by(t.free, 90)); end(); f.up(by(t.free, 90)); }
    expect([a.orders, h.c.box, t.picked()]).toEqual([[], null, [a.id]]);
  });

  test("a finger that rests on the map gives no order once another one has touched a button, or somebody else is selected", async () => {
    for (const wait of [0, 0.4]) for (const then of [() => {}, (c: Awaited<ReturnType<typeof hands>>["c"]) => c.army(), (c: Awaited<ReturnType<typeof hands>>["c"]) => c.setQueue(true)]) {
      const t = await field(({ e }) => [e]), { f, h } = t;
      f.down(t.free); h.c.update(wait); win.emit("pointerdown", { pointerType: "touch", pointerId: 2, target: {} }); then(h.c); f.up(t.free);
      expect([t.e, t.a, t.b].map(told)).toEqual([[], [], []]);
    }
    for (const then of [(c: Awaited<ReturnType<typeof hands>>["c"]) => c.army(), (c: Awaited<ReturnType<typeof hands>>["c"]) => c.startPlace("solar"), (c: Awaited<ReturnType<typeof hands>>["c"]) => c.setMode("attackMove")]) { // by a key
      const t = await field(({ e, a }) => [e, a]), { f, h } = t;
      f.hold(t.free); then(h.c); f.up(t.free); expect([t.e, t.a, t.b].map(told)).toEqual([[], [], []]);
    }
    const t = await field(({ e }) => [e]); // it can still move the map, from where it is
    t.f.hold(t.free); t.f.move(by(t.free, 50)); t.h.c.army(); t.f.move(by(t.free, 70)); expect([t.h.went(), t.h.c.box]).toEqual([["pan -20 0"], null]);
  });

  test("a real Shift counts for a finger too: it adds to the orders, the row and the selection", async () => {
    const t = await field(({ e }) => [e]), { h, e, a, b } = t, shift = { shiftKey: true, pointerType: "touch" }, tap = (p: { x: number; z: number }) => h.tap(p, shift);
    h.tap(t.free, { pointerType: "touch" }); tap(by(t.free, 80)); expect(told(e)).toEqual(["move", "move"]); // the first with Shift adds already
    h.c.setMode("attackMove"); tap(t.free); expect([told(e), h.c.mode]).toEqual([["move", "move", "attackMove"], "attackMove"]); h.c.setMode(null);
    const at = t.s.findPlacement("solar", 1024, 1200)!; h.c.startPlace("solar"); tap(at); expect([told(e), h.c.overlay.place?.def]).toEqual([["move", "move", "attackMove", "build"], "solar"]);
    h.c.select([a.id]); tap(b); expect(t.picked()).toEqual([a.id, b.id]);
    h.c.select([b.id]); h.hold(by(a, -40, -40), 0, { ...shift }); h.c.update(0.4); win.emit("pointermove", { ...shift, clientX: a.x + 40, clientY: a.z + 40, pointerId: 1 }); win.emit("pointerup", { ...shift, clientX: a.x + 40, clientY: a.z + 40, pointerId: 1 }); expect(t.picked().sort()).toEqual([a.id, b.id].sort());
    h.tap(t.free, { pointerType: "touch" }); expect(told(a)).toEqual(["move"]); h.tap(by(t.free, 50), { pointerType: "touch" }); expect(told(a)).toEqual(["move"]); // it was let go of
    const last = by(t.free, 90); h.c.select([a.id]); h.hold(last, 0, shift); win.emit("pointerup", { ...shift, shiftKey: false, clientX: last.x, clientY: last.z, pointerId: 1 }); expect(a.orders).toMatchObject([{ t: "move", x: last.x }]); // as with a mouse, what counts is how it is when it lifts
  });

  test("a mode called off while the finger is held does nothing more", async () => {
    for (const slide of [0, 40]) {
      const t = await field(({ a }) => [a]), { f, h, a } = t;
      h.c.setMode("attackMove"); f.hold(t.free); if (slide) f.move(by(t.free, slide)); h.c.escape(); f.up(by(t.free, slide));
      expect([slide, a.orders, t.picked()]).toEqual([slide, [], [a.id]]);
    }
  });

  test("the way stays on show for as long as the real Shift is down, whatever becomes of Queue", async () => {
    const t = await field(({ a }) => [a]), c = t.h.c, key = (type: string, k: string, shiftKey: boolean) => win.emit(type, { key: k, code: "", shiftKey, target: {}, preventDefault() {} });
    for (const k of ["v", "Escape"]) { key("keydown", "Shift", true); key("keydown", k, true); expect([k, c.overlay.showOrders]).toEqual([k, true]); }
    c.setQueue(true); c.setQueue(false); expect(c.overlay.showOrders).toBe(true);
    key("keyup", "Shift", false); expect(c.overlay.showOrders).toBe(false);
  });
});
