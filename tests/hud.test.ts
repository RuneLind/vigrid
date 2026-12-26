import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Controls } from "../src/input/controls.ts";
import type { LlmDriver } from "../src/llm/driver.ts";
import type { Scene3D } from "../src/render/scene.ts";
import { DEFS, SIZES, type DefId } from "../src/sim/defs.ts";
import type { GameMap } from "../src/sim/map.ts";
import { Sim, type Unit } from "../src/sim/sim.ts";
import { ALL, BOTH } from "../src/render/sight.ts";
import { El } from "./page.ts";

let dialog: object | null = null; // one that is open
const page = new Map<string, El>(), $ = (id: string) => { if (!page.has(id)) page.set(id, new El(id)); return page.get(id)!; };
const browser = { innerWidth: 800, innerHeight: 600, devicePixelRatio: 1, getSelection: () => null as object | null, document: { getElementById: $, createElement: (t: string) => new El(t), querySelector: (what: string) => (what === "dialog[open]" ? dialog : null) } };
beforeAll(() => { Object.assign(globalThis, browser); });
afterAll(() => { for (const k of Object.keys(browser)) delete (globalThis as Record<string, unknown>)[k]; }); // other test files share this process

/** The panel of a match, and what its buttons ask for. */
async function panel(s: Sim, sel: Unit[], more: object = {}, drivers: object[] = [], cam: object = { strategic: 0, free: 0, bounds: () => ({ x0: 0, z0: 0, x1: 100, z1: 100 }) }) {
  const { Hud } = await import("../src/ui/hud.ts"), { History } = await import("../src/ui/graphs.ts"), asked: string[] = [], history = new History(s);
  const ctl = {
    me: 0, side: 0, eyes: 0, views: [0, 1], open: false, graphs: false, setFog: (on: boolean) => asked.push(`fog ${on}`), overlay: { viewer: 0, place: null as object | null, showOrders: false, plans: false }, mode: null as string | null, buildKeys: false, box: null, selection: sel,
    queueUnit: (d: DefId, n: number) => asked.push(`queue ${d} ${n}`), startPlace: (d: DefId) => asked.push(`place ${d}`), setMode: (m: string) => asked.push(`mode ${m}`), stop: () => asked.push("stop"), select: (ids: number[]) => asked.push(`select ${ids.join()}`), look: (v: number) => asked.push(`look ${v}`), ...more,
  };
  const hud = new Hud(s, { cam, plan: { legs: [], stops: [] } } as unknown as Scene3D, ctl as unknown as Controls, drivers as LlmDriver[], ["You", "Foe"], history);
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
  return { ctl, hud, history, draw, all, button, click, asked };
}
const setup = () => { const s = new Sim(7, [{ name: "A" }, { name: "B" }]), b = s.commander(0)!, at = s.findPlacement("land_factory", b.x + 90, b.z)!; return { s, b, f: s.spawn("land_factory", 0, at.x, at.z, 1) }; };

test("the bar says when the match waits for a model, in a word short enough for the buttons to stay where they are", async () => {
  const { s } = setup(), { hud } = await panel(s, []), says = (waiting: boolean) => { hud.update(1, { paused: false, speed: 2, waiting }); return [$("speed").textContent, $("speed").title]; };
  expect([says(false), says(true), says(false)]).toEqual([["2×", ""], ["waiting", "for the LLM to answer"], ["2×", ""]]);
});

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

test("the panel says what one is out of and how fast one builds, from 92% and down", async () => {
  const { s } = setup(), h = await panel(s, []), p = s.players[0]!, says = (now: object) => { Object.assign(p, { metal: 700, energy: 0, useM: 20, useE: 100, eff: 0.281 }, now); h.draw(); return $("stall").hidden ? "" : $("stall").textContent; };
  expect([says({}), says({ metal: 0, energy: 700, eff: 0.92 }), says({ eff: 0.93 })]).toEqual(["Out of energy: building at 28% speed", "Out of metal: building at 92% speed", ""]);
});

test("the panel upgrades a factory, shows how far it has come and calls it off", async () => {
  const { s, f } = setup(), h = await panel(s, [f]), up = () => h.button("Upgrade"), keys = () => h.all().filter((b) => $("build").children.includes(b)).map((b) => b.children.find((k) => k.tag === "kbd")?.textContent ?? "").slice(0, -1).join("");
  expect(keys()).toBe("QWERASD");
  expect(up().textContent).toContain("Upgrade");
  expect(up().title).not.toContain("Shift"); // one is all there is
  expect(h.click("Upgrade", () => {})).toEqual(["queue land_factory_2 1"]);
  up().oncontextmenu!({ preventDefault() {}, shiftKey: false }); expect(h.asked.splice(0)).toEqual(["queue land_factory_2 -1"]);
  f.making = { def: "land_factory_2", progress: 0.42 }; h.draw();
  expect($("info").textContent).toContain(`Becoming a ${DEFS.land_factory_2.name}, 42%`);
  expect(up().children.at(-1)!.textContent).toBe("1");
  f.making = null; f.def = DEFS.land_factory_2; h.draw();
  expect([keys(), !!up(), !!h.button(DEFS.heavy_tank.name), !!h.button(DEFS.sniper.name)]).toEqual(["QWERASDZ", false, true, true]);
  // the higher of the two decides, wherever it stands in the selection, and the other can still be upgraded with the button
  const g = s.spawn("land_factory", 0, f.x + 90, f.z + 90, 1);
  for (const both of [[f, g], [g, f]]) { h.ctl.selection = both; h.draw(); expect([keys(), h.click("Upgrade", () => {})]).toEqual(["QWERASDZ", ["queue land_factory_2 1"]]); }
});

