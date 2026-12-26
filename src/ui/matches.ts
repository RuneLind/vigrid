import type { Entry, Listed } from "../../server/library.ts";
import { Trail } from "../record/bytes.ts";
import { glance, type Glance } from "../record/glance.ts";
import { mapCalled, notOurs, outsetCalled, readLog } from "../record/log.ts";
import { USUAL, isSize } from "../sim/defs.ts";
import { pack, unpack, unzip } from "../record/pack.ts";
import type { Recorder } from "../record/recorder.ts";
import { HOUSE, called, tell, type Story } from "../record/story.ts";
import { onward, usable } from "./focus.ts";
import { el } from "./hud.ts";
import { MatchView, at, price, spent } from "./match.ts";
import { Rows } from "./rows.ts";

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const when = (iso?: string) => { const d = new Date(iso ?? NaN); return Number.isNaN(+d) ? "" : DAY.format(d); };
const upper = (s: string) => s[0]!.toUpperCase() + s.slice(1);
const button = (text: string, onclick: () => void, props: object = {}) => el("button", { type: "button", textContent: text, onclick, ...props }) as HTMLButtonElement;
type Ending = Pick<Glance, "how" | "winner" | "length">;
/** "Haiku 5.5 won", or why nobody did. */
function ending({ how, winner, length }: Ending, names: string[], playing = false): string {
  if (winner !== undefined) return `${(names[0] === names[1] ? HOUSE[winner] : names[winner]) ?? "Nobody"} won`;
  return how === "limit" ? "No winner: the time was up" : how ? "No winner: the match was left" : playing ? "Still being played" : `No end yet: ${at(length)} so far`; // nothing tells the server whether it was cut off or is paused
}
/** What the models cost: each of two, and both together. */
function bill(s: Story): string[] {
  const models = s.sides.flatMap((p, i) => (p.who === "model" ? [{ p, i }] : [])), known = models.flatMap(({ p }) => p.cost ?? []), sum = price(known.reduce((a, b) => a + b, 0));
  if (models.length < 2) return models.flatMap(({ p }) => (p.cost === null && !p.unpriced ? [] : [spent(p)]));
  return [[...models.map(({ p, i }) => `${HOUSE[i]} ${spent(p)}`), ...(known.length ? [`${models.some(({ p }) => p.unpriced) ? "at least " : ""}${sum} together`] : [])].join(", ")];
}
/** The header says that this is the game's own page: see `mayRead` in server/library.ts. */
const ask = async (path: string): Promise<Response> => { const r = await fetch(`/api/recordings${path}`, { headers: { "x-idavoll": "1" }, cache: "no-store" }); if (!r.ok) throw new Error(r.status === 404 ? "the recording is not there any more" : `the server said no (HTTP ${r.status})`, { cause: r.status }); return r; };
const bytes = async (r: Response | Blob) => new Uint8Array(await r.arrayBuffer());
/** The log of a match, and what the page has to say of where it came from. */
interface Read { log: string; note?: string }
/** How many lines have something the page shows. What a person looked at is not shown, and goes on being written in a pause. */
const shows = (s: Story) => s.lines.reduce((n, l) => n + (/^(selected|camera|eyes|paused|speed)$/.test(l.e) ? 0 : 1), 0);

/** What the list says while there is nothing in it. */
const READING = "The recordings are being read …", NONE = "No match is recorded yet. Every match you play is kept here.";
/** ms until the list is asked for again: while more of it is being read, and after an error */
const SOON = 300, LATER = 2000;

