import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Controls } from "../src/input/controls.ts";
import type { LlmDriver } from "../src/llm/driver.ts";
import type { Scene3D } from "../src/render/scene.ts";
import { DEFS, type DefId } from "../src/sim/defs.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";

/** A canvas nobody looks at. */
const ink: object = new Proxy(() => {}, { get: (_, k) => (k === "createImageData" || k === "getImageData" ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : ink), apply: () => ink, set: () => true });
/** As much of a page element as the panel uses. */
class El {
  kids: (El | string)[] = []; up: El | null = null;
  hidden = false; open = false; className = ""; title = ""; src = ""; alt = ""; width = 0; height = 0;
  onclick: ((e: object) => void) | null = null; oncontextmenu: ((e: object) => void) | null = null;
  style = { setProperty() {} };
  constructor(readonly tag: string) {}
  classList = { toggle: (c: string, on: boolean) => { const has = new Set(this.className.split(/\s+/).filter(Boolean)); if (on) has.add(c); else has.delete(c); this.className = [...has].join(" "); } };
  append(...k: (El | string)[]) { for (const e of k) if (e instanceof El) e.up = this; this.kids.push(...k); }
  replaceChildren(...k: (El | string)[]) { for (const e of this.children) e.up = null; this.kids = []; this.append(...k); }
  remove() { const up = this.up; if (up) up.kids.splice(up.kids.indexOf(this), 1); this.up = null; }
  replaceWith(e: El) { const up = this.up!; up.kids[up.kids.indexOf(this)] = e; e.up = up; this.up = null; }
  get children(): El[] { return this.kids.filter((e): e is El => e instanceof El); }
  get firstChild(): El | string | null { return this.kids[0] ?? null; }
  get lastElementChild(): El | null { return this.children.at(-1) ?? null; }
  get textContent(): string { return this.kids.map((e) => (e instanceof El ? e.textContent : e)).join(""); }
  set textContent(t: string) { this.replaceChildren(t); }
  setAttribute() {}
  /** A picture remembers its colours. */
  getContext() { return new Proxy(ink, { set: (_, k, v) => { if (k === "fillStyle") this.src += v; return true; } }); }
  toDataURL() { return this.src; }
}
const page = new Map<string, El>(), $ = (id: string) => { if (!page.has(id)) page.set(id, new El(id)); return page.get(id)!; };
const browser = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, getSelection: () => null as object | null, document: { getElementById: $, createElement: (t: string) => new El(t) } };
beforeAll(() => { Object.assign(globalThis, browser); });
afterAll(() => { for (const k of Object.keys(browser)) delete (globalThis as Record<string, unknown>)[k]; }); // other test files share this process

/** The panel of a match, and what its buttons ask for. */
async function panel(s: Sim, sel: Unit[], more: object = {}, drivers: object[] = []) {
  const { Hud } = await import("../src/ui/hud.ts"), asked: string[] = [];
  const ctl = {
    me: 0, side: 0, eyes: 0, views: [0, 1], overlay: { viewer: 0, place: null as object | null, showOrders: false, plans: false }, mode: null as string | null, buildKeys: false, box: null, selection: sel,
    queueUnit: (d: DefId, n: number) => asked.push(`queue ${d} ${n}`), startPlace: (d: DefId) => asked.push(`place ${d}`), setMode: (m: string) => asked.push(`mode ${m}`), stop: () => asked.push("stop"), select: (ids: number[]) => asked.push(`select ${ids.join()}`), look: (v: number) => asked.push(`look ${v}`), ...more,
  };
  const hud = new Hud(s, { cam: { strategic: 0, bounds: () => ({ x0: 0, z0: 0, x1: 100, z1: 100 }) }, plan: { legs: [], stops: [] } } as unknown as Scene3D, ctl as unknown as Controls, drivers as LlmDriver[], ["You", "Foe"]);
  const draw = () => hud.update(1, { paused: false, speed: 1, waiting: false });
  draw();
  const all = () => ["info", "cmds", "build"].flatMap((id) => { const out: El[] = [], dig = (e: El) => { for (const k of e.children) { if (k.tag === "button") out.push(k); dig(k); } }; dig($(id)); return out; });
  const button = (text: string) => all().find((b) => `${b.title} ${b.textContent}`.includes(text))!;
  /** A slow click: the finger goes down, the match goes on, the finger lifts. A button that is gone by then hears nothing. */
  const click = (text: string, meanwhile: () => void, shiftKey = false) => {
    const b = button(text);
    meanwhile(); draw();
    let top: El = b;
    while (top.up) top = top.up;
    if ([...page.values()].includes(top)) b.onclick!({ shiftKey });
    draw();
    return asked.splice(0);
  };
  return { ctl, draw, all, button, click, asked };
}
const setup = () => { const s = new Sim(7, [{ name: "A" }, { name: "B" }]), b = s.commander(0)!, at = s.findPlacement("land_factory", b.x + 90, b.z)!; return { s, b, f: s.spawn("land_factory", 0, at.x, at.z, 1) }; };

