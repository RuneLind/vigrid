import type { Entry, Listed } from "../../server/library.ts";
import { Trail } from "../record/bytes.ts";
import type { Glance } from "../record/glance.ts";
import { readLog } from "../record/log.ts";
import { pack, ungzip, unpack } from "../record/pack.ts";
import type { Recorder } from "../record/recorder.ts";
import { HOUSE, called, tell } from "../record/story.ts";
import { el } from "./hud.ts";
import { MatchView, at, price } from "./match.ts";
import { Rows } from "./rows.ts";

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const when = (iso?: string) => { const d = new Date(iso ?? NaN); return Number.isNaN(+d) ? "" : DAY.format(d); };
const button = (text: string, onclick: () => void, props: object = {}) => el("button", { type: "button", textContent: text, onclick, ...props }) as HTMLButtonElement;
type Ending = Pick<Glance, "how" | "winner" | "length">;
/** "Haiku 5.5 won", or why nobody did. */
function ending({ how, winner, length }: Ending, names: string[], playing = false): string {
  if (winner !== undefined) return `${(names[0] === names[1] ? HOUSE[winner] : names[winner]) ?? "Nobody"} won`;
  return how === "limit" ? "No winner: the time was up" : how ? "No winner: the match was left" : playing ? "Still being played" : `No end: cut off at ${at(length)}`;
}
/** The header says that this is the game's own page: see `mayRead` in server/library.ts. */
const ask = async (path: string): Promise<Response> => { const r = await fetch(`/api/recordings${path}`, { headers: { "x-vigrid": "1" }, cache: "no-store" }); if (!r.ok) throw new Error(r.status === 404 ? "the recording is not there any more" : `the server said no (HTTP ${r.status})`); return r; };
const bytes = async (r: Response | Blob) => new Uint8Array(await r.arrayBuffer());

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
  private mine = el("p", { className: "mine", hidden: true });
  private file = el("input", { type: "file", accept: ".vigrid", hidden: true }) as HTMLInputElement;
  private holder = el("div", { className: "holder" });
  private title = el("h2", { tabIndex: -1 }); private facts = el("p", { className: "facts" }); private warn = el("p", { className: "warn" });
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
    this.file.onchange = () => { const [f] = this.file.files ?? []; this.file.value = ""; if (f) void this.open(f.name, async () => (await unpack(await bytes(f))).log); };
    this.list = el("div", { className: "list" }, el("header", {}, button("Back to the menu", () => this.hide()), el("h1", { textContent: "Recorded matches" }), button("Open a file", () => this.file.click(), { className: "go", title: "A recording you have saved, with the ending .vigrid" }), this.file), this.note, this.mine, this.trouble, this.unread, this.rows.box);
    this.one.append(el("header", {}, button("All matches", () => this.close(), { title: "Back to the list (Esc)" }), this.title, this.again, this.save, this.facts, this.warn), this.holder);
    root.append(this.list, this.one);
    document.addEventListener("keydown", (e) => this.key(e));
  }

  /** Opens the page, at the list. */
  show(): void { this.root.hidden = false; this.close(); }
  private hide(): void { this.asked++; this.rest(); this.root.hidden = true; this.holder.replaceChildren(); this.view = null; this.menu(); }
  /** Back to the list. */
  private close(): void {
    this.asked++;
    this.view = null; this.holder.replaceChildren();
    this.one.hidden = true; this.list.hidden = false; this.trouble.textContent = this.unread.textContent = "";
    const rec = this.last();
    this.mine.hidden = !rec;
    if (rec) this.mine.replaceChildren("The match you just played is still in memory. ", button("Open it", () => void this.open("this match", async () => new TextDecoder().decode(rec.log.from()))));
    this.rows.box.hidden = !this.served();
    this.note.textContent = this.served() ? "Every match is kept on the machine that runs the server. Choose one to read what each side was told, ordered, built and lost." : "This page keeps no matches. Choose “Save recording” when a match ends, and open the file here.";
    if (this.served()) { this.rows.say(READING); void this.fill(); this.rows.box.focus(); } else this.list.querySelector<HTMLElement>(".go")!.focus();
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
    if (!g) { const [, date, h, min, , seed] = /^(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)_map(\d+)_/.exec(name) ?? []; return [cell("date", date ? when(`${date}T${h}:${min}`) : ""), cell("map", seed ? `Map ${seed}` : ""), cell("who", name), cell("won quiet", state === "reading" ? "Being read …" : "Nothing in this folder can be read")]; }
    const names = g.players.map(called), who = el("span", { className: "who" }, ...names.flatMap((n, i) => { const e = el("b", { className: g.winner === i ? "won" : "", textContent: n, title: HOUSE[i] }); e.style.setProperty("--c", `var(--${i ? "b" : "a"})`); return i ? [" against ", e] : [e]; }));
    return [cell("date", when(g.started)), cell("map", `Map ${g.seed}`), who, cell(`won ${g.how ? "" : "warn"}`, ending(g, names, playing)), cell("long", at(g.length)), cell("cost", g.cost === null ? "" : price(g.cost)), el("span", { className: "link", textContent: "Open" })];
  }

  // ----------------------------------------------------------------- one match

  private fetch(m: Entry): Promise<void> {
    if (m.state === "unreadable") { this.trouble.textContent = `Nothing in ${m.name} can be read.`; return Promise.resolve(); }
    const path = `/${encodeURIComponent(m.name)}`, get = async (part: string) => ungzip(await bytes(await ask(`${path}/${part}`)));
    return this.open(m.name, async () => new TextDecoder().decode(await get("log")), m, async () => {
      const [log, drawing] = await Promise.all(["log", "drawing"].map(async (p) => { const t = new Trail(); try { t.add(await get(p)); } catch (e) { if (p === "log") throw e; } return t; })); // the log can be read without the drawing
      const a = el("a", { href: URL.createObjectURL(new Blob([await pack({ log: log!, drawing: drawing! })])), download: `${m.name}.vigrid` }) as HTMLAnchorElement;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
    });
  }
  /** @param read gives the log. from: the entry it was opened from. save: hands it over as a file, when that is not where it came from */
  private async open(name: string, read: () => Promise<string>, from?: Entry, save?: () => Promise<void>): Promise<void> {
    const n = ++this.asked;
    this.trouble.textContent = "";
    try {
      const text = await read();
      if (n !== this.asked) return;
      const s = tell(readLog(text)), view = new MatchView(s), names = s.sides.map((p) => p.called), costs = s.sides.flatMap((p) => p.cost ?? []);
      this.title.replaceChildren(...names.flatMap((p, i) => { const e = el("span", { textContent: `${HOUSE[i]}: ${p}` }); e.style.setProperty("--c", `var(--${i ? "b" : "a"})`); return i ? [" against ", e] : [e]; }));
      this.facts.textContent = [ending(s, names, from?.playing), `map ${s.info.seed}`, `${at(s.length)} long`, when(s.info.started), `version ${s.info.version}`, ...(costs.length ? [price(costs.reduce((a, b) => a + b, 0))] : [])].join(" · ");
      this.warn.textContent = s.how ? (s.whole ? "" : "What came after the end of the match cannot be read.") : from?.playing ? `This match was still being played when it was opened. Here is all of it up to ${at(s.length)}.` : `This recording has no end. Here is all there is of it, up to ${at(s.length)}.`;
      this.again.hidden = !from?.playing; this.again.onclick = () => void this.open(name, read, from, save);
      this.save.hidden = !save; this.save.onclick = () => void save?.().catch((e) => { this.warn.textContent = `It cannot be saved: ${(e as Error).message}`; });
      this.rest();
      this.view = view;
      this.holder.replaceChildren(view.box);
      this.list.hidden = true; this.one.hidden = false;
      this.title.focus();
    } catch (e) { if (n === this.asked) (this.one.hidden ? this.trouble : this.warn).textContent = `${name} cannot be opened: ${(e as Error).message}`; }
  }
}