/** The page of recorded matches: a list of those the server has, and one of them opened. It is part of the game's page, and reads a file without a server. */
export class Matches {
  private view: MatchView | null = null;
  private rows: Rows<Entry>;
  private list: HTMLElement; private one = el("div", { className: "opened", hidden: true });
  private note = el("p", { className: "note" }); private trouble = el("p", { className: "bad", role: "alert" });
  /** why the list cannot be read. It has a line of its own, as it comes and goes while a failed opening stands in the other */
  private unread = el("p", { className: "bad", role: "alert" });
  private memory = button("Open it", () => {});
  private mine = el("p", { className: "mine", hidden: true }, "The match you just played is still in memory. ", this.memory);
  /** what came of a save when that match was not open, by its name. It stands until the next save of that match, or until one opens it or goes to the menu */
  private saves = new Map<string, string>(); private unsaved = el("div", { role: "alert" });
  /** what had the focus when the list was left for a match. It is there that one comes back to */
  private came: HTMLElement | null = null;
  private file = el("input", { type: "file", accept: ".idavoll,.vigrid", hidden: true }) as HTMLInputElement;
  private holder = el("div", { className: "holder" });
  private title = el("h2", { tabIndex: -1 }); private facts = el("p", { className: "facts" }); private warn = el("p", { className: "warn" });
  /** what came of "Read what is new", and of a save. Each has its own line, as the two can be under way at once */
  private said = el("p", { className: "warn", role: "status" }); private saved = el("p", { className: "warn", role: "status" });
  /** the name of the open match, when it is one of the server */
  private name: string | undefined;
  private save = button("Save as a file", () => {}, { title: "All of this recording, to open here or on the public page" }); private again = button("Read what is new", () => {});
  /** counts what was asked for, so that an answer that comes too late is dropped */
  private asked = 0;
  /** the same for the list, which is asked for also while a match is being opened */
  private listing = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** @param last the match that was just played, while it is in memory. menu: goes back to it */
  constructor(private root: HTMLElement, private served: () => boolean, private last: () => Recorder | undefined, private menu: () => void) {
    this.rows = new Rows("Matches", 46, (m) => this.line(m), (m, go) => { if (go) void this.fetch(m); });
    this.rows.box.classList.add("matches");
    this.file.onchange = () => { const [f] = this.file.files ?? []; this.file.value = ""; if (f) void this.open(f.name, async () => { const { log, whole } = await unpack(await bytes(f)); return { log, note: whole ? "" : "This file is not whole: it was cut off or damaged, and at least a part of the drawing is missing." }; }); };
    this.list = el("div", { className: "list" }, el("header", {}, button("Back to the menu", () => this.hide()), el("h1", { textContent: "Recorded matches" }), button("Open a file", () => this.file.click(), { className: "go", title: "A recording you have saved, with the ending .idavoll (or .vigrid, from before the game changed its name)" }), this.file), this.note, this.mine, this.trouble, this.unsaved, this.unread, this.rows.box);
    this.one.append(el("header", {}, button("All matches", () => this.close(), { title: "Back to the list (Esc)" }), this.title, this.again, this.save, this.facts, this.warn, this.said, this.saved), this.holder);
    root.append(this.list, this.one);
    document.addEventListener("keydown", (e) => this.key(e));
  }

  /** Opens the page, at the list. */
  show(): void { this.root.hidden = false; this.came = null; this.close(); }
  private hide(): void { this.asked++; this.rest(); this.root.hidden = true; this.trouble.textContent = ""; this.saves.clear(); this.unsaved.replaceChildren(); this.holder.replaceChildren(); this.view = null; this.menu(); }
  /** Back to the list. */
  private close(): void {
    this.asked++;
    this.view = null; this.name = undefined; this.saved.textContent = ""; this.holder.replaceChildren();
    this.one.hidden = true; this.list.hidden = false; this.unread.textContent = "";
    const rec = this.last();
    this.mine.hidden = !rec;
    if (rec) this.memory.onclick = () => void this.open("this match", async () => ({ log: new TextDecoder().decode(rec.log.from()) }));
    this.rows.box.hidden = !this.served();
    this.note.textContent = this.served() ? "Every match is kept on the machine that runs the server. Choose one to read what each side was told, ordered, built and lost." : "This page keeps no matches. Choose “Save recording” when a match ends, and open the file here.";
    if (this.served()) { this.rows.say(READING); void this.fill(); }
    (usable(this.came) ? this.came! : this.served() ? this.rows.box : this.list.querySelector<HTMLElement>(".go")!).focus();
  }

