import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { pack, unpack } from "../src/record/pack.ts";
import { Trail } from "../src/record/bytes.ts";
import { gzipSync } from "node:zlib";
import { DEFS } from "../src/sim/defs.ts";
import type { Matches } from "../src/ui/matches.ts";
import type { Rows } from "../src/ui/rows.ts";
import { Doc, El } from "./page.ts";

/** Requests wait here until a test answers them, and what was put off until a test lets the time pass. */
let asked: { path: string; answer(body: object, status?: number): void; send(body: BodyInit, status?: number): void; fail(): void }[] = [], later = new Map<number, () => void>(), ids = 0;
const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, fetch: globalThis.fetch };
const settle = () => new Promise<void>((r) => real.setTimeout(r, 5));
const browser = {
  devicePixelRatio: 1, CSS: { escape: (t: string) => t }, ResizeObserver: class { constructor(private seen: () => void) {} observe() { this.seen(); } }, HTMLInputElement: class {},
  document: new Doc(),
  fetch: (url: string) => new Promise<Response>((ok, no) => asked.push({ path: url.replace("/api/recordings", ""), answer: (body, status = 200) => ok(Response.json(body, { status })), send: (body, status = 200) => ok(new Response(body, { status })), fail: () => no(new TypeError("Failed to fetch")) })),
  setTimeout: (f: () => void) => { later.set(++ids, f); return ids; }, clearTimeout: (n: number) => later.delete(n),
};
beforeAll(() => { Object.assign(globalThis, browser); });
afterAll(() => { for (const k of ["devicePixelRatio", "CSS", "ResizeObserver", "HTMLInputElement", "document"]) delete (globalThis as Record<string, unknown>)[k]; Object.assign(globalThis, real); }); // other test files share this process
beforeEach(() => { asked = []; later.clear(); });

const doc = browser.document;

const HIGH = 46;
const names = (n: number, from = 0) => Array.from({ length: n }, (_, i) => `match-${from + n - 1 - i}`);
const listed = (all: string[], left = all.length) => ({ left, matches: all.map((name) => ({ name, state: "reading" })) });
/** A match that is over at once, as it is kept in memory. */
const LOG = [{ tick: 0, e: "match", format: 1, started: "2026-12-25T10:00:00.000Z", version: "v", seed: 3, wait: false, players: [{ name: "You", who: "person", incomeMul: 1 }, { name: "Script", who: "script", incomeMul: 1 }], types: DEFS }].map((l) => `${JSON.stringify(l)}\n`).join("");

/** What one does with a list, and what one sees of it. */
function hand(box: El, high: number) {
  const tall = box.children[0]!, events = box as unknown as Record<"onclick" | "ondblclick" | "onkeydown", (e: object) => void>;
  const row = (y: number) => tall.children.find((r) => Number(r.dataset.n) === Math.floor((box.scrollTop + y) / high)) ?? tall;
  return {
    chosen: () => box.querySelector(".on")?.textContent, text: () => tall.textContent, row,
    /** A click so far down from the top edge, the second or third in a row with `detail`. */
    click: (y: number, detail = 1) => events.onclick({ target: row(y), detail }),
    twice(y: number, between = () => {}) { this.click(y); between(); this.click(y, 2); events.ondblclick({ target: row(y), detail: 2 }); },
    key: (key: string) => events.onkeydown({ key, preventDefault() {} }),
    wheel: (to: number) => { box.scrollTop = to; (box as unknown as { onscroll(): void }).onscroll(); },
  };
}

const find = (e: El, text: string): El | undefined => e.children.map((k) => (k.tag === "button" && k.textContent === text ? k : find(k, text))).find(Boolean);
async function page(memory = false) {
  const { Matches } = await import("../src/ui/matches.ts"), root = new El("main");
  doc.body.replaceChildren(root);
  const m = new Matches(root as unknown as HTMLElement, () => true, () => (memory ? { log: { from: () => new TextEncoder().encode(LOG) } } : undefined) as never, () => {}) as Matches, box = m["rows"].box as unknown as El;
  box.clientHeight = 500; // ten rows and most of another
  m.show(); await settle();
  const list = () => asked.filter((a) => a.path === ""), answered = new Set<object>();
  /** The list request that is under way, answered. */
  const reply = async (body: object | null, status?: number) => { const r = list().at(-1)!; if (answered.has(r)) throw new Error("the list was not asked for again"); answered.add(r); if (body) r.answer(body, status); else r.fail(); await settle(); };
  const pass = async () => { const all = [...later.values()]; later.clear(); for (const f of all) f(); await settle(); };
  return { ...hand(box, HIGH), m, box, root, reply, pass, list, press: async (text: string) => { find(root, text)!.onclick!({}); await settle(); }, says: () => m["list"].textContent!, opened: () => !m["one"].hidden };
}

