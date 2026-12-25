import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { DEFS } from "../src/sim/defs.ts";
import type { Matches } from "../src/ui/matches.ts";
import type { Rows } from "../src/ui/rows.ts";
import { El } from "./page.ts";

/** Requests wait here until a test answers them, and what was put off until a test lets the time pass. */
let asked: { path: string; answer(body: object, status?: number): void; fail(): void }[] = [], later = new Map<number, () => void>(), ids = 0;
const real = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout, fetch: globalThis.fetch };
const settle = () => new Promise<void>((r) => real.setTimeout(r, 5));
const browser = {
  devicePixelRatio: 1, ResizeObserver: class { constructor(private seen: () => void) {} observe() { this.seen(); } }, HTMLInputElement: class {},
  document: { createElement: (t: string) => new El(t), addEventListener() {}, activeElement: null as unknown },
  fetch: (url: string) => new Promise<Response>((ok, no) => asked.push({ path: url.replace("/api/recordings", ""), answer: (body, status = 200) => ok(Response.json(body, { status })), fail: () => no(new TypeError("Failed to fetch")) })),
  setTimeout: (f: () => void) => { later.set(++ids, f); return ids; }, clearTimeout: (n: number) => later.delete(n),
};
beforeAll(() => { Object.assign(globalThis, browser); });
afterAll(() => { for (const k of ["devicePixelRatio", "ResizeObserver", "HTMLInputElement", "document"]) delete (globalThis as Record<string, unknown>)[k]; Object.assign(globalThis, real); }); // other test files share this process
beforeEach(() => { asked = []; later.clear(); });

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

describe("the list of recorded matches", () => {
  const find = (e: El, text: string): El | undefined => e.children.map((k) => (k.tag === "button" && k.textContent === text ? k : find(k, text))).find(Boolean);
  async function page(memory = false) {
    const { Matches } = await import("../src/ui/matches.ts"), root = new El("main");
    const m = new Matches(root as unknown as HTMLElement, () => true, () => (memory ? { log: { from: () => new TextEncoder().encode(LOG) } } : undefined) as never, () => {}) as Matches, box = m["rows"].box as unknown as El;
    box.clientHeight = 500; // ten rows and most of another
    m.show(); await settle();
    const list = () => asked.filter((a) => a.path === ""), answered = new Set<object>();
    /** The list request that is under way, answered. */
    const reply = async (body: object | null, status?: number) => { const r = list().at(-1)!; if (answered.has(r)) throw new Error("the list was not asked for again"); answered.add(r); if (body) r.answer(body, status); else r.fail(); await settle(); };
    const pass = async () => { const all = [...later.values()]; later.clear(); for (const f of all) f(); await settle(); };
    return { ...hand(box, HIGH), m, box, root, reply, pass, list, press: async (text: string) => { find(root, text)!.onclick!({}); await settle(); }, says: () => m["list"].textContent!, opened: () => !m["one"].hidden };
  }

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
    void p.m["open"]("a.vigrid", () => Promise.reject(new Error("it is empty"))); await settle();
    await p.reply(listed(names(3), 0));
    expect(p.text()).toContain("match-2"); expect(p.says()).toContain("a.vigrid cannot be opened: it is empty");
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