test("a slow click on a factory at work is heard", async () => {
  const { s, f } = setup(), h = await panel(s, [f]), tank = DEFS.tank.name;
  f.making = { def: "tank", progress: 0.1 };
  h.draw();
  expect($("info").textContent).toContain(`Building ${tank}, 10%`);
  // the percentage goes up, a unit leaves the queue, the metal runs low, the factory is hit
  expect(h.click(tank, () => { f.making!.progress = 0.11; })).toEqual(["queue tank 1"]);
  expect($("info").textContent).toContain(`Building ${tank}, 11%`);
  f.queue = [{ def: "tank", n: 3 }];
  expect(h.click(tank, () => { f.queue = [{ def: "tank", n: 1 }]; })).toEqual(["queue tank 1"]);
  expect(h.click(tank, () => { s.players[0]!.metal = 0; })).toEqual(["queue tank 1"]);
  expect(h.click(tank, () => { f.hp -= 100; })).toEqual(["queue tank 1"]);
  expect($("info").textContent).toContain(`${f.def.hp - 100} of ${f.def.hp} hit points`);
  h.click("Repeat", () => { f.making!.progress = 0.3; });
  expect(f.repeat).toBe(true);
  h.draw();
  h.click("Repeat", () => { f.making!.progress = 0.4; });
  expect(f.repeat).toBe(false);
});

test("a slow click on a command, a building or a kind of unit is heard", async () => {
  const { s, b } = setup(), t = s.spawn("tank", 0, b.x + 60, b.z + 60, 1), u = s.spawn("tank", 0, b.x + 60, b.z + 90, 1), h = await panel(s, [b]);
  expect(h.click("Patrol", () => { b.hp -= 50; })).toEqual(["mode patrol"]);
  expect(h.click(DEFS.solar.name, () => { b.hp -= 50; })).toEqual(["place solar"]);
  expect(h.click(DEFS.solar.name, () => { s.players[0]!.metal = 0; })).toEqual(["place solar"]);
  h.ctl.selection = [b, t, u];
  h.draw();
  expect(h.click("2", () => { h.ctl.selection = [b, u]; })).toEqual([`select ${u.id}`]); // one tank died meanwhile
  expect($("info").textContent).toBe("2 selected11");
});

/** Two tanks, a raider and an engineer. */
const group = (s: Sim, b: Unit) => (["tank", "raider", "tank", "engineer"] as const).map((d, i) => s.spawn(d, 0, b.x + 60, b.z + 40 * i, 1)) as [Unit, Unit, Unit, Unit];

test("the kinds in a group keep their places when a unit dies", async () => {
  const { s, b } = setup(), [t, r, u] = group(s, b), h = await panel(s, [t, r, u]), chips = () => h.all().filter((c) => c.title.startsWith("Only")), was = chips();
  expect(h.click(DEFS.tank.name, () => { h.ctl.selection = [r, u]; })).toEqual([`select ${u.id}`]);
  expect(chips().every((c, i) => c === was[i])).toBe(true);
});

test("a slow click on something only a dead unit could do does nothing", async () => {
  const { s, b } = setup(), [t, r, u, e] = group(s, b), h = await panel(s, [t, u, r]);
  // the last raider dies: the tanks stay selected
  expect(h.click(DEFS.raider.name, () => { h.ctl.selection = [t, u]; })).toEqual([]);
  // the engineer dies: no tank is asked to build or repair
  for (const what of [DEFS.solar.name, "Repair"]) {
    h.ctl.selection = [t, u, e]; h.draw();
    expect([what, h.click(what, () => { h.ctl.selection = [t, u]; })]).toEqual([what, []]);
  }
});