describe("the list of recorded matches", () => {
  test("begins at the top, and stays where it is while more of it is read", async () => {
    const p = await page();
    await p.reply(listed(names(300)));
    expect([p.box.scrollTop, p.chosen()]).toEqual([0, undefined]);
    p.wheel(3000); await p.pass(); await p.reply(listed(names(300), 200));
    expect(p.box.scrollTop).toBe(3000);
    p.click(100); const name = p.chosen(), focus = document.activeElement;
    expect(name).toContain("match-232");
    await p.pass(); await p.reply(listed(names(300), 100));
    expect([p.box.scrollTop, p.chosen()]).toEqual([3000, name]);
    expect(document.activeElement).toBe(focus);
  });

  test("keeps what one sees, and the chosen row by its name, when new ones come on top. At the top it shows them", async () => {
    const p = await page();
    await p.reply(listed(names(300)));
    p.wheel(3000); p.click(100); const name = p.chosen()!, first = p.row(0).textContent;
    await p.pass(); await p.reply(listed(names(302)));
    expect([p.chosen(), p.row(0).textContent, p.box.scrollTop]).toEqual([name, first, 3000 + 2 * HIGH]);
    p.wheel(0); await p.pass(); await p.reply(listed(names(303)));
    expect([p.box.scrollTop, p.row(0).textContent]).toEqual([0, expect.stringContaining("match-302")]);
  });

  test("is where it was when one comes back from a match in memory, not at one that was opened before", async () => {
    const p = await page(true);
    await p.reply(listed(names(300)));
    p.twice(100); expect(asked.at(-1)!.path).toBe("/match-297/log");
    asked.at(-1)!.answer({}, 404); await settle();
    p.wheel(3000); p.key("ArrowDown"); p.wheel(3000);
    await p.press("Open it"); expect(p.opened()).toBe(true);
    await p.press("All matches"); expect(p.opened()).toBe(false);
    await p.reply(listed(names(300), 0));
    expect(p.box.scrollTop).toBe(3000);
    p.wheel(0); expect(p.chosen()).toContain("match-296");
  });

  test("a row is not exchanged while the mouse is down on it, or the click would be lost", async () => {
    const p = await page();
    await p.reply(listed(names(300)));
    const row = p.row(100);
    p.box.pressed = true; await p.pass(); await p.reply(listed(names(300), 200));
    expect(p.row(100) === row).toBe(true);
    p.box.pressed = false; await p.pass(); await p.reply(listed(names(300), 0));
    expect(p.row(100) === row).toBe(false);
  });

  const NONE = "No match is recorded yet", CANNOT = "The list cannot be read";
  test("says that it is being read until there is an answer, and only then that there is none", async () => {
    const p = await page();
    expect(p.says()).not.toContain(NONE); expect(p.text()).toContain("being read");
    await p.reply(listed([]));
    expect(p.text()).toContain(NONE); expect(p.text()).not.toContain("being read");
  });

  test("says that it cannot be read, asks again, and takes that back", async () => {
    const p = await page();
    await p.reply(null);
    expect(p.says()).toContain(`${CANNOT}: Failed to fetch`); expect(p.says()).not.toContain(NONE); expect(p.says()).not.toContain("being read");
    await p.pass(); await p.reply({}, 500);
    expect(p.says()).toContain(`${CANNOT}: the server said no (HTTP 500)`);
    await p.pass(); await p.reply(listed(names(20)));
    expect(p.says()).not.toContain(CANNOT); expect(p.text()).toContain("match-19");
    p.click(100); await p.pass(); await p.reply(null);
    expect(p.says()).toContain(CANNOT); expect(p.chosen()).toContain("match-17"); // what is there stays
  });

  test("goes on being read after an opening that failed, and says what failed", async () => {
    const p = await page();
    await p.reply(listed(names(300)));
    await p.pass(); // the next answer is under way
    p.twice(100); asked.at(-1)!.answer({}, 404); await settle();
    const failed = "match-297 cannot be opened: the recording is not there any more";
    expect(p.says()).toContain(failed);
    await p.reply(listed(names(301))); expect(p.text()).toContain("match-300");
    await p.pass(); await p.reply(null); await p.pass(); await p.reply(listed(names(302))); expect(p.text()).toContain("match-301");
    expect(p.says()).toContain(failed);
  });

  test("comes also when an opening failed before the first answer", async () => {
    const p = await page();
    void p.m["open"]("a.idavoll", () => Promise.reject(new Error("it is empty"))); await settle();
    await p.reply(listed(names(3), 0));
    expect(p.text()).toContain("match-2"); expect(p.says()).toContain("a.idavoll cannot be opened: it is empty");
  });

  test("is not asked for any more by one who went back to the menu, and is where it was when one comes again", async () => {
    const p = await page();
    await p.reply(listed(names(300))); p.wheel(3000); await p.pass(); await p.reply(null);
    await p.press("Back to the menu"); expect([p.root.hidden, later.size]).toEqual([true, 0]);
    p.m.show(); await settle(); await p.reply(listed(names(300), 0)); expect(p.box.scrollTop).toBe(3000);
  });

  test("is not asked for any more once a match is open", async () => {
    const p = await page(true);
    await p.reply(listed(names(300))); await p.pass();
    await p.press("Open it"); await p.reply(listed(names(300))); await p.pass();
    expect([p.opened(), p.list().length, later.size]).toEqual([true, 2, 0]);
  });
});

const model = (name: string) => ({ name, who: "model", model: name, incomeMul: 1 }), zeros = { built: 0, lost: 0, killed: 0, metalMade: 0, metalKilled: 0 };
const jsonl = (lines: object[]) => lines.map((l) => `${JSON.stringify(l)}\n`).join("");
const HEAD = { tick: 0, e: "match", format: 1, started: "2026-12-25T10:00:00.000Z", version: "v", seed: 3, wait: false, players: [model("claude-haiku-5-5"), model("claude-sonnet-5-6")], types: DEFS };
const END = { tick: 9000, e: "end", ms: 1, how: "left", stats: [zeros, zeros] };
/** A turn of each side at these ticks. Each builds, and is refused a castle. The tank it has made is lost. */
const round = (n: number) => [0, 1].flatMap((side) => {
  const tick = n * 100 + side * 10, id = n * 10 + side, tank = { id, type: "tank", side, x: 100, z: 100 };
  return [{ tick, e: "report", side, turn: n, text: `report ${n}` }, { tick, e: "answer", side, turn: n, text: "{}", ms: 1, inTokens: 1, outTokens: 1, costUsd: null },
    { tick, e: "command", side, cmd: { c: "produce", factory: 1, def: "tank", count: 1 }, from: { turn: n, order: 0 } },
    { tick, e: "orders", side, turn: n, orders: [{ order: { do: "produce", what: "tank" }, got: "taken" }, { order: { do: "build", what: "castle" }, got: "refused", why: "no such type" }] },
    { tick: tick + 1, e: "finished", ...tank }, { tick: tick + 2, e: "lost", ...tank, built: 1 }];
});
const rounds = (n: number, from = 1) => Array.from({ length: n }, (_, i) => round(from + i)).flat();
/** A page with matches of the server on it. */
async function served(...entries: object[]) {
  const p = await page(), of = (path: string) => asked.filter((a) => a.path === path).at(-1)!, one = p.m["one"] as unknown as El;
  await p.reply({ left: 0, matches: entries.map((e, i) => ({ name: `m${i}`, state: "ready", playing: false, glance: { seed: 3, players: HEAD.players, length: 100, cost: null }, ...e })) });
  /** Until it is so, but not for ever. */
  const until = async (so: () => unknown) => { for (let i = 0; i < 200 && !so(); i++) await settle(); };
  const shown = (text: string) => { const b = find(one, text); return !!b && !b.hidden; };
  return {
    ...p, of, one, until, shown, facts: () => one.querySelector(".facts")!.textContent, saying: () => one.querySelectorAll(".warn, .bad").filter((e) => e.tag === "p" && e.up === one.children[0]).map((e) => e.textContent).join(" ").trim(),
    async open(n: number, log: string) { p.twice(n * HIGH + 5); of(`/m${n}/log`).send(log); await until(() => p.opened()); },
    async again(log: string, n = 0) { await p.press("Read what is new"); of(`/m${n}/log`).send(log); await settle(); await settle(); },
  };
}