test("the panel upgrades extractors without taking them for factories", async () => {
  const { s, f } = setup(), m = s.spawn("mex", 0, 600, 600, 1), n = s.spawn("mex", 0, 700, 600, 1), h = await panel(s, [m]), says = () => { h.draw(); return $("info").textContent; }, build = () => $("build").children.map((b) => b.textContent), up = () => h.button("Upgrade");
  const one = DEFS.mex, two = DEFS.mex_2, idle = `${one.name}${one.role}${one.hp} of ${one.hp} hit points`;
  expect([says(), build()]).toEqual([idle, [`DUpgrade${two.metal} · ${two.energy}`]]); // it is not idle, and has no queue to repeat
  expect([up().title.includes("makes nothing"), up().title.includes("goes on mining"), up().title.includes(two.name), up().title.includes("Shift")]).toEqual([false, true, true, false]);
  expect(h.click("Upgrade", () => {})).toEqual(["queue mex_2 1"]);
  up().oncontextmenu!({ preventDefault() {}, shiftKey: false }); expect(h.asked.splice(0)).toEqual(["queue mex_2 -1"]);
  m.making = { def: "mex_2", progress: 0.42 }; expect(says()).toBe(`${idle}Becoming a ${two.name}, 42%`);
  h.ctl.selection = [m, n]; h.draw(); expect(up().children.at(-1)!.textContent).toBe("1"); // of the two
  n.queue = [{ def: "mex_2", n: 1 }]; h.draw(); expect(up().children.at(-1)!.textContent).toBe("2");
  // with a factory: its own menu, and theirs after it without a key
  h.ctl.selection = [m, f]; h.draw();
  const [land, own] = $("build").children.slice(-3) as [El, El];
  expect([land.textContent.startsWith("DUpgrade"), land.title.includes("The factory makes nothing"), own.textContent.startsWith("Upgrade"), own.title.includes(two.name), $("build").children.at(-1)!.textContent]).toEqual([true, true, true, true, "Repeat the queue"]);
  m.making = null; m.def = two; h.ctl.selection = [m]; expect([says(), build()]).toEqual([`${two.name}${two.role}${m.hp} of ${two.hp} hit points`, []]);
});

test("the panel offers what your own factories make, whatever else is selected, and an unfinished one takes orders too", async () => {
  const { s, f } = setup(), h = await panel(s, [f]), foe = s.spawn("land_factory_2", 1, f.x + 90, f.z + 90, 1), forge = s.spawn("forge", 0, f.x, f.z + 200, 0.5), site = s.spawn("land_factory", 0, f.x + 200, f.z, 0.5);
  const offers = () => $("build").children.map((b) => `${b.children[0]?.textContent ?? ""} ${b.children.at(-1)?.textContent ?? ""}`).join(), icons = () => $("build").children.map((b) => b.children[1]?.src).join(), alone = [offers(), icons()];
  foe.queue = [{ def: "tank", n: 7 }]; forge.queue = [{ def: "jotun", n: 3 }];
  for (const other of [foe, forge, site]) for (const both of [[f, other], [other, f]]) {
    h.ctl.selection = [other]; h.draw(); expect($("build").children.length).toBe(other === foe ? 0 : other.def.build!.options.length + 1); // and Repeat
    h.ctl.selection = both; h.draw();
    expect([offers(), icons()]).toEqual(alone); // nor does a button count or show what is the enemy's
    h.click("Repeat", () => {}); expect([f.repeat, other.repeat]).toEqual([true, other !== foe]); f.repeat = other.repeat = false;
  }
  // the badge counts what waits in the unfinished one too, and alone it says so
  const tank = DEFS.tank.name, badge = () => h.button(tank).children.at(-1)!.textContent;
  f.queue = [{ def: "tank", n: 1 }]; site.queue = [{ def: "tank", n: 4 }]; h.ctl.selection = [f, site]; h.draw(); expect(badge()).toBe("5");
  h.ctl.selection = [site]; h.draw(); expect([badge(), $("info").textContent.includes("Under construction, 50%")]).toEqual(["4", true]);
  expect(h.click(tank, () => { site.progress = 1; })).toEqual([`queue tank 1`]); // it is finished during a slow click
  site.progress = 0.5; f.queue = []; site.queue = [];
  const digger = s.spawn("engineer", 1, f.x, f.z - 90, 1);
  for (const both of [[f, digger], [digger, f]]) { h.ctl.selection = both; h.draw(); expect(offers()).toBe(alone[0]!); }
  // what is too dear goes by your own metal
  const dear = () => { h.draw(); return $("build").children.filter((b) => b.className.includes("poor")).length; };
  for (const both of [[f, foe], [foe, f]]) { h.ctl.selection = both; for (const [mine, theirs, n] of [[900, 0, 0], [0, 900, DEFS.land_factory.build!.options.length]] as const) { s.players[0]!.metal = mine; s.players[1]!.metal = theirs; expect(dear()).toBe(n); } }
});