test("whatever changes during a slow click, a button does what it said, or nothing", async () => {
  const { s, b, f } = setup(), at = (d: DefId, i: number) => s.spawn(d, 0, b.x + 60, b.z + 30 * i, 1), f2 = s.spawn("land_factory", 0, f.x, f.z + 200, 1), army = [at("tank", 0), at("tank", 1), at("engineer", 2)], h = await panel(s, army);
  const { ctl } = h, { solar, tank } = DEFS, repeats = () => [f.repeat, f2.repeat];
  const start = (sel: Unit[], on = [false, false], built = 1) => { Object.assign(ctl, { selection: sel, mode: null, buildKeys: false }); ctl.overlay.place = null; s.players[0]!.metal = 900; for (const u of [...army, f, f2]) Object.assign(u, { hp: u.def.hp, orders: [], queue: [], making: null, progress: 1 }); f.progress = built; [f.repeat, f2.repeat] = on as [boolean, boolean]; h.draw(); };
  // what changes only numbers, text or colours: every button is heard
  const all: Record<string, () => void> = {
    "hit points": () => { for (const u of ctl.selection) u.hp -= 10; }, "a new order": () => { for (const u of ctl.selection) u.orders = [{ t: "move", x: 0, z: 0 }]; }, metal: () => { s.players[0]!.metal = 0; },
    mode: () => { ctl.mode = "patrol"; }, placing: () => { ctl.overlay.place = { def: "solar" }; }, "build keys": () => { ctl.buildKeys = true; }, "order of selection": () => { ctl.selection = [...ctl.selection].reverse(); },
    queue: () => { f.queue = [{ def: "tank", n: 2 }]; }, percentage: () => { f.making = { def: "tank", progress: 0.5 }; },
  };
  for (const [what, change] of Object.entries(all)) {
    for (const [name, asks] of [[`Only ${tank.name}`, `select ${army[0]!.id},${army[1]!.id}`], ["Patrol", "mode patrol"], ["Stop", "stop"], ["Repair", "mode repair"], [solar.name, "place solar"]] as const) {
      start(army);
      expect([what, name, ...h.click(name, change).map((a) => a.split(/[ ,]/).sort().join())]).toEqual([what, name, asks.split(/[ ,]/).sort().join()]);
    }
    for (const on of [false, true]) {
      start([f, f2], [on, on]);
      expect([what, on, h.click(tank.name, change)]).toEqual([what, on, ["queue tank 1"]]);
      start([f, f2], [on, on]); h.click("Repeat", change);
      expect([what, repeats()]).toEqual([what, [!on, !on]]);
    }
  }
  // one of two tanks dies: the chip is for the one that is left
  start(army);
  expect(h.click(`Only ${tank.name}`, () => { ctl.selection = army.slice(1); })).toEqual([`select ${army[1]!.id}`]);
  // what can change the meaning of Repeat, which goes by the first factory that is finished: Repeat is heard if it says the same, the units always
  const gone = () => { ctl.selection = [f2]; }, done = () => { f.progress = 1; }, flip = () => { f.repeat = !f.repeat; };
  for (const a of [false, true]) for (const c of [false, true]) for (const [what, change, built, was, now] of [["gone", gone, 1, a, c], ["done", done, 0.5, c, a], ["flip", flip, 1, a, !a]] as const) {
    start([f, f2], [a, c], built);
    expect([what, a, c, h.click(tank.name, change)]).toEqual([what, a, c, ["queue tank 1"]]);
    start([f, f2], [a, c], built); change(); const before = repeats();
    start([f, f2], [a, c], built); h.click(was ? "Repeating" : "Repeat the", change);
    expect([what, a, c, repeats()]).toEqual([what, a, c, was !== now ? before : what === "gone" ? [a, !was] : [!was, !was]]);
  }
  // Repeat does what it said also when the panel has not caught up yet
  start([f, f2]); const b2 = h.button("Repeat the"); f.repeat = true; b2.onclick!({});
  expect(repeats()).toEqual([true, true]);
});