describe("\"Save as a file\"", () => {
  const LOGGED = jsonl([HEAD, ...rounds(2), END]), DRAWN = crypto.getRandomValues(new Uint8Array(30_000));
  let files: { name: string; blob: Blob }[] = [];
  const url = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  beforeEach(() => {
    files = []; let last: Blob;
    URL.createObjectURL = (b) => { last = b as Blob; return "blob:x"; }; URL.revokeObjectURL = () => {};
    El.prototype.click = function () { if (this.tag === "a") files.push({ name: (this as unknown as { download: string }).download, blob: last }); else this.onclick?.({}); };
  });
  afterAll(() => { Object.assign(URL, { createObjectURL: url.create, revokeObjectURL: url.revoke }); });
  const saved = async () => { const f = await unpack(new Uint8Array(await files.at(-1)!.blob.arrayBuffer())); return [files.length, files.at(-1)!.name, f.log === LOGGED, Buffer.from(f.drawing).equals(Buffer.from(DRAWN))]; };
  /** A body that breaks off, as when the server goes down in the middle of it. */
  const broken = () => new ReadableStream({ start(c) { c.enqueue(DRAWN.slice(0, 9000)); }, pull(c) { c.error(new TypeError("network error")); } });

  for (const [what, fault] of [["the server is gone", (a) => a.fail()], ["the server has a fault", (a) => a.answer({}, 500)], ["the connection breaks in the middle of it", (a) => a.send(broken())]] as [string, (a: (typeof asked)[0]) => void][])
    test(`saves nothing when ${what} while the drawing is fetched, says so, and can be tried again`, async () => {
      const p = await served({}); await p.open(0, LOGGED);
      await p.press("Save as a file"); p.of("/m0/log").send(LOGGED); fault(p.of("/m0/drawing")); await p.until(() => files.length || /not|cannot/i.test(p.saying()));
      expect(files.length).toBe(0); expect(p.saying()).toContain("Nothing was saved");
      await p.press("Save as a file"); p.of("/m0/log").send(LOGGED); p.of("/m0/drawing").send(gzipSync(DRAWN)); await p.until(() => files.length); await settle();
      expect(await saved()).toEqual([1, "m0.idavoll", true, true]); expect(p.saying()).toBe("");
    });

  test("saves what there is when the server has no drawing, or only a part of one, or the match has no end, and says what is missing", async () => {
    const p = await served({}); await p.open(0, LOGGED);
    const save = async (log: string, drawing: (a: (typeof asked)[0]) => void) => { const n = files.length; await p.press("Save as a file"); p.of("/m0/log").send(log); drawing(p.of("/m0/drawing")); await p.until(() => files.length > n); await settle(); return [files.length, p.saying()]; };
    expect(await save(LOGGED, (a) => a.answer({}, 404))).toEqual([1, expect.stringContaining("has no drawing")]);
    const zipped = gzipSync(DRAWN);
    expect(await save(LOGGED, (a) => a.send(zipped.subarray(0, 20_000)))).toEqual([2, expect.stringContaining("a part of the drawing is missing")]);
    expect(await save(jsonl([HEAD, ...rounds(1)]), (a) => a.send(zipped))).toEqual([3, expect.stringContaining("no end")]);
    expect(await save(LOGGED, (a) => a.send(zipped))).toEqual([4, ""]);
  });

  test("a failure is told where that match is open, and in the list by its name, but not on another match", async () => {
    const p = await served({}, {}); await p.open(0, LOGGED);
    await p.press("Save as a file"); const [log, drawing] = [p.of("/m0/log"), p.of("/m0/drawing")];
    await p.press("All matches"); await p.reply(listed([], 0));
    void p.m["open"]("other", async () => ({ log: LOGGED })); await p.until(() => p.opened());
    log.fail(); drawing.fail(); await settle(); await settle();
    expect(p.saying()).toBe("");
    await p.press("All matches"); expect(p.says()).toMatch(/m0.*Nothing was saved/);
  });

  const OPEN = jsonl([HEAD, ...rounds(2)]), FAILED = "Nothing was saved: Failed to fetch";
  /** Asks for a save of a match, that a test lets fail later. */
  const saving = async (p: Awaited<ReturnType<typeof served>>, n = 0) => { await p.press("Save as a file"); const all = [p.of(`/m${n}/log`), p.of(`/m${n}/drawing`)]; return async () => { for (const a of all) a.fail(); await settle(); await settle(); }; };
  const back = async (p: Awaited<ReturnType<typeof served>>) => { await p.press("All matches"); await p.reply({ left: 0, matches: [0, 1].map((i) => ({ name: `m${i}`, state: "ready", playing: false, glance: { seed: 3, players: HEAD.players, length: 100, cost: null } })) }); };

  test("a failure is told on the match when that was opened again meanwhile, also when it comes while it is being opened", async () => {
    const p = await served({}); await p.open(0, LOGGED); let fail = await saving(p);
    await back(p); await p.open(0, LOGGED); await fail(); expect(p.saying()).toContain(FAILED);
    fail = await saving(p); expect(p.saying()).toBe(""); await back(p); expect(p.says()).not.toContain(FAILED);
    p.twice(5); await fail(); p.of("/m0/log").send(LOGGED); await p.until(() => p.opened()); expect(p.saying()).toContain(FAILED);
    await back(p); void p.m["open"]("a.idavoll", async () => ({ log: LOGGED })); await p.until(() => p.opened()); expect(p.saying()).toBe("");
  });

  test("a failure stays when what is new is read, and what the reading said stays when a save goes well", async () => {
    const p = await served({}); await p.open(0, OPEN); await p.press("Read what is new"); const read = p.of("/m0/log");
    await (await saving(p))(); expect(p.saying()).toContain(FAILED);
    read.send(jsonl([HEAD, ...rounds(3)])); await settle(); await settle(); expect(p.facts()).toContain("0:31"); expect(p.saying()).toContain(FAILED);
    await p.again(jsonl([HEAD, ...rounds(3)])); expect(p.saying()).toContain("Nothing new"); expect(p.saying()).toContain(FAILED);
    await p.press("Save as a file"); p.of("/m0/log").send(LOGGED); p.of("/m0/drawing").send(gzipSync(DRAWN)); await p.until(() => files.length); await settle();
    expect(p.saying()).toContain("Nothing new"); expect(p.saying()).not.toContain("Nothing was saved");
  });

  test("a failure in the list stays when another match is opened and read again, or cannot be saved either, until that save is tried again", async () => {
    const p = await served({}, {}); await p.open(0, LOGGED); const fail = await saving(p);
    await back(p); await p.open(1, OPEN); await fail(); await p.again(OPEN, 1); await (await saving(p, 1))(); expect(p.saying()).toContain(FAILED);
    const other = await saving(p, 1); await back(p); await other();
    expect(p.says()).toContain(`m0: ${FAILED}`); expect(p.says()).toContain(`m1: ${FAILED}`);
    await p.open(0, LOGGED); await saving(p); await back(p); expect(p.says()).not.toContain("m0: Nothing"); expect(p.says()).toContain(`m1: ${FAILED}`);
    await p.press("Back to the menu"); p.m.show(); expect(p.says()).not.toContain("Nothing was saved");
  });

  test("a file that is cut inside its drawing opens, and the page says that it is not whole", async () => {
    const trail = (b: Uint8Array) => { const t = new Trail(); t.add(b); return t; }, file = await pack({ log: trail(new TextEncoder().encode(LOGGED)), drawing: trail(DRAWN) }), p = await served();
    expect((p.m["file"] as unknown as { accept: string }).accept.split(",")).toEqual([".idavoll", ".vigrid"]); // the old name of the game too
    const give = async (b: Uint8Array) => { const input = p.m["file"] as unknown as { files: Blob[]; onchange(): void }; input.files = [Object.assign(new Blob([b as Uint8Array<ArrayBuffer>]), { name: "a.idavoll" })]; input.onchange(); await p.until(() => p.opened()); const say = p.saying(); await p.press("All matches"); return say; };
    expect(await give(file)).toBe("");
    expect(await give(file.slice(0, file.length - 9000))).toContain("This file is not whole");
  });
});