test("the panel tells of what the player does not see now only what he remembers", async () => {
  const { s, f } = setup(), foe = s.spawn("land_factory", 1, f.x + 90, f.z + 90, 1), p = s.players[0]!, h = await panel(s, [foe]), says = () => { h.draw(); return $("info").textContent; }, chips = () => { h.draw(); return h.all().filter((c) => c.title.startsWith("Only")).map((c) => c.title); };
  const [one, two] = [DEFS.land_factory, DEFS.land_factory_2], sight = (v: number) => p.visible.fill(v), unseen = `${one.name}${one.role}Out of sight`;
  p.ghosts.set(foe.id, { id: foe.id, def: one, owner: 1, x: foe.x, z: foe.z });
  sight(1); foe.making = { def: "land_factory_2", progress: 0.22 };
  expect(says()).toBe(`${one.name}${one.role}${one.hp} of ${one.hp} hit pointsBecoming a ${two.name}, 22%`);
  sight(0); expect(says()).toBe(unseen);
  p.radar.fill(1); foe.hp -= 100; foe.making.progress = 0.5; expect(says()).toBe(unseen);
  foe.making = null; foe.def = two; foe.hp = two.hp; expect(says()).toBe(unseen);
  // in a group too, and a chip picks those it shows
  const old = s.spawn("land_factory", 1, f.x + 90, f.z - 90, 1); h.ctl.selection = [foe, old];
  expect(chips()).toEqual([`Only ${one.name}`]); expect([$("info").textContent, h.click("Only", () => {})]).toEqual(["2 selected2", [`select ${foe.id},${old.id}`]]);
  sight(1); expect(chips()).toEqual([`Only ${one.name}`, `Only ${two.name}`]);
  h.ctl.selection = [foe]; expect(says()).toBe(`${two.name}${two.role}${two.hp} of ${two.hp} hit points`);
  // one who watches without fog sees all. A side always sees its own
  sight(0); for (const viewer of [ALL, BOTH, 1]) { h.ctl.overlay.viewer = viewer; expect(says()).toContain(`${two.name}${two.role}${two.hp} of`); }
  h.ctl.overlay.viewer = 0; expect(says()).toBe(unseen);
  h.ctl.selection = [f]; expect(says()).toContain("hit points");
  // of a dot on the radar one gets to know what it is, as before
  const t = s.spawn("tank", 1, f.x + 60, f.z, 1); t.orders = [{ t: "move", x: 0, z: 0 }]; h.ctl.selection = [t]; expect(says()).toBe(`${DEFS.tank.name}${DEFS.tank.role}Out of sight`);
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

test("the panel shows what the builder of the highest level can build, whichever was selected first", async () => {
  const { s, b } = setup(), put = (id: DefId, i: number) => s.spawn(id, 0, b.x + 60, b.z + 30 * i, 1), [e, e2, one, two] = [put("engineer", 0), put("engineer", 1), put("engineer_2", 2), put("engineer_2", 3)] as [Unit, Unit, Unit, Unit], h = await panel(s, [b]);
  const menu = (...sel: Unit[]) => { h.ctl.selection = sel; h.draw(); return $("build").children.map((x) => `${x.children[0]!.textContent}${x.title.split(":")[0]}`); };
  const name = (id: DefId, i: number) => `${"QWERASDFZXCV"[i]}${DEFS[id].name}`, all = DEFS.engineer_2.build!.options.map(name), more = [`D${DEFS.bastion.name}`, `C${DEFS.fusion.name}`, `V${DEFS.forge.name}`], less = all.filter((t) => !more.includes(t));
  expect([all.length, less.length]).toEqual([12, 9]);
  for (const sel of [[b], [e], [e, e2], [b, e]]) expect(menu(...sel)).toEqual(less);
  for (const sel of [[one], [e, one], [one, e], [b, one], [one, b], [one, two]]) expect(menu(...sel)).toEqual(all);
  // the Sindre dies during a slow click: the button is gone, and the engineer's menu is there
  menu(e, one); expect(h.click(DEFS.fusion.name, () => { h.ctl.selection = [e]; })).toEqual([]); expect(menu(e)).toEqual(less);
  menu(e, one, two); expect(h.click(DEFS.fusion.name, () => { h.ctl.selection = [e, two]; })).toEqual(["place fusion"]);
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
  // an unfinished one can be told before it begins
  other.progress = 0.5; h.draw();
  h.click("Repeat", () => {}); expect(other.repeat).toBe(false);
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
  expect(h.all().map((e) => e.textContent)).toEqual(["MMove", "AAttack", "PPatrol", "GGuard", "SStop"]);
  expect(h.button("Move").className).toBe("for-touch"); // the style hides it where there is a mouse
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
  expect([$("llms").textContent.includes("rush"), $("info").textContent.includes("Raider"), looks().map((b) => [b.textContent, b.hidden, b.className])]).toEqual([false, false, [["Both sides", true, ""], ["You", false, "on"], ["Foe", false, ""]]]);
  looks()[2]!.onclick!({}); expect(h.asked.splice(0)).toEqual(["look 1"]);
  // now with the eyes of the other side. What was told before is not told to it
  news(theirs, "solar"); Object.assign(h.ctl, { me: -1, eyes: 1 }); Object.assign(h.ctl.overlay, { viewer: 1, plans: true, showOrders: false }); (h.ctl as { box: null }).box = null;
  h.draw();
  expect([$("m-now").textContent, says(), told().hidden, $("hint").textContent.includes("Foe"), $("hint").hidden]).toEqual(["222", [], false, true, false]);
  expect([told().textContent.includes("REPORT 1"), $("llms").textContent.includes("rush"), looks().map((b) => b.className)]).toEqual([true, true, ["", "", "on"]]);
  expect([$("info").textContent.includes(`Building ${DEFS.tank.name}, 50%, then 3 ${DEFS.raider.name}`), h.all().length]).toEqual([true, 0]);
  s.tick = 20; news(theirs, "engineer"); news(mine, "solar"); d.report = "REPORT 2"; f.queue = [{ def: "raider", n: 2 }, { def: "tank", n: 1 }, { def: "raider", n: 4 }]; h.draw();
  expect([says(), told().textContent.includes("REPORT 2"), $("info").textContent.includes(`6 ${DEFS.raider.name}`)]).toEqual([[`${DEFS.engineer.name} lost`], true, true]);
  f.making = null; f.progress = 0.5; f.queue = [{ def: "raider", n: 2 }]; h.draw(); expect($("info").textContent).toContain(`Under construction, 50%, then 2 ${DEFS.raider.name}`);
});

test("one who only watches sees no money until a side is chosen", async () => {
  const { s } = setup(), h = await panel(s, [], { me: -1, side: -1, eyes: -1, views: [-1, 0, 1], open: true, overlay: { viewer: -1, place: null, showOrders: false, plans: false } }), top = $("top");
  expect([top.hidden, $("hint").hidden, $("view").children.map((b) => b.hidden)]).toEqual([true, true, [false, false, false, false, false]]);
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
  s.tick = 25; lost(0, "engineer_2"); expect(look(0, 0)).toEqual([...all, `${DEFS.engineer_2.name} lost`]);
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

const WATCH = { me: -1, side: -1, eyes: -1, views: [-1, 0, 1], open: true, graphs: true };
const opts = () => { const o = $("view").children.at(-1)!, [fog, graphs] = o.children.map((l) => l.children[0]!) as [El, El]; return { o, fog, graphs }; };

test("one who watches chooses the fog and the graphs, and one who plays sees neither choice", async () => {
  const { s } = setup(), overlay = { viewer: ALL, place: null, showOrders: false, plans: false }, h = await panel(s, [], { ...WATCH, overlay }), { o, fog, graphs } = opts(), on = () => $("view").children.filter((e) => /\bon\b/.test(e.className)).map((e) => e.textContent);
  const look = (viewer: number) => { overlay.viewer = viewer; h.draw(); return [fog.checked, fog.disabled, on()]; };
  expect([o.hidden, $("graphs").hidden, graphs.checked]).toEqual([false, false, true]);
  expect([look(ALL), look(BOTH), look(1)]).toEqual([[false, false, ["Both sides"]], [true, false, ["Both sides"]], [true, true, ["Foe"]]]);
  fog.checked = false; fog.onchange!(); expect(h.asked.splice(0)).toEqual(["fog false"]);
  graphs.checked = false; graphs.onchange!(); h.draw(); expect([h.ctl.graphs, $("graphs").hidden]).toEqual([false, true]);
  const p = await panel(s, [], { graphs: true });
  expect([opts().o.hidden, $("graphs").hidden]).toEqual([true, true]);
  Object.assign(p.ctl, { open: true }); p.draw(); // the match is over
  expect([opts().o.hidden, $("graphs").hidden]).toEqual([false, false]);
});

test("a drag on the minimap takes the view along, but not under an open dialog", async () => {
  const { s } = setup(), h = await panel(s, []), went: number[] = [];
  Object.assign(h.hud["scene"].cam, { flyTo: (x: number) => went.push(x) });
  const mini = Object.assign($("mini"), { setPointerCapture() {} }) as unknown as { onpointerdown(e: object): void; onpointermove(e: object): void }, at = { clientX: 237, clientY: 28 }; // the middle of it
  const pull = (buttons: number) => { mini.onpointermove({ ...at, buttons }); return went.splice(0); };
  mini.onpointerdown(at); expect(went.splice(0)).toEqual([s.map.size.world / 2]); // a click is enough
  expect([pull(1), pull(0), pull(2)]).toEqual([[s.map.size.world / 2], [], []]);
  dialog = {}; expect(pull(1)).toEqual([]); // the minimap still hears the pointer that went down on it
  dialog = null; expect(pull(1)).toEqual([s.map.size.world / 2]);
});

test("the minimap is dark where no side on show sees", async () => {
  const { s } = setup(), overlay = { viewer: BOTH, place: null, showOrders: false, plans: false }, [a, b] = s.players as [Sim["players"][number], Sim["players"][number]];
  for (const p of [a, b]) { p.visible.fill(0); p.explored.fill(0); }
  a.visible[5] = a.explored[5] = a.explored[6] = 1; b.visible[7] = b.explored[7] = b.explored[9] = 1;
  const h = await panel(s, [], { ...WATCH, overlay });
  let dark = null as number[] | null;
  (h.hud as unknown as { fogCtx: object }).fogCtx = { canvas: {}, createImageData: (w: number, d: number) => ({ data: new Uint8ClampedArray(w * d * 4) }), putImageData: (i: { data: Uint8ClampedArray }) => { dark = [5, 6, 7, 8, 9].map((n) => i.data[n * 4 + 3]!); } };
  const look = (viewer: number): number[] | null => { dark = null; overlay.viewer = viewer; h.draw(); return dark; };
  expect([look(BOTH), look(0), look(1), look(ALL)]).toEqual([[0, 105, 0, 160, 105], [0, 105, 160, 160, 160], [160, 160, 0, 160, 105], null]);
});

test("the notes follow the match: what each side earns, has in the field and has destroyed, until the match is over", async () => {
  const { s, b } = setup(), { History } = await import("../src/ui/graphs.ts"), h = new History(s), foe = s.commander(1)!, [mine, theirs] = s.players as [Sim["players"][number], Sim["players"][number]];
  const run = (n: number) => { for (let i = 0; i < n; i++) { s.step(); h.note(); } }, now = () => h.values.map((m) => m.map((side) => Math.round(side.at(-1)! * 10) / 10));
  run(19); expect(h.times).toEqual([]);
  run(1); expect([h.times, now()]).toEqual([[2], [[2, 2], [30, 30], [0, 0], [0, 0]]]); // the commander alone
  s.spawn("mex", 0, 600, 600, 1); s.spawn("solar", 1, 1500, 1500, 1); const tank = s.spawn("tank", 0, b.x + 60, b.z + 60, 1); s.spawn("engineer", 0, b.x + 60, b.z, 1); s.spawn("laser_tower", 1, foe.x + 90, foe.z, 1);
  run(20); expect(now()).toEqual([[5, 2], [30, 50], [DEFS.tank.metal, 0], [0, 0]]);
  s["hurt"](tank, 1e6, 1); mine.stats.metalMade += 40; // a wreck gave 40 in two seconds
  run(20); expect(now()).toEqual([[25, 2], [30, 50], [0, 0], [0, DEFS.tank.metal]]);
  run(20); expect([h.times, now()[0]]).toEqual([[2, 4, 6, 8], [5, 2]]);
  s["hurt"](foe, 1e6, 0); run(60);
  expect([s.over, h.times.length, theirs.stats.lost > 0]).toEqual([{ winner: 0 }, 4, true]);
});

test("taking notes changes nothing in the match", async () => {
  const { History } = await import("../src/ui/graphs.ts"), { SkirmishAI } = await import("../src/ai/skirmish.ts");
  const play = (noted: boolean) => { const s = new Sim(3, [{ name: "A" }, { name: "B" }]), ais = [0, 1].map((i) => new SkirmishAI(s, i, "normal")), h = new History(s); for (let i = 0; i < 900; i++) { for (const a of ais) a.tick(); s.step(); if (noted) h.note(); } return s.hash(); };
  expect(play(true)).toBe(play(false));
});

test("the graphs show the last numbers, and those of the moment one points at", async () => {
  const { s } = setup(), h = await panel(s, [], { ...WATCH, overlay: { viewer: ALL, place: null, showOrders: false, plans: false } }), box = $("graphs"), rows = () => box.children.slice(1, 5), when = () => box.children[0]!.children.at(-1)!.textContent;
  const numbers = () => rows().map((r) => r.children[0]!.children.slice(1).map((k) => k.textContent)), foot = () => box.children[5]!.textContent, cv = () => rows()[2]!.children[1]!;
  expect([box.children[0]!.textContent, numbers()[0]]).toEqual(["YouFoe", ["", ""]]); // nothing is noted yet
  h.history.times.push(2, 4, 100); [[[1, 2, 3.25], [4, 5, 6]], [[30, 40, 1234], [30, 50, 60]], [[0, 220, 12345], [0, 0, 440]], [[0, 0, 7], [0, 0, 8]]].forEach((m, i) => m.forEach((side, p) => h.history.values[i]![p]!.push(...side)));
  h.draw(); const last = [["3.3", "6.0"], ["1234", "60.0"], ["12.3k", "440"], ["7", "8"]];
  expect([when(), foot(), numbers()]).toEqual(["now", "0:001:40", last]);
  // 34 pixels are left of the first moment, and 6 right of the last
  const point = (k: number) => { cv().onpointermove!({ clientX: 100 + 34 + k * (274 - 40) }); return [when(), numbers()[2]!.join()]; };
  expect([point(0.04), point(0.6), point(0.01), point(-9), point(9)]).toEqual([["at 0:04", "220,0"], ["at 1:40", "12.3k,440"], ["at 0:02", "0,0"], ["at 0:02", "0,0"], ["at 1:40", "12.3k,440"]]);
  point(0.04); h.draw(); expect(when()).toBe("at 0:04");
  cv().onpointerleave!(); expect([when(), numbers()]).toEqual(["now", last]);
});

test("a number below ten million takes at most five characters", async () => {
  const { num } = await import("../src/ui/hud.ts");
  expect([0, 7.4, 9999, 10000, 99949, 99950, 102820, 200000, 1234567].map(num)).toEqual(["0", "7", "9999", "10.0k", "99.9k", "100k", "103k", "200k", "1235k"]);
  for (let n = 1; n < 9e6; n *= 1.0007) if (num(n).length > 5) throw new Error(`${n} is written ${num(n)}`);
});

test("neither line of a graph can hide the other, and each is drawn where its numbers are", async () => {
  const { s } = setup(), h = await panel(s, [], { ...WATCH, overlay: { viewer: ALL, place: null, showOrders: false, plans: false } }), cv = $("graphs").children[1]!.children[1]!, lines: object[] = [], dots: number[][] = [];
  let at: number[] = [], dash: number[] = [];
  const c = { strokeStyle: "", setTransform() {}, setLineDash(d: number[]) { dash = d; }, beginPath() { at = []; }, moveTo() {}, arc: (_: number, y: number, r: number) => dots.push([y, r]), fill() {}, fillText() {}, lineTo: (_: number, y: number) => at.push(y), stroke() { if (at.length > 1) lines.push({ color: this.strokeStyle, dashed: dash.length > 0, at }); } };
  cv.getContext = (() => c) as never;
  h.history.times.push(2, 4); h.history.values[0]!.forEach((side, p) => side.push(0, 7 + p * 0.3)); h.history.values.slice(1).forEach((m) => m.forEach((side) => side.push(0, 7)));
  h.draw();
  const y = (v: number) => 49 - (v / 10) * 41, one = [y(0), y(7)], two = [y(0), y(7.3)];
  expect(lines).toEqual([{ color: "#3fa9dc", dashed: false, at: one }, { color: "#ee6234", dashed: false, at: two }, { color: "#3fa9dc", dashed: true, at: one }]); // the first shows through the second
  expect([dots.map((d) => d[0]), dash]).toEqual([[one[1]!, two[1]!], []]);
  expect(dots[0]![1]! - dots[1]![1]!).toBeGreaterThan(2); // and stands out around the dot of the second
});

test("the graphs grow with the match", async () => {
  const { s } = setup(), h = await panel(s, [], { ...WATCH, overlay: { viewer: ALL, place: null, showOrders: false, plans: false } }), now = () => $("graphs").children[1]!.children[0]!.children.slice(1).map((k) => k.textContent);
  const step = () => { for (let i = 0; i < 20; i++) { s.step(); h.history.note(); } h.draw(); return [h.history.times.length, now().join()]; };
  s.players[0]!.stats.metalMade += 40; const first = step(), then = step();
  expect([first[0], then[0], first[1] === then[1]]).toEqual([1, 2, false]);
});

test("after the match the panel tells of a unit, but offers no orders that nobody would take", async () => {
  const { s, b, f } = setup(), h = await panel(s, [b]);
  expect(h.all().length).toBeGreaterThan(5);
  s.over = { winner: 1 }; h.draw();
  expect([$("panel").hidden, $("info").textContent.includes(DEFS.commander.name), h.all().length]).toEqual([false, true, 0]);
  h.ctl.selection = [f]; h.draw(); expect(h.all().length).toBe(0);
});

test("the tips of the first two graphs name all that makes metal and energy", async () => {
  const { s } = setup(); await panel(s, [], { ...WATCH, overlay: { viewer: ALL, place: null, showOrders: false, plans: false } });
  const tip = (i: number) => $("graphs").children[i]!.title.toLowerCase(), makers = (what: "metal" | "energy") => Object.values(DEFS).filter((d) => d.makes?.[what] || (what === "metal" && d.convert)).map((d) => d.id === "commander" ? d.id : d.name.toLowerCase());
  expect(makers("metal").length).toBeGreaterThan(2);
  expect(makers("metal").filter((n) => !tip(1).includes(n))).toEqual([]);
  expect(makers("energy").filter((n) => !tip(2).includes(n))).toEqual([]);
});

test("both lines of a graph share an axis that ends at a round number", async () => {
  const { s } = setup(), h = await panel(s, [], { ...WATCH, overlay: { viewer: ALL, place: null, showOrders: false, plans: false } }), { roof } = await import("../src/ui/graphs.ts"), cv = $("graphs").children[1]!.children[1]!;
  expect([0, 3, 10, 10.1, 20, 21, 31, 51, 100, 101, 999, 1000, 4229, 88000].map(roof)).toEqual([10, 10, 10, 20, 20, 30, 50, 100, 100, 200, 1000, 1000, 5000, 100000]);
  const lines: { color: string; at: number[][] }[] = [], text: string[] = [];
  let at: number[][] = [];
  const c = { strokeStyle: "", setTransform() {}, setLineDash() {}, beginPath() { at = []; }, moveTo() {}, arc() {}, fill() {}, fillText: (t: string) => text.push(t), lineTo: (x: number, y: number) => at.push([Math.round(x), Math.round(y)]), stroke() { if (at.length > 1) lines.push({ color: this.strokeStyle, at }); } };
  cv.getContext = (() => c) as never;
  h.history.times.push(50, 100); [[[25, 50], [0, 12.5]], ...[1, 2, 3].map(() => [[0, 0], [0, 0]])].forEach((m, i) => m.forEach((side, p) => h.history.values[i]![p]!.push(...side)));
  h.draw();
  expect(text).toEqual(["0", "50"]);
  expect(lines.slice(0, 2)).toEqual([{ color: "#3fa9dc", at: [[151, 29], [268, 8]] }, { color: "#ee6234", at: [[151, 49], [268, 39]] }]);
});

/** A canvas that remembers what is written on it and put into it. */
class Pad extends El {
  words = new Map<string, number>(); puts: { w: number; data: Uint8ClampedArray }[] = []; rects = new Set<string>();
  setPointerCapture() {}
  override getContext() {
    const nothing = () => {}, made = (w: number, h: number) => ({ w, data: new Uint8ClampedArray(w * h * 4) });
    return new Proxy({}, { get: (_, k) => (k === "createImageData" ? made : k === "putImageData" ? (i: Pad["puts"][0]) => this.puts.push(i) : k === "fillText" ? (t: string, x: number, y: number) => this.words.set(t, /\d/.test(t) ? y : x) : k === "fillRect" ? (...at: number[]) => this.rects.add(at.map((v) => v.toFixed(3)).join()) : k === "canvas" ? this : nothing), set: () => true }) as ReturnType<El["getContext"]>;
  }
}
test("the picture of the land shows all of it, to the last corner", async () => {
  const { drawMap } = await import("../src/ui/hud.ts");
  for (const size of Object.values(SIZES)) {
    const W = size.grid + 1, heights = Float32Array.from({ length: W * W }, (_, i) => (i % W > size.grid * 0.9 && i > W * W * 0.9 ? -5 : 50)), at = (x: number, y: number) => img.data[(y * 100 + x) * 4]!; // a lake in the last corner
    let img = { data: new Uint8ClampedArray() };
    drawMap({ createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), putImageData: (i: typeof img) => { img = i; } } as unknown as CanvasRenderingContext2D, { size, heights } as GameMap, 100);
    expect([size.name, at(95, 95), at(80, 80) > 100, at(95, 80) > 100, at(80, 95) > 100]).toEqual([size.name, 16, true, true, true]);
  }
});
test("the small map, the letters along the edges and a click on the small map fit the size of the map", async () => {
  for (const { name, world, cols } of Object.values(SIZES)) {
    const made: Pad[] = [], pad = (t: string) => { const p = new Pad(t); made.push(p); return p; }, over = pad("canvas"), mini = pad("canvas"), usual = browser.document.createElement; page.set("over", over); page.set("mini", mini);
    const s = new Sim(7, [{ name: "A" }, { name: "B" }], name), [a] = s.players, flown: unknown[] = [];
    a!.visible.fill(0); a!.explored.fill(0); a!.visible[cols * cols - 1] = a!.explored[cols] = 1; // the last one of all, and the first one of the second row
    const cam = { strategic: 1, free: 0, overview: true, x: 0, z: 0, bounds: () => ({ x0: 0, z0: 0, x1: world, z1: world }), project: (x: number, _: number, z: number) => ({ x: x + 1000, y: z + 1000 }), flyTo: (...to: unknown[]) => flown.push(to) };
    browser.document.createElement = pad;
    try { await panel(s, [], {}, [], cam); } finally { browser.document.createElement = usual; page.delete("over"); page.delete("mini"); }
    const fog = made.find((p) => p.puts.length && p.width === cols), { w, data } = fog?.puts.at(-1) ?? { w: 0, data: [] }, dark = (x: number, z: number) => data[(z * w + x) * 4 + 3];
    expect([name, w, dark(cols - 1, cols - 1), dark(0, 1), dark(1, 1), dark(cols - 2, cols - 1)]).toEqual([name, cols, 0, 105, 160, 160]);
    const spots = s.map.spots.map((m) => [(m.x / world) * 400 - 2, (m.z / world) * 400 - 2, 4, 4].map((v) => v.toFixed(3)).join()); expect([name, spots.filter((at) => !mini.rects.has(at))]).toEqual([name, []]);
    const side = world / 16; expect([name, ...["A", "P", "2", "16"].map((t) => over.words.get(t)! - 1000)]).toEqual([name, side / 2, world - side / 2, side * 1.5, world - side / 2]);
    const press = () => (mini as unknown as { onpointerdown(e: object): void }).onpointerdown({ pointerId: 1, clientX: 100 + mini.clientWidth, clientY: mini.clientHeight / 2 });
    press(); cam.overview = false; press();
    expect([name, flown]).toEqual([name, [[world, world / 2, 700], [world, world / 2, undefined]]]);
  }
});

test("with the view turned, the small map shows which land is in the picture, and nothing stands along the edges", async () => {
  const drawn: [string, ...number[]][] = [], ink = new Proxy({}, { get: (_, k) => (k === "createImageData" ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : (...a: unknown[]) => { if (["strokeRect", "lineTo", "fillText"].includes(String(k))) drawn.push([String(k), ...a.filter((v) => typeof v === "number")] as [string, ...number[]]); }), set: () => true }), pen = (t: string) => Object.assign(new El(t), { getContext: () => ink, setPointerCapture() {} });
  const { s } = setup(), k = 400 / s.map.size.world, corners = [{ x: 200, z: 300 }, { x: 900, z: 100 }, { x: 700, z: 800 }, { x: 500, z: 700 }];
  const cam = { strategic: 1, free: 0, x: 500, z: 500, corners, bounds: () => ({ x0: 200, z0: 100, x1: 900, z1: 800, ...(cam.free && { free: {} }) }), project: (x: number, _: number, z: number) => ({ x, y: z }), straighten: () => drawn.push(["straight"]) };
  page.set("over", pen("canvas")); page.set("mini", pen("canvas"));
  try {
    const h = await panel(s, [], WATCH, [], cam), look = (free: number) => { drawn.length = 0; cam.free = free; h.draw(); return drawn; }, count = (what: string) => drawn.filter(([w]) => w === what).length, view = $("view"), tip = () => view.children.at(-1)!.children.filter((e) => !e.hidden && e.className.includes("angle")).map((e) => `${e.tag} ${e.textContent}`);
    look(0); expect([count("strokeRect"), count("lineTo"), count("fillText") > 5]).toEqual([1, 0, true]); expect(tip()).toEqual([expect.stringMatching(/^span Hold (⌘|Ctrl) to change the angle$/)]);
    look(1); expect([count("strokeRect"), count("fillText")]).toEqual([0, 0]); expect(drawn.filter(([w]) => w === "lineTo").map(([, ...at]) => at)).toEqual(corners.map((c) => [c.x * k, c.z * k])); expect(tip()).toEqual(["button Back to the usual angle"]);
    look(0.6); expect([count("strokeRect"), count("lineTo"), count("fillText") > 5]).toEqual([0, 4, true]); // on the way there the letters fade
    drawn.length = 0; view.children.at(-1)!.children.find((e) => e.tag === "button")!.onclick!({}); expect(drawn).toEqual([["straight"]]);
  } finally { page.delete("over"); page.delete("mini"); }
});

test("a finger that lies on a unit in a factory takes one away, and lifting it then adds none", async () => {
  const { s, f } = setup(), h = await panel(s, [f]), tank = h.button(DEFS.tank.name), touch = { pointerType: "touch" }, wait = () => new Promise((r) => setTimeout(r, 420));
  tank.onpointerdown!(touch); tank.onpointerup!(); tank.onclick!({}); await wait(); expect(h.asked.splice(0)).toEqual(["queue tank 1"]);
  tank.onpointerdown!(touch); await wait(); tank.oncontextmenu!({ ...touch, preventDefault() {} }); tank.onpointerup!(); tank.onclick!({}); expect(h.asked.splice(0)).toEqual(["queue tank -1"]); // Android has a menu for it as well
  tank.onpointerdown!(touch); tank.onpointercancel!(); await wait(); // the list was scrolled
  tank.onpointerdown!({ pointerType: "mouse" }); await wait(); expect(h.asked.splice(0)).toEqual([]);
  tank.onclick!({}); expect(h.asked.splice(0)).toEqual(["queue tank 1"]);
  tank.onpointerdown!(touch); h.ctl.selection = [s.commander(0)!]; h.draw(); await wait(); expect(h.asked.splice(0)).toEqual([]); // the button is gone
});

test("the buttons for a finger go with who plays, and the last one is a new one when it says something else", async () => {
  const { s, b } = setup(), h = await panel(s, [b], { queue: false, finger: true, escape: () => h.asked.push("escape"), setQueue: (on: boolean) => { h.ctl.queue = on; }, nextIdle: () => h.asked.push("idle"), army: () => h.asked.push("army") }) as Awaited<ReturnType<typeof panel>> & { ctl: { queue: boolean } };
  const bar = () => $("touch").children, says = () => bar().map((k) => k.textContent);
  expect([says(), $("touch").hidden]).toEqual([["Idle builder", "Army", "Queue", "Deselect"], false]);
  for (const k of [0, 1, 3]) bar()[k]!.onclick!({});
  expect(h.asked.splice(0)).toEqual(["idle", "army", "escape"]);
  bar()[2]!.onclick!({}); h.draw(); expect([h.ctl.queue, bar()[2]!.className, $("hint").hidden]).toEqual([true, "on", false]);
  bar()[2]!.onclick!({}); h.draw(); expect([h.ctl.queue, bar()[2]!.className, $("hint").hidden]).toEqual([false, "", true]);
  const off = bar()[3]; h.ctl.mode = "patrol"; h.draw(); expect([says()[3], bar()[3] === off, $("hint").textContent]).toEqual(["Cancel", false, "Tap patrol points, Queue for several"]);
  h.ctl.mode = null; h.ctl.me = -1; h.draw(); expect($("touch").hidden).toBe(true);
});