test("another selection gets its own buttons", async () => {
  const { s, b, f } = setup(), at = (d: DefId, o: 0 | 1, i: number) => s.spawn(d, o, b.x + 60, b.z + 30 * i, 1), h = await panel(s, [at("tank", 0, 1), at("raider", 0, 2)]);
  const chips = () => h.all().filter((c) => c.title.startsWith("Only")).map((c) => c.title.slice(5)), color = () => h.all()[0]!.children[0]!.src, mine = color();
  expect(chips()).toEqual([DEFS.raider.name, DEFS.tank.name]);
  h.ctl.selection = [at("tank", 1, 3), at("tank", 1, 7), at("raider", 1, 4)]; h.draw();
  expect([chips(), color() === mine]).toEqual([[DEFS.raider.name, DEFS.tank.name], false]);
  for (const [a, c] of [["raider", "tank"], ["raider", "flak"], ["engineer", "flak"]] as const) {
    h.ctl.selection = [at(a, 0, 8), at(c, 0, 9)]; h.draw();
    expect(chips().sort()).toEqual([DEFS[a].name, DEFS[c].name].sort());
  }
  h.ctl.selection = [at("scout", 0, 5), at("engineer", 0, 6)]; h.draw();
  expect(chips()).toEqual([DEFS.engineer.name, DEFS.scout.name]);
  // the queue: two fingers take one away, Shift takes five, and Repeat is for the factory that is selected now
  h.ctl.selection = [f]; h.draw();
  const tank = h.button(DEFS.tank.name), other = s.spawn("land_factory", 0, f.x, f.z + 200, 1);
  let menus = 2;
  for (const shiftKey of [false, true]) tank.oncontextmenu!({ shiftKey, preventDefault() { menus--; } });
  expect([h.asked.splice(0), menus]).toEqual([["queue tank -1", "queue tank -5"], 0]);
  expect(h.click(DEFS.tank.name, () => {}, true)).toEqual(["queue tank 5"]);
  h.ctl.selection = [other]; h.draw();
  h.click("Repeat", () => {});
  expect([f.repeat, other.repeat]).toEqual([false, true]);
  // the factory it spoke for is gone, and the other one repeats already: that is not switched off
  h.ctl.selection = [f, other]; h.draw();
  h.click("Repeat the queue", () => { h.ctl.selection = [other]; });
  expect(other.repeat).toBe(true);
  // an unfinished one has nothing to repeat yet
  other.progress = 0.5; h.draw();
  expect(h.button("Repeat")).toBeUndefined();
});

test("the panel follows the match and the selection", async () => {
  const { s, b, f } = setup(), h = await panel(s, [f]), tank = DEFS.tank.name;
  const badge = () => h.button(tank).textContent.split("220 · 1900")[1]; // what comes after the price
  f.queue = [{ def: "tank", n: 3 }]; s.players[0]!.metal = 0; h.draw();
  expect([badge(), h.button(tank).className, h.button("Repeat").className]).toEqual(["3", "poor", "rep"]);
  const before = h.all();
  f.making = { def: "tank", progress: 0.5 }; f.repeat = true; s.players[0]!.metal = 900; h.draw();
  expect([badge(), h.button(tank).className.trim(), h.button("Repeating").className]).toEqual(["4", "", "rep on"]);
  expect(h.all().filter((e, i) => e !== before[i]).map((e) => e.textContent)).toEqual(["Repeating the queue"]); // the others are the same, so the tooltip and the keyboard focus stay
  f.queue = []; f.making = null; h.draw();
  expect(badge()).toBe("");
  // to the commander: other buttons, and the mode and the building that are on show
  h.ctl.selection = [b]; h.ctl.mode = "patrol"; h.ctl.overlay.place = { def: "solar" }; h.draw();
  expect(h.all().filter((e) => /\bon\b/.test(e.className)).map((e) => e.textContent.replace(/\d.*$/, ""))).toEqual(["PPatrol", `W${DEFS.solar.name}`]);
  expect(h.button("Repeat")).toBeUndefined();
  h.ctl.mode = null; h.ctl.overlay.place = null; h.draw();
  expect(h.all().filter((e) => /\bon\b/.test(e.className)).length).toBe(0);
  // a tank takes no orders to build, an enemy none at all
  const t = s.spawn("tank", 0, b.x + 60, b.z + 60, 1), foe = s.spawn("tank", 1, b.x + 90, b.z + 60, 1);
  foe.hp -= 100;
  h.ctl.selection = [t]; h.draw();
  expect(h.all().map((e) => e.textContent)).toEqual(["AAttack", "PPatrol", "GGuard", "SStop"]);
  expect($("info").textContent).toBe(`${tank}${DEFS.tank.role}1550 of 1550 hit points`);
  h.ctl.selection = [foe]; h.draw();
  expect(h.all().map((e) => e.textContent)).toEqual([]);
  h.ctl.selection = [t, b, f]; h.draw();
  expect([$("info").textContent, h.button(DEFS.solar.name) !== undefined]).toEqual(["3 selected111", true]);
  h.ctl.selection = []; h.draw();
  expect($("panel").hidden).toBe(true);
});