describe("\"Read what is new\"", () => {
  test("keeps the view, the filter, the chosen order and the place, and adds what is new", async () => {
    const p = await served({ playing: true }); await p.open(0, jsonl([HEAD, ...rounds(30)]));
    const v = p.m["view"]!, orders = v["orders"], rows = () => p.m["view"]!["orders"]["rows"].box as unknown as El & { onscroll(): void };
    v["show"]("Orders"); rows().clientHeight = 280;
    const pick = (o: typeof orders) => o["sidePick"] as unknown as El; pick(orders).value = "1"; pick(orders).onchange!();
    orders["unitPick"].value = "tank"; orders["unitPick"].oninput!({} as never);
    const see = (to: number) => { rows().scrollTop = to; rows().onscroll(); return rows().querySelector(".on")?.textContent; }, more = () => p.m["view"]!["orders"]["more"].textContent;
    orders["rows"]["choose"](20); const chosen = see(500), was = more(); expect(chosen).toContain("3:31");
    expect(see(28)).toBeUndefined(); // one has scrolled away from it
    await p.again(jsonl([HEAD, ...rounds(34)]));
    const now = p.m["view"]!, o = now["orders"];
    expect([now["tab"], pick(o).value, o["unitPick"].value, o["count"].textContent]).toEqual(["Orders", "1", "tank", "34 orders"]);
    expect([rows().scrollTop, more()]).toEqual([28, was]); expect(see(500)).toBe(chosen);
    expect(p.facts()).toContain("5:41"); expect(p.saying()).toContain("5:41");
    // the turn of an order is one of those that were read last
    (o["more"] as unknown as El).querySelector(".go")!.onclick!({});
    expect([now["tab"], now["turns"]["page"].children[0]!.children[0]!.textContent]).toEqual(["Turns", "Turn 21 of Ember (Sonnet 5.6)"]);
  });

  test("keeps the chosen turn and its order, also when its answer is what is new, and the moment in the line of time", async () => {
    const p = await served({ playing: true }), [report, ...rest] = round(31); await p.open(0, jsonl([HEAD, ...rounds(30), report!]));
    const v = p.m["view"]!, turns = () => p.m["view"]!["turns"]; turns()["rows"].box["clientHeight" as never] = 300 as never;
    const state = turns()["sidePick"] as unknown as El; state.value = "0"; state.onchange!();
    turns().open(v.s.turns.at(-1)!); const text = () => (turns()["page"] as unknown as El).querySelector(".report")!; text().scrollTop = 33; expect(turns()["page"].textContent).toContain("There is no answer.");
    await p.again(jsonl([HEAD, ...rounds(30), report!, ...rest]));
    expect([turns()["sidePick"].value, turns()["count"].textContent]).toEqual(["0", "31 turns"]);
    expect(turns()["page"].textContent).toContain("Turn 31 of Fjord (Haiku 5.5)"); expect(turns()["page"].textContent).toContain("no such type"); expect(text().scrollTop).toBe(33);
    const s = p.m["view"]!.s; turns().open(s.turns[4]!, 1); p.m["view"]!["go"](530); turns().open(s.turns[4]!, 1); p.m["view"]!["time"].mark(777);
    await p.again(jsonl([HEAD, ...rounds(33)]));
    expect([p.m["view"]!["time"]["now"], (turns()["page"] as unknown as El).querySelector(".asked .on .text")?.textContent]).toEqual([777, "build castle"]);
  });

  test("keeps the places in the other views too, also when the answer to the open turn is what is new", async () => {
    const p = await served({}), [report, ...rest] = round(31); await p.open(0, jsonl([HEAD, ...rounds(30), report!]));
    const v = p.m["view"]!, box = (tab: "turns" | "units" | "economy", what: string) => (v[tab].box as unknown as El).querySelectorAll(what)[0]!;
    v["show"]("Units"); v["units"].open(21); box("units", ".story").scrollTop = 11; box("units", ".tables").scrollTop = 12;
    v["show"]("Economy"); box("economy", ".then").scrollTop = 13;
    const places = () => { const all = [[box("turns", ".report"), box("turns", ".answer"), box("turns", "ol")].map((e) => e?.scrollTop)]; v["show"]("Units"); all.push([box("units", ".story"), box("units", ".tables")].map((e) => e.scrollTop)); v["show"]("Economy"); all.push([box("economy", ".then").scrollTop]); return all; };
    v["show"]("Turns"); v["turns"].open(v.s.turns[4]!, 1); box("turns", ".report").scrollTop = 33; box("turns", ".answer").scrollTop = 22; box("turns", "ol").scrollTop = 44;
    v["show"]("Orders"); await p.again(jsonl([HEAD, ...rounds(30), report!, ...rest.slice(0, 1)]));
    expect(Object.entries(v["views"]).filter(([, w]) => !w.box.hidden).map(([t]) => t)).toEqual(["Orders"]);
    v["show"]("Turns"); expect(places()).toEqual([[33, 22, 44], [11, 12], [13]]);
    v["show"]("Turns"); v["turns"].open(v.s.turns.find((t) => t.turn === 31)!); box("turns", ".report").scrollTop = 55;
    v["show"]("Orders"); await p.again(jsonl([HEAD, ...rounds(31)])); v["show"]("Turns"); expect(box("turns", ".asked").textContent).toContain("no such type"); expect(places()[0]).toEqual([55, 0, 0]);
  });

  test("keeps the filter for one turn, and the chosen unit or type", async () => {
    const p = await served({ playing: true }); await p.open(0, jsonl([HEAD, ...rounds(3)]));
    p.m["view"]!["show"]("Orders"); p.m["view"]!["orders"].only({ turn: p.m["view"]!.s.turns[2]!, place: 0 }); const chip = p.m["view"]!["orders"]["chip"].textContent;
    p.m["view"]!["units"].open(21); const title = () => [p.m["view"]!["units"]["title"].textContent, p.m["view"]!["units"]["story"].children[0]!.textContent, p.m["view"]!["units"]["list"].length], was = title();
    await p.again(jsonl([HEAD, ...rounds(5)]));
    const o = p.m["view"]!["orders"]; expect([o["chip"].textContent, o["chip"].hidden, o["count"].textContent]).toEqual([chip, false, "1 order"]);
    expect(title()).toEqual([was[0]!, was[1]!, 5]); expect((p.m["view"]!["units"].box as unknown as El).querySelector(".tables")!.textContent).toContain("5 built and upgraded");
    p.m["view"]!["units"].losses(); await p.again(jsonl([HEAD, ...rounds(6)])); expect(title()[2]).toBe(12);
  });

  test("adds to the graphs and the line of time", async () => {
    const economy = (n: number) => Array.from({ length: n }, (_, i) => ({ tick: (i + 1) * 10, e: "economy", sides: [0, 1].map(() => ({ energyIn: 30, stats: zeros })) }));
    const p = await served({}); await p.open(0, jsonl([HEAD, ...economy(10)])); const { graphs, time } = { graphs: p.m["view"]!["graphs"], time: p.m["view"]!["time"] };
    expect(graphs["history"].times.at(-1)).toBe(10);
    await p.again(jsonl([HEAD, ...economy(20)]));
    expect([p.m["view"]!["graphs"]["history"].times.at(-1), graphs["end"].textContent, time["s"].length]).toEqual([20, "0:20", 200]);
  });

  test("goes away when the match has ended", async () => {
    const p = await served({ playing: true }); await p.open(0, jsonl([HEAD, ...rounds(3)]));
    expect(p.shown("Read what is new")).toBe(true);
    await p.again(jsonl([HEAD, ...rounds(4), END]));
    expect([p.shown("Read what is new"), p.saying()]).toEqual([false, ""]); expect(p.facts()).toContain("the match was left");
  });

  test("is there for each recording from the server that has no end, but not for one that has, or a file", async () => {
    const p = await served({ playing: false }, { playing: true }); await p.open(0, jsonl([HEAD, ...rounds(3)]));
    expect(p.shown("Read what is new")).toBe(true);
    await p.again(jsonl([HEAD, ...rounds(4)])); expect(p.facts()).toContain("Still being played"); // it was only paused
    await p.press("All matches"); await p.open(1, jsonl([HEAD, ...rounds(3), END])); expect(p.shown("Read what is new")).toBe(false); // it ended after the list was read
    await p.press("All matches"); void p.m["open"]("file", async () => ({ log: jsonl([HEAD, ...rounds(3)]) })); await p.until(() => p.opened()); expect(p.shown("Read what is new")).toBe(false);
  });

  test("says when there is nothing new, also when only the camera has moved, and when it cannot be read", async () => {
    const log = [HEAD, ...rounds(3)], p = await served({}); await p.open(0, jsonl(log)); const facts = p.facts(), view = p.m["view"];
    await p.again(jsonl(log)); expect(p.saying()).toContain("Nothing new"); expect(p.shown("Read what is new")).toBe(true);
    await p.again(jsonl([...log, { tick: 312, e: "camera", ms: 9, x: 1, z: 1, dist: 9 }])); expect(p.saying()).toContain("Nothing new"); expect(p.facts()).toBe(facts);
    await p.press("Read what is new"); p.of("/m0/log").fail(); await settle(); await settle();
    expect(p.saying()).toContain("What is new cannot be read: Failed to fetch"); expect(p.m["view"]).toBe(view);
    await p.again(jsonl([HEAD, ...rounds(4)])); expect(p.saying()).not.toMatch(/Nothing new|cannot/);
  });
});