  private key(e: KeyboardEvent): void {
    if (this.root.hidden || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const on = e.target as HTMLElement, typing = on.closest?.("input, select, textarea");
    if (e.key === "Escape" && !e.repeat) {
      e.preventDefault();
      if (on instanceof HTMLInputElement && on.value) { on.value = ""; on.dispatchEvent(new Event("input")); } // the field is emptied first
      else if (this.view) this.close(); else this.hide();
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && this.view && !typing) { e.preventDefault(); this.view.step(e.key === "ArrowLeft" ? -1 : 1); }
  }

  // ---------------------------------------------------------------------- list

  /** Asks for the list until all of it has been read. */
  private async fill(): Promise<void> {
    this.rest();
    const n = this.listing, again = (ms: number) => { this.timer = setTimeout(() => void this.fill(), ms); };
    try {
      const { matches, left } = (await (await ask("")).json()) as Listed;
      if (n !== this.listing) return;
      this.unread.textContent = "";
      if (this.rows.box.matches(":active")) return again(SOON); // a row that is exchanged while the mouse is down on it gets no click
      this.rows.say(NONE);
      this.rows.renew(matches, (m) => m.name);
      if (left) again(SOON);
    } catch (e) {
      if (n !== this.listing) return;
      const why = `The list cannot be read: ${(e as Error).message}. Trying again …`;
      if (this.unread.textContent !== why) this.unread.textContent = why; // or it is read out each time
      this.rows.say("");
      again(LATER);
    }
  }
  /** Stops asking for the list. */
  private rest(): void { this.listing++; clearTimeout(this.timer); }
  private line({ name, state, glance: g, playing }: Entry): Node[] {
    const cell = (className: string, text: string) => el("span", { className, textContent: text, title: text });
    if (!g) { const [, date, h, min, , seed, size] = /^(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)_map(\d+)(?:-([^_]+))?_/.exec(name) ?? []; return [cell("date", date ? when(`${date}T${h}:${min}`) : ""), cell("map", seed ? upper(mapCalled(Number(seed), size)) : ""), cell("who", name), cell("won quiet", state === "reading" ? "Being read …" : "Nothing in this folder can be read")]; }
    const names = g.players.map(called), who = el("span", { className: "who" }, ...names.flatMap((n, i) => { const e = el("b", { className: g.winner === i ? "won" : "", textContent: n, title: HOUSE[i] }); e.style.setProperty("--c", `var(--${i ? "b" : "a"})`); return i ? [" against ", e] : [e]; }));
    return [cell("date", when(g.started)), cell("map", upper(mapCalled(g.seed, g.size))), who, isSize(g.size ?? USUAL) ? cell(`won ${g.how ? "" : "warn"}`, ending(g, names, playing)) : cell("won warn", `Cannot be opened: ${notOurs(g.size!)}`), cell("long", at(g.length)), cell("cost", g.cost === null ? "" : price(g.cost)), el("span", { className: "link", textContent: "Open" })];
  }

  // ----------------------------------------------------------------- one match

  private fetch(m: Entry): Promise<void> {
    if (m.state === "unreadable") { this.trouble.textContent = `Nothing in ${m.name} can be read.`; return Promise.resolve(); }
    const path = `/${encodeURIComponent(m.name)}`, get = async (part: string) => unzip(await bytes(await ask(`${path}/${part}`))), text = (b: Uint8Array) => new TextDecoder().decode(b), trail = (b?: Uint8Array) => { const t = new Trail(); if (b) t.add(b); return t; };
    return this.open(m.name, async () => ({ log: text((await get("log")).all) }), m, async () => {
      // the log can be read without a drawing, but only when there is none may the file lack it
      const [log, drawing] = await Promise.all([get("log"), get("drawing").catch((e: Error) => { if (e.cause === 404) return null; throw e; })]);
      const a = el("a", { href: URL.createObjectURL(new Blob([await pack({ log: trail(log.all), drawing: trail(drawing?.all) })])), download: `${m.name}.idavoll` }) as HTMLAnchorElement;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      const lacks = [glance(text(log.all))?.how ? "" : "the match has no end in it", !drawing?.all.length ? "the server has no drawing of this match" : drawing.whole ? "" : "a part of the drawing is missing"].filter(Boolean);
      return lacks.length ? `Saved, but ${lacks.join(", and ")}.` : "";
    });
  }
  /** Says what came of a save, where the reader is: on that match when it is open, however often it was opened since, and else in the list. */
  private tellSave(name: string, said: string): void {
    this.saves.delete(name);
    if (this.name === name) this.saved.textContent = said; else if (said) this.saves.set(name, said);
    this.unsaved.replaceChildren(...[...this.saves].map(([n, what]) => el("p", { className: "bad", textContent: `${n}: ${what}` })));
  }
  /**
   * @param from the entry it was opened from. save: hands it over as a file, when that is not where it came from, and tells what the file lacks
   * @param on the match is open already, and is read again: what one sees stays, and what is new is added
   */
  private async open(name: string, read: () => Promise<Read>, from?: Entry, save?: () => Promise<string>, on?: MatchView): Promise<void> {
    const n = ++this.asked;
    this.trouble.textContent = "";
    try {
      const { log, note } = await read();
      if (n !== this.asked) return;
      const s = tell(readLog(log));
      if (on && shows(s) === shows(on.s)) { this.said.textContent = `Nothing new has been written since ${at(on.s.length)}.`; return; }
      if (on) { on.renew(s); from = { ...from!, playing: true }; } // it was only paused
      const view = on ?? new MatchView(s), names = s.sides.map((p) => p.called);
      this.title.replaceChildren(...names.flatMap((p, i) => { const e = el("span", { textContent: `${HOUSE[i]}: ${p}` }); e.style.setProperty("--c", `var(--${i ? "b" : "a"})`); return i ? [" against ", e] : [e]; }));
      const how = ending(s, names, from?.playing), far = s.how ? `${at(s.length)} long` : s.winner === undefined ? `${at(s.length)} so far` : `recorded up to ${at(s.length)}`;
      this.facts.textContent = [how, mapCalled(s.info.seed, s.size.name), ...[outsetCalled(s.info.outset)].filter(Boolean), ...(how.endsWith(far) ? [] : [far]), when(s.info.started), `version ${s.info.version}`, ...bill(s)].join(" · ");
      this.warn.textContent = [note, s.how ? (s.whole ? "" : "What came after the end of the match cannot be read.") : from?.playing ? `This match was still being played when it was read. Here is all of it up to ${at(s.length)}.` : `This recording has no end. Here is all there is of it, up to ${at(s.length)}.`].filter(Boolean).join(" ");
      this.said.textContent = "";
      onward(() => { this.again.hidden = !from || !!s.how; }, () => this.title); this.again.onclick = () => void this.open(name, read, from, save, view);
      this.save.hidden = !save; this.save.onclick = () => { this.tellSave(name, ""); void save?.().catch((e: Error) => `Nothing was saved: ${e.message}. You can try again.`).then((said) => this.tellSave(name, said)); };
      this.rest();
      if (on) return;
      this.view = view; this.name = from?.name;
      if (from) this.tellSave(name, this.saves.get(name) ?? "");
      this.holder.replaceChildren(view.box);
      this.came = document.activeElement as HTMLElement | null;
      this.list.hidden = true; this.one.hidden = false;
      this.title.focus();
    } catch (e) { if (n === this.asked) { if (on) this.said.textContent = `What is new cannot be read: ${(e as Error).message}. You can try again.`; else (this.one.hidden ? this.trouble : this.warn).textContent = `${name} cannot be opened: ${(e as Error).message}`; } }
  }
}