test("through the eyes of the other side one sees its money, its news, its factories and what the model was told", async () => {
  const { s } = setup(), foe = s.commander(1)!, at = s.findPlacement("land_factory", foe.x - 90, foe.z)!, f = s.spawn("land_factory", 1, at.x, at.z, 1), [mine, theirs] = s.players as [Sim["players"][number], Sim["players"][number]];
  const d = { side: 1, status: "", error: "", busy: false, turns: 0, log: [{ kind: "plan", text: "rush", at: 1 }, { kind: "say", text: "hello", at: 1 }], report: "REPORT 1" }, h = await panel(s, [f], {}, [d]);
  const told = () => $("llms").children[0]!.children.find((e) => e.tag === "details")!, looks = () => $("view").children.filter((e) => e.tag === "button"), says = () => $("toasts").children.map((e) => e.textContent);
  const news = (p: typeof mine, def: DefId) => p.news.push({ tick: s.tick, kind: "lost", def, text: "", x: 0, z: 0 } as (typeof p.news)[number]);
  mine.metal = 111; theirs.metal = 222; f.making = { def: "tank", progress: 0.5 }; f.queue = [{ def: "raider", n: 3 }];
  s.tick = 10; news(mine, "engineer"); h.draw();
  expect([$("m-now").textContent, says(), told().hidden, $("hint").hidden]).toEqual(["111", [`${DEFS.engineer.name} lost`], true, true]);
  expect([$("llms").textContent.includes("rush"), $("info").textContent.includes("Raider"), looks().map((b) => [b.textContent, b.hidden, b.className])]).toEqual([false, false, [["Everything", true, ""], ["You", false, "on"], ["Foe", false, ""]]]);
  looks()[2]!.onclick!({}); expect(h.asked.splice(0)).toEqual(["look 1"]);
  // now with the eyes of the other side. What was told before is not told to it
  news(theirs, "solar"); Object.assign(h.ctl, { me: -1, eyes: 1 }); Object.assign(h.ctl.overlay, { viewer: 1, plans: true, showOrders: false }); (h.ctl as { box: null }).box = null;
  h.draw();
  expect([$("m-now").textContent, says(), told().hidden, $("hint").textContent.includes("Foe"), $("hint").hidden]).toEqual(["222", [], false, true, false]);
  expect([told().textContent.includes("REPORT 1"), $("llms").textContent.includes("rush"), looks().map((b) => b.className)]).toEqual([true, true, ["", "", "on"]]);
  expect([$("info").textContent.includes(`Building ${DEFS.tank.name}, 50%, then 3 ${DEFS.raider.name}`), h.all().length]).toEqual([true, 0]);
  s.tick = 20; news(theirs, "engineer"); news(mine, "solar"); d.report = "REPORT 2"; f.queue = [{ def: "raider", n: 2 }, { def: "tank", n: 1 }, { def: "raider", n: 4 }]; h.draw();
  expect([says(), told().textContent.includes("REPORT 2"), $("info").textContent.includes(`6 ${DEFS.raider.name}`)]).toEqual([[`${DEFS.engineer.name} lost`], true, true]);
});

test("one who only watches sees no money until a side is chosen", async () => {
  const { s } = setup(), h = await panel(s, [], { me: -1, side: -1, eyes: -1, views: [-1, 0, 1], overlay: { viewer: -1, place: null, showOrders: false, plans: false } }), top = $("top");
  expect([top.hidden, $("hint").hidden, $("view").children.map((b) => b.hidden)]).toEqual([true, true, [false, false, false, false]]);
  Object.assign(h.ctl, { eyes: 0 }); Object.assign(h.ctl.overlay, { viewer: 0 }); h.draw();
  expect([top.hidden, $("hint").hidden]).toEqual([false, true]);
});

test("the hint offers the way back to one's own side only while there are orders to give there", async () => {
  const { s } = setup(), h = await panel(s, [], { me: -1, eyes: 1, overlay: { viewer: 1, place: null, showOrders: false, plans: true } }), hint = $("hint");
  expect([hint.hidden, hint.textContent.includes("give orders")]).toEqual([false, true]);
  s.over = { winner: 1 }; h.ctl.views = [-1, 0, 1]; h.draw();
  expect(hint.hidden).toBe(true);
});