describe("who uses the keys keeps the place", () => {
  /** What has the focus, by its name. */
  const at = () => { const e = doc.focused; return e.tag === "button" ? e.textContent : e.ariaLabel || e.className || e.tag; };
  /** Enter on a button, or on what is found by a class. The page does not scroll for the focus. */
  const enter = (e: El | null | undefined) => { e!.focus(); expect(doc.focused === e).toBe(true); const { jumps } = doc; e!.onclick!({}); expect(doc.jumps).toBe(jumps); return at(); };
  async function match(...lines: object[]) {
    const p = await served({}); await p.open(0, jsonl([HEAD, ...(lines.length ? lines : [...rounds(4), END])]));
    const v = p.m["view"]!, box = (tab: "turns" | "orders" | "units") => v[tab].box as unknown as El;
    for (const tab of ["turns", "orders", "units"] as const) (v[tab]["rows" as "box"] as unknown as Rows<unknown>).box["clientHeight" as never] = 300 as never;
    return { ...p, v, box, press1: (text: string) => enter(find(p.one, text)), heading: () => box("turns").querySelector(".turn")!.children[0]!.children[0]!.textContent };
  }

  test("\"Next turn\" and \"Previous turn\" again and again, and at the last one the list", async () => {
    const p = await match(), next = () => p.press1("Next turn"), back = () => p.press1("Previous turn");
    expect([next(), next(), p.heading()]).toEqual(["Next turn", "Next turn", "Turn 2 of Fjord (Haiku 5.5)"]);
    expect([next(), next(), next(), next(), next(), p.heading()]).toEqual(["Next turn", "Next turn", "Next turn", "Next turn", "Turns", "Turn 4 of Ember (Sonnet 5.6)"]);
    expect([back(), back()]).toEqual(["Previous turn", "Previous turn"]);
    p.v["turns"].step(-9); p.v["turns"]["draw"](p.v["turns"]["items"][1]); expect(back()).toBe("Turns");
  });

  test("an arrow key while one reads the report: the next one has the focus", async () => {
    const p = await match(); p.box("turns").querySelector(".report")!.focus(); p.v.step(1); expect(at()).toBe("report");
  });

  /** Turns whose answers have a plan, so that all of the answer is folded away. That of the last has none, and it stands open. */
  const planned = (n: number) => rounds(n).map((l) => ("text" in l && l.e === "answer" ? { ...l, text: '{"plan":"win"}' } : l));
  const answer = (p: Awaited<ReturnType<typeof match>>) => { const d = p.box("turns").querySelectorAll("details")[0]!; return { summary: d.children[0]!, raw: d.children[1]!, open: () => { d.open = true; } }; };

  test("an arrow key on \"The whole answer\": the same of the next turn", async () => {
    const p = await match(...planned(4), ...round(5), END);
    answer(p).summary.focus(); p.v.step(1); expect([at(), p.heading()]).toEqual(["summary", "Turn 1 of Ember (Sonnet 5.6)"]);
  });

  test("an arrow key in the text of it: that of the next turn, which is unfolded too", async () => {
    const p = await match(...planned(4), END); answer(p).open(); answer(p).raw.focus(); expect(at()).toBe("raw");
    p.v.step(1); expect([at(), p.heading()]).toEqual(["raw", "Turn 1 of Ember (Sonnet 5.6)"]);
  });

  test("an arrow key in an answer that is not folded away: the whole answer of the turn before", async () => {
    const p = await match(...planned(4), ...round(5), END); p.v["turns"].open(p.v.s.turns[8]!);
    p.box("turns").querySelector(".raw")!.focus(); expect(at()).toBe("raw"); p.v.step(-1); expect([at(), p.heading()]).toEqual(["summary", "Turn 4 of Ember (Sonnet 5.6)"]);
  });

  test("on \"The whole answer\", or in its text, when more is read meanwhile", async () => {
    const p = await match(...planned(4)), more = async (n: number, on: () => El) => { await p.press("Read what is new"); on().focus(); p.of("/m0/log").send(jsonl([HEAD, ...planned(n)])); await settle(); await settle(); return at(); };
    expect(await more(5, () => answer(p).summary)).toBe("summary");
    answer(p).open(); expect(await more(6, () => answer(p).raw)).toBe("raw");
  });

  test("from an order in a turn to its commands and back, and off with the ✕", async () => {
    const p = await match(); p.press1("Next turn");
    expect([p.press1("1 command"), p.v["tab"]]).toEqual(["Orders", "Orders"]);
    p.v["orders"]["rows"]["choose"](0); expect([enter(p.box("orders").querySelector(".go")), p.v["tab"]]).toEqual(["ol", "Turns"]);
    p.press1("1 command"); expect(enter(p.v["orders"]["chip"] as unknown as El)).toBe("Orders");
    const row = p.v["orders"]["rows"]; row.box.focus(); row["choose"](1, true); expect([at(), p.v["tab"]]).toEqual(["ol", "Turns"]); // Enter on a row
  });

  test("from an order to its unit, through the stories, and to all losses", async () => {
    const tank = { id: 9, type: "tank", side: 0, x: 1, z: 1 }, made = Array.from({ length: 160 }, (_, i) => ({ tick: 520 + i, e: "finished", ...tank, id: 100 + i, factory: 8 }));
    const p = await match({ tick: 0, e: "started", id: 8, type: "land_factory", side: 0, x: 1, z: 1, built: 1 }, ...rounds(4), { tick: 500, e: "finished", ...tank, factory: 8 }, { tick: 510, e: "command", side: 0, cmd: { c: "stop", units: [8] } }, ...made, END), v = p.v;
    v["show"]("Orders"); v["orders"].open(v.s.orders.find((r) => r.units[0] === 8)!);
    expect([enter((p.box("orders").querySelector(".chips")!).children[0]), v["tab"]]).toEqual(["story", "Units"]);
    expect(p.press1("Show 13 more")).toBe("story");
    expect([p.press1("#9"), v["units"]["story"].children[0]!.textContent]).toEqual(["story", "Huskarl #9 of Fjord"]);
    expect(p.press1("All losses")).toBe("Units");
    v["units"].open(8); expect([p.press1("Order"), v["tab"]]).toEqual(["Orders", "Orders"]);
  });

  test("when more is read meanwhile: on the same button, and else on the view that is open", async () => {
    const p = await match(...rounds(4)), more = async (n: number) => { await p.press("Read what is new"); return async () => { p.of("/m0/log").send(jsonl([HEAD, ...rounds(n)])); await settle(); await settle(); return at(); }; };
    let come = await more(5); find(p.one, "Next turn")!.focus(); expect(await come()).toBe("Next turn");
    p.v["show"]("Units"); come = await more(6); find(p.box("units"), "Huskarl")!.focus(); expect(await come()).toBe("Units");
  });

  test("who types in a field meanwhile keeps the field, also when the match has ended", async () => {
    const p = await match(...rounds(4)), field = p.v["orders"]["unitPick"] as unknown as El, done = async () => { p.of("/m0/log").send(jsonl([HEAD, ...rounds(4), END])); await settle(); await settle(); };
    p.v["show"]("Orders"); p.v["orders"].only({ turn: p.v.s.turns[0]! }); field.focus(); field.value = "tank"; (field as unknown as { oninput(): void }).oninput(); expect(doc.focused === field).toBe(true);
    await p.press("Read what is new"); field.focus(); await done(); expect(p.shown("Read what is new")).toBe(false); expect(doc.focused === field).toBe(true);
    const q = await match(...rounds(4)), again = find(q.one, "Read what is new")!; again.focus(); again.onclick!({}); q.of("/m0/log").send(jsonl([HEAD, ...rounds(4), END])); await settle(); await settle(); expect(at()).toBe("h2");
  });

  test("back in the list: where one opened the match", async () => {
    const p = await page(true); await p.reply(listed(names(3), 0));
    find(p.root, "Open it")!.focus(); await p.press("Open it"); expect(at()).toBe("h2"); await p.press("All matches"); expect(at()).toBe("Open it");
    find(p.root, "Open a file")!.focus(); void p.m["open"]("a.idavoll", async () => ({ log: LOG })); await settle(); await p.press("All matches"); expect(at()).toBe("Open a file");
    p.box.focus(); void p.m["open"]("a.idavoll", async () => ({ log: LOG })); await settle(); await p.press("All matches"); expect(at()).toBe("Matches");
  });
});

describe("a match without an end", () => {
  test("is said to have none yet, for the server cannot know whether it goes on", async () => {
    const row = (p: Awaited<ReturnType<typeof served>>) => p.box.querySelector(".won")!.textContent, cut = { glance: { seed: 3, players: HEAD.players, length: 225, cost: null } };
    const p = await served(cut); expect(row(p)).toBe("No end yet: 0:22 so far"); expect(row(await served({ ...cut, playing: true }))).toBe("Still being played");
    await p.open(0, jsonl([HEAD, ...rounds(2)])); expect(p.facts()).toStartWith("No end yet: 0:21 so far · map 3 · 25 Dec"); expect(p.facts()).not.toContain("long");
    const q = await served({}); await q.open(0, jsonl([HEAD, ...rounds(2), END])); expect(q.facts()).toContain(" · 15:00 long · ");
  });
  test("or without a number for its map says that it is not known", async () => { const p = await served({}); await p.open(0, jsonl([{ ...HEAD, seed: NaN }])); expect(p.facts()).toContain("map not known"); });
  test("but with a winner says how far it is recorded, and not that he has won so far", async () => {
    const p = await served({}); await p.open(0, jsonl([HEAD, ...rounds(2), { tick: 230, e: "over", winner: 0 }])); expect(p.facts()).toMatch(/ won · map 3 · recorded up to 0:23 · 25 Dec/); expect(p.facts()).not.toContain("so far");
  });
});