test("what one was told stays on show when the fog lifts, and goes when another side's news comes on", async () => {
  const { s } = setup(), h = await panel(s, []), says = () => $("toasts").children.map((e) => e.textContent), lost = (p: number, def: DefId) => s.players[p]!.news.push({ tick: s.tick, kind: "lost", def, text: "", x: 0, z: 0 } as Sim["players"][number]["news"][number]);
  const look = (viewer: number, eyes: number) => { Object.assign(h.ctl, { eyes }); Object.assign(h.ctl.overlay, { viewer }); h.draw(); return says(); };
  s.tick = 10; lost(0, "commander"); h.draw(); expect(says()).toEqual([`${DEFS.commander.name} lost`]);
  s.tick = 20; lost(0, "engineer"); // told in the same moment as the fog lifts
  const all = [`${DEFS.commander.name} lost`, `${DEFS.engineer.name} lost`];
  expect(look(-1, 0)).toEqual(all); expect(look(0, 0)).toEqual(all);
  expect(look(1, 1)).toEqual([]);
  s.tick = 30; lost(1, "solar"); h.draw(); expect(says()).toEqual([`${DEFS.solar.name} lost`]);
  expect(look(-1, 0)).toEqual([]);
});

test("text one has marked in a model's report stays marked, and the new report comes when it no longer is", async () => {
  const { s } = setup(), d = { side: 1, status: "", error: "", busy: false, turns: 0, log: [], report: "REPORT 1" }, h = await panel(s, [], { me: -1, side: -1, eyes: -1, overlay: { viewer: -1, place: null, showOrders: false, plans: false } }, [d]);
  const fold = $("llms").children[0]!.children.find((e) => e.tag === "details")!, page = fold.children[1]!;
  /** Marks from one letter of the report to another. Below 0 is before the report, above 8 after it. */
  const mark = (from: number, to: number) => { Object.assign(globalThis, { getSelection: () => ({ isCollapsed: from === to, rangeCount: 1, getRangeAt: () => ({ comparePoint: (t: unknown, i: number) => { expect([t, i >= 0 && i <= 8]).toEqual([page.firstChild, true]); return i < from ? -1 : i > to ? 1 : 0; } }) }) }); };
  const next = (n: number) => { d.report = `REPORT ${n}`; h.draw(); return page.textContent; };
  fold.open = true;
  for (const [from, to] of [[2, 5], [0, 1], [7, 8], [-9, 1], [7, 99], [-9, 99]] as const) { mark(from, to); expect([from, to, next(2)]).toEqual([from, to, "REPORT 1"]); }
  fold.open = false; expect(next(2)).toBe("REPORT 2"); fold.open = true; // nobody can copy from a closed one
  // what ends where the report begins, starts where it ends, or is no more than a click, marks nothing in it
  let n = 3; for (const [from, to] of [[-9, -5], [-9, 0], [8, 99], [20, 99], [4, 4]] as const) { mark(from, to); expect([from, to, next(n)]).toEqual([from, to, `REPORT ${n++}`]); }
  Object.assign(globalThis, { getSelection: () => ({ isCollapsed: true, rangeCount: 0, getRangeAt: () => { throw new Error("nothing is marked"); } }) }); expect(next(8)).toBe("REPORT 8");
  Object.assign(globalThis, { getSelection: () => null }); expect(next(9)).toBe("REPORT 9");
});

test("one is asked about a model's plans only where the answer counts", async () => {
  const { s } = setup(), h = await panel(s, [], {}, [{ side: 1, status: "", error: "", busy: false, turns: 0, log: [], report: "" }]), ask = $("llms").children[0]!.children.find((e) => e.tag === "label")!;
  const look = (me: number, viewer: number) => { Object.assign(h.ctl, { me }); Object.assign(h.ctl.overlay, { viewer }); h.draw(); return ask.hidden; };
  expect([look(0, 0), look(-1, 1), look(0, -1)]).toEqual([false, true, false]);
  const w = await panel(s, [], { me: -1, side: -1, eyes: -1, overlay: { viewer: -1, place: null, showOrders: false, plans: false } }, [{ side: 1, status: "", error: "", busy: false, turns: 0, log: [], report: "" }]);
  Object.assign(w.ctl.overlay, { viewer: 1 }); w.draw(); expect($("llms").children[0]!.children.find((e) => e.tag === "label")!.hidden).toBe(false); // who only watches can always choose
});