describe("the size of the map", () => {
  const said = (p: { box: El }, what = ".map") => p.box.querySelectorAll(what).map((e) => e.textContent);
  const with_ = (more: object) => ({ glance: { seed: 7, players: HEAD.players, length: 100, cost: null, ...more } });

  test("stands in the list and in the line of facts when it is not a normal one", async () => {
    const p = await served(with_({}), with_({ size: "normal" }), with_({ size: "large" }));
    expect(said(p)).toEqual(["Map 7", "Map 7", "Map 7 (large)"]);
    await p.open(2, jsonl([{ ...HEAD, size: "large" }, END])); expect(p.facts()).toContain(" · map 3 (large) · ");
    for (const more of [{}, { size: "normal" }]) { const q = await served({}); await q.open(0, jsonl([{ ...HEAD, ...more }, END])); expect(q.facts()).toContain(" · map 3 · "); }
  });

  test("is followed by what the sides began with, when that was more than their commanders", async () => {
    for (const [outset, says] of [["economy", " · map 3 · began with a small economy · "], ["bare", " · map 3 · 15:00 long · "], [undefined, " · map 3 · 15:00 long · "]] as const) { const p = await served({}); await p.open(0, jsonl([{ ...HEAD, outset }, END])); expect(p.facts()).toContain(says); }
  });

  test("is refused with a reason in the list, and to who opens it all the same, when this game does not have it", async () => {
    const p = await served(with_({ size: "no such size" })), why = "the map has the size “no such size”, which this version of the game does not have";
    expect([said(p), p.box.querySelector(".won")!.textContent]).toEqual([["Map 7 (no such size)"], `Cannot be opened: ${why}`]);
    p.twice(5); p.of("/m0/log").send(jsonl([{ ...HEAD, size: "no such size" }, END])); await p.until(() => p.says().includes("m0 cannot"));
    expect([p.opened(), p.says().includes(`m0 cannot be opened: ${why}`)]).toEqual([false, true]);
  });

  test("is read from the name of a folder with nothing in it, of today and from before", async () => {
    const p = await page();
    await p.reply({ left: 0, matches: ["2026-12-05_21-14-03_map7_opus-5-6_vs_hard", "2026-12-05_21-14-03_map7-large_opus-5-6_vs_hard", "2026-12-05_21-14-03_map7_large_vs_large_2", "notes"].map((name) => ({ name, state: "unreadable" })) });
    expect(said(p)).toEqual(["Map 7", "Map 7 (large)", "Map 7", ""]);
  });

  test("also when a size has more than small letters in its name", async () => {
    const p = await page();
    await p.reply({ left: 0, matches: ["nosuch2", "no-such", "noSuch"].map((size) => ({ name: `2026-12-05_21-14-03_map7-${size}_opus-5-6_vs_hard`, state: "unreadable" })) });
    expect(said(p)).toEqual(["Map 7 (nosuch2)", "Map 7 (no-such)", "Map 7 (noSuch)"]);
  });
});

describe("what the models cost", () => {
  const answer = (side: number, turn: number, costUsd: number | null) => [{ tick: turn * 10, e: "report", side, turn, text: "r" }, { tick: turn * 10, e: "answer", side, turn, text: "{}", ms: 1, inTokens: 5, outTokens: 5, costUsd }];
  const SCRIPT = { name: "Script", who: "script", incomeMul: 1 }, cost = async (players: object[], ...lines: object[][]) => { const p = await served({}); await p.open(0, jsonl([{ ...HEAD, players }, ...lines.flat(), END])); return p.facts().split(" · ").slice(5).join(" · "); };
  test("each of two, and both together", async () => {
    expect(await cost(HEAD.players, answer(0, 1, 0.25), answer(1, 1, 0.5), answer(1, 2, 1))).toBe("Fjord $0.25, Ember $1.50, $1.75 together");
  });
  test("a model whose price is not known does not look as if it were free", async () => {
    expect(await cost(HEAD.players, answer(0, 1, 0.25), answer(1, 1, null))).toBe("Fjord $0.25, Ember price not known, at least $0.25 together");
    expect(await cost(HEAD.players, answer(0, 1, 0.25), answer(0, 2, null), answer(1, 2, 0.5))).toBe("Fjord at least $0.25, Ember $0.50, at least $0.75 together");
    expect(await cost(HEAD.players, answer(0, 1, null), answer(1, 1, null))).toBe("Fjord price not known, Ember price not known");
    expect(await cost(HEAD.players, answer(0, 1, 0.25))).toBe("Fjord $0.25, Ember no answers, $0.25 together");
  });
  test("a turn that timed out may have cost something, and one that never came to the model did not", async () => {
    const failed = (side: number, turn: number, more: object) => [{ tick: turn * 10, e: "report", side, turn, text: "r" }, { tick: turn * 10, e: "failed", side, turn, why: "no", ...more }], late = { ms: 90_000 }, ONE = [HEAD.players[0]!, SCRIPT];
    expect([await cost(ONE, answer(0, 1, 0.25), failed(0, 2, late)), await cost(ONE, failed(0, 1, late)), await cost(HEAD.players, answer(0, 1, 0.25), failed(1, 1, late))]).toEqual(["at least $0.25", "price not known", "Fjord $0.25, Ember price not known, at least $0.25 together"]);
    expect([await cost(ONE, answer(0, 1, 0.25), failed(0, 2, {})), await cost(ONE, failed(0, 1, {}))]).toEqual(["$0.25", ""]);
  });
  test("one model, as it was, and none", async () => {
    expect(await cost([HEAD.players[0]!, SCRIPT], answer(0, 1, 0.25))).toBe("$0.25"); expect(await cost([SCRIPT, HEAD.players[0]!], answer(1, 1, null))).toBe("price not known");
    expect(await cost([HEAD.players[0]!, SCRIPT])).toBe(""); expect(await cost([SCRIPT, SCRIPT])).toBe("");
  });
});

describe("a long list of rows", () => {
  async function rows(n = 100) {
    const { Rows } = await import("../src/ui/rows.ts"), picked: string[] = [], items = Array.from({ length: n }, (_, i) => `row ${i}`);
    const r: Rows<string> = new Rows<string>("Orders", 28, (t) => [t], (t, go) => { if (go) picked.push(t); }), box = r.box as unknown as El;
    box.clientHeight = 290; r.set(items); // ten rows, and ten pixels of another
    return { ...hand(box, 28), r, box, picked, items };
  }

  test("a click on a row that is cut off scrolls as far as is needed to see all of it", async () => {
    const p = await rows();
    p.click(285); expect([p.chosen(), p.box.scrollTop]).toEqual(["row 10", 11 * 28 - 290]);
    p.wheel(1000); p.click(3); expect([p.chosen(), p.box.scrollTop]).toEqual(["row 35", 35 * 28]);
    p.click(100); expect(p.box.scrollTop).toBe(35 * 28);
  });

  test("a double-click opens the row that was clicked first, at both edges", async () => {
    const p = await rows();
    p.twice(285); expect(p.picked).toEqual(["row 10"]);
    p.wheel(1000); p.twice(3); expect(p.picked).toEqual(["row 10", "row 35"]);
  });

  test("a double-click opens that row also when the list moves between the clicks, and nothing when it hit no row", async () => {
    const p = await rows();
    p.twice(100, () => p.wheel(280)); expect(p.picked).toEqual(["row 3"]);
    const few = await rows(3); few.click(10); few.twice(200); expect(few.picked).toEqual([]);
  });

  test("the keys go past an edge by no more than the row", async () => {
    const p = await rows(), at = () => [p.chosen(), p.box.scrollTop];
    p.click(275); p.key("ArrowDown"); expect(at()).toEqual(["row 10", 11 * 28 - 290]);
    p.key("PageDown"); expect(at()).toEqual(["row 19", 20 * 28 - 290]);
    p.key("End"); expect(at()).toEqual(["row 99", 100 * 28 - 290]);
    p.key("PageUp"); p.key("PageUp"); expect(at()).toEqual(["row 81", 81 * 28]);
    p.key("ArrowUp"); expect(at()).toEqual(["row 80", 80 * 28]);
  });

  test("who comes from elsewhere finds the row in the middle, unless it is in sight", async () => {
    const p = await rows();
    p.r.show(50); expect([p.chosen(), p.box.scrollTop]).toEqual(["row 50", 50 * 28 - 145 + 14]);
    p.r.show(52); expect([p.chosen(), p.box.scrollTop]).toEqual(["row 52", 50 * 28 - 145 + 14]);
    p.r.set(p.items.slice(1), "row 90"); expect(p.box.scrollTop).toBe(89 * 28 - 145 + 14);
    p.r.set(p.items); expect(p.box.scrollTop).toBe(0);
  });
});
