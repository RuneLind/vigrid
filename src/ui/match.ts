import { TEAM } from "../render/scene.ts";
import { GAPS } from "../llm/choices.ts";
import { HOUSE, crowd, filterOrders, filterTurns, kindOf, lastAt, leadsTo, lifeOf, lostTo, marksOf, momentOf, orderKey, orderText, ordersIn, saidIn, sideName, turnKey, typeAt, typeName, unitName, type Asked, type Count, type Filter, type Life, type Mark, type Means, type Moment, type OrderRow, type Side, type Story, type Tab, type Turn, type TurnFilter } from "../record/story.ts";
import type { DefId } from "../sim/defs.ts";
import { sectorOf } from "../llm/places.ts";
import { onward, same } from "./focus.ts";
import { Graphs, type Measure } from "./graphs.ts";
import { el, mmss } from "./hud.ts";
import { Rows } from "./rows.ts";

export const at = (tick: number) => mmss(tick / 10);
export const price = (usd: number | null | undefined) => (typeof usd !== "number" ? "no price" : `$${usd.toFixed(usd < 0.0995 ? 4 : 2)}`);
/** What a model has cost in the whole match, as far as that is known. */
export const spent = (p: Side) => (p.cost === null ? (p.unpriced ? "price not known" : "no answers") : `${p.unpriced ? "at least " : ""}${price(p.cost)}`);
const whole = (n: number) => Math.round(n).toLocaleString("en");
const GOT: Record<Asked["got"], string> = { taken: "Taken", part: "Taken in part", refused: "Refused", "too many": "One too many", unreadable: "Could not be read" };
const many = (n: number, one: string, more = `${one}s`) => `${whole(n)} ${n === 1 ? one : more}`;
const span = (className: string, text: string) => el("span", { className, textContent: text, title: text });
const house = (side: number) => span("house", HOUSE[side] ?? "");
const button = (text: string, onclick: () => void, props: object = {}) => el("button", { type: "button", textContent: text, onclick, ...props }) as HTMLButtonElement;
const teamed = <E extends HTMLElement>(e: E, side: number) => { e.style.setProperty("--c", TEAM[side] ?? "var(--line2)"); return e; };
function select<V extends string>(label: string, options: [V, string][], set: (v: V) => void): HTMLSelectElement {
  const s = el("select", { ariaLabel: label }, ...options.map(([value, textContent]) => el("option", { value, textContent }))) as HTMLSelectElement;
  s.onchange = () => set(s.value as V);
  return s;
}

interface View { box: HTMLElement; /** goes to what was then */ go(tick: number): void; /** it is in sight again */ shown(): void; /** the same match, with more of it. Filters, what is chosen and the places stay */ renew(s: Story): void; /** where the keys go on when one comes from elsewhere: what was opened, or the list */ home(): HTMLElement }
/** Draws again what is in there, and leaves each text at the place it was read to. */
function inPlace(box: HTMLElement, draw: () => void): void {
  const texts = () => [...box.querySelectorAll<HTMLElement>("pre, .answer, ol")], was = texts().map((e) => e.scrollTop), at = box.scrollTop;
  draw();
  texts().forEach((e, i) => { e.scrollTop = was[i] ?? 0; });
  box.scrollTop = at;
}

/** One recorded match: its graphs, a line of time, and four ways to read it. */
export class MatchView {
  readonly box: HTMLElement;
  private tab: Tab;
  private tabs = {} as Record<Tab, HTMLButtonElement>;
  private views: Record<Tab, View>;
  private turns: TurnsView; private orders: OrdersView; private units: UnitsView; private economy: EconomyView;
  private graphs: Graphs;
  private time: TimeLine;

  constructor(public s: Story) {
    this.time = new TimeLine(s, (tick, mark) => (mark ? this.open(mark) : this.go(tick)));
    const go = (tick: number) => this.go(tick), seen = (tick: number) => this.time.mark(tick), plots = el("section", { className: "graphs", ariaLabel: "How each side did" });
    this.turns = new TurnsView(s, seen, (f) => this.over("Orders", () => this.orders.only(f)));
    this.orders = new OrdersView(s, seen, (t, place) => this.over("Turns", () => this.turns.open(t, place)), (id) => this.unit(id));
    this.units = new UnitsView(s, seen, (r) => (r.turn ? this.over("Turns", () => this.turns.open(r.turn!, r.place)) : this.over("Orders", () => this.orders.open(r))));
    this.economy = new EconomyView(s, () => this.time.now, go);
    this.views = { Turns: this.turns, Orders: this.orders, Units: this.units, Economy: this.economy };
    this.graphs = new Graphs(s.graphs, s.sides.map((p, i) => `${HOUSE[i]}: ${p.called}`), plots, (sec) => go(Math.round(sec * 10)));
    const tabs = el("div", { className: "tabs", role: "tablist" }, ...(Object.keys(this.views) as Tab[]).map((t) => (this.tabs[t] = button(t, () => this.show(t), { role: "tab" }))));
    this.box = el("div", { className: "match" }, plots, this.time.box, tabs, ...Object.values(this.views).map((v) => v.box));
    this.tab = s.turns.length ? "Turns" : "Units";
    new ResizeObserver(() => this.draw()).observe(this.box);
    this.show(this.tab);
  }
  /** The match was read again, and there is more of it. All one sees stays where it was. */
  renew(s: Story): void {
    const { now } = this.time;
    this.s = s;
    // each is shown meanwhile, as the place in a hidden text can be neither read nor set. Nothing of it is painted
    onward(() => { for (const v of Object.values(this.views)) { const { hidden } = v.box; v.box.hidden = false; v.renew(s); v.box.hidden = hidden; } }, () => this.tabs[this.tab]);
    this.graphs.renew(s.graphs);
    this.time.renew(s); this.time.mark(now); // the views have told it theirs
  }
  private show(tab: Tab): void {
    this.tab = tab;
    for (const [t, v] of Object.entries(this.views) as [Tab, View][]) { v.box.hidden = t !== tab; this.tabs[t].setAttribute("aria-selected", String(t === tab)); }
    this.views[tab].shown();
  }
  /** From one view to a thing in another. */
  private over(tab: Tab, open: () => void): void { onward(() => { this.show(tab); open(); }, () => this.views[tab].home()); }
  private unit(id: number): void { this.over("Units", () => this.units.open(id)); }
  private go(tick: number): void { this.views[this.tab].go(tick); this.time.mark(tick); }
  /** The very thing that a mark names. A filter that hides it is taken off. */
  private open(m: Mark): void {
    const to = leadsTo(m, this.tab);
    this.show(to);
    if (m.loss) this.units.losses(m.loss); else if (to === "Turns") this.turns.open(m.order.turn!, m.order.place); else this.orders.open(m.order);
    this.time.mark(m.tick);
  }
  private draw(): void { this.graphs.draw(); this.economy.draw(); this.time.draw(); }
  /** An arrow key: to the next turn or the one before, or five seconds on or back. */
  step(by: number): void { if (this.tab === "Turns") this.turns.step(by); else if (this.tab === "Economy") this.go(Math.min(this.s.length, Math.max(0, this.time.now + by * 50))); }
}

// ---------------------------------------------------------------- line of time

const LANE = 13, LABEL = 128;
/** All of the match in one line, with a mark for each loss and each refused order. Click on a mark to open what it is about, and elsewhere, or with the arrow keys, to go to a moment. */
class TimeLine {
  readonly box: HTMLElement;
  private cv = el("canvas", {}) as HTMLCanvasElement;
  private tip = el("p", { className: "tip" });
  now = 0;
  private marks: Mark[] = [];
  /** What the pointer is at, for as long as the text says so. A click opens that: its own place is in whole pixels, and many marks can share one. */
  private aim: { tick: number; mark?: Mark } | undefined;
  /** What the last click opened. Of the marks under the next one it comes first, if the pointer has not moved */
  private last: Mark | undefined;

  constructor(private s: Story, private pick: (tick: number, mark?: Mark) => void) {
    this.box = el("div", { className: "timeline", tabIndex: 0, role: "slider", ariaLabel: "Moment of the match", ariaValueMin: "0" }, this.cv, this.tip);
    this.renew(s);
    const from = (e: MouseEvent) => { const r = this.cv.getBoundingClientRect(); return Math.round(Math.min(1, Math.max(0, (e.clientX - r.left - LABEL) / (r.width - LABEL - 8))) * this.s.length); };
    const near = (e: MouseEvent) => { const r = this.cv.getBoundingClientRect(), t = from(e), lane = Math.floor((e.clientY - r.top) / LANE), within = (this.s.length / Math.max(1, r.width - LABEL)) * 4; return this.marks.filter((m) => m.lane === lane && Math.abs(m.tick - t) <= within).sort((a, b) => Math.abs(a.tick - t) - Math.abs(b.tick - t)); };
    this.cv.onpointermove = (e) => { const [m, ...more] = near(e); this.say(m ? `${at(m.tick)} · ${m.text}${more.length ? `, and ${more.length} more here` : ""}` : at(from(e)), { tick: m?.tick ?? from(e), mark: m }); };
    this.cv.onpointerleave = () => this.say();
    this.cv.onclick = (e) => { const all = near(e), mark = all.find((m) => m === this.last) ?? all[0], { aim = { tick: mark?.tick ?? from(e), mark } } = this; pick(aim.tick, aim.mark); this.last = aim.mark; };
    this.box.onkeydown = (e) => {
      const to = ({ ArrowLeft: this.now - 50, ArrowDown: this.now - 50, ArrowRight: this.now + 50, ArrowUp: this.now + 50, PageDown: this.now - 600, PageUp: this.now + 600, Home: 0, End: this.s.length } as Record<string, number>)[e.key];
      if (to === undefined || e.ctrlKey || e.metaKey || e.altKey) return;
      e.preventDefault(); e.stopPropagation(); // the same keys step through the turns
      pick(Math.min(this.s.length, Math.max(0, to)));
    };
    this.mark(0);
  }
  renew(s: Story): void { this.s = s; this.marks = marksOf(s); this.box.setAttribute("aria-valuemax", String(Math.round(s.length / 10))); }
  private say(text = `At ${at(this.now)}. Point at a mark to read it, and click to open it`, aim?: typeof this.aim): void { this.tip.textContent = text; this.aim = aim; this.last = undefined; }
  mark(tick: number): void { this.now = tick; this.box.setAttribute("aria-valuenow", String(Math.round(tick / 10))); this.box.setAttribute("aria-valuetext", at(tick)); this.say(); this.draw(); }

  draw(): void {
    const { cv, s } = this, lanes = s.sides.length * 2, wide = cv.clientWidth, high = lanes * LANE, dpr = Math.min(devicePixelRatio || 1, 2);
    if (!wide) return;
    cv.style.height = `${high}px`; cv.width = wide * dpr; cv.height = high * dpr;
    const c = cv.getContext("2d")!, x = (tick: number) => LABEL + (tick / Math.max(1, s.length)) * (wide - LABEL - 8);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.font = '500 13px "Barlow Condensed", sans-serif'; c.textBaseline = "middle";
    for (let i = 0; i < lanes; i++) {
      c.fillStyle = "#1a2329"; c.fillRect(LABEL, i * LANE + 1, wide - LABEL - 8, LANE - 2);
      c.fillStyle = "#93a0a7"; c.fillText(`${HOUSE[i >> 1]}: ${i % 2 ? "refused orders" : "losses"}`, 0, i * LANE + LANE / 2 + 1);
    }
    for (const m of this.marks) { c.fillStyle = m.lane % 2 ? "#ecc658" : TEAM[m.lane >> 1]!; c.fillRect(x(m.tick) - 1, m.lane * LANE + 1, 2, LANE - 2); }
    c.fillStyle = "#dbe2e5"; c.fillRect(Math.round(x(this.now)), 0, 1, high);
  }
}

// ---------------------------------------------------------------------- turns

/** What a model starts with, before its first turn. */
interface Start { side: number; start: true; tick: number }
class TurnsView implements View {
  readonly box: HTMLElement;
  private rows: Rows<Turn | Start>;
  private page = el("div", { className: "turn" });
  private items: (Turn | Start)[] = [];
  private on: Turn | Start | undefined; private place: number | undefined;
  private filter: TurnFilter = {};
  /** the whole answer is unfolded, and stays so from turn to turn */
  private unfolded = false;
  private count = el("span", { className: "count" });
  private sidePick: HTMLSelectElement; private statePick: HTMLSelectElement;

  constructor(private s: Story, private seen: (tick: number) => void, private toOrders: (f: Filter) => void) {
    const models = s.sides.flatMap((p, i) => (p.who === "model" ? [i] : []));
    this.rows = new Rows("Turns", 30, (t) => this.line(t), (t) => this.draw(t), "No such turns");
    this.sidePick = select("Side", [["", "Both sides"], ...models.map((i): [string, string] => [String(i), `${HOUSE[i]}: ${s.sides[i]!.called}`])], (v) => { this.filter.side = v ? Number(v) : undefined; this.narrow(); });
    this.sidePick.hidden = models.length < 2;
    this.statePick = select("Which turns", [["", "All turns"], ["answered", "Answered"], ["failed", "Failed"], ["refused", "With refused orders"]], (v) => { this.filter.state = (v || undefined) as TurnFilter["state"]; this.narrow(); });
    this.box = el("section", { className: "view turns", ariaLabel: "Turns" }, ...(models.length ? [el("div", { className: "side-list" }, el("div", { className: "filters" }, this.sidePick, this.statePick, this.count), this.rows.box), this.page] : [el("p", { className: "none", textContent: "No model played in this match, so there are no reports and answers. What the sides ordered is under Orders." })]));
    this.list();
    this.draw(this.items.find((t) => !("start" in t)) ?? this.items[0]);
  }
  shown(): void { this.rows.show(this.on ? this.items.indexOf(this.on) : -1); }
  home(): HTMLElement { return (this.place === undefined ? undefined : this.page.querySelectorAll<HTMLElement>("ol")[0]) ?? this.rows.box; }
  renew(s: Story): void {
    const key = (t: Turn | Start) => ("start" in t ? `${t.side}` : turnKey(t)), { on } = this;
    this.s = s;
    this.list((items) => this.rows.renew(items, key));
    inPlace(this.page, () => this.draw(on && ("start" in on ? this.items.find((t) => key(t) === key(on)) ?? on : s.turns.find((t) => key(t) === key(on))), this.place));
  }
  private list(put = (items: (Turn | Start)[]) => this.rows.set(items, this.on)): void {
    const { side, state } = this.filter, turns = filterTurns(this.s, this.filter);
    this.items = [...(state ? [] : this.s.sides.flatMap((p, i) => (p.who === "model" && (side === undefined || side === i) ? [{ side: i, start: true as const, tick: 0 }] : []))), ...turns];
    this.count.textContent = many(turns.length, "turn");
    put(this.items);
  }
  /** After another choice of what to list: the first of them, when the open one is not among them. */
  private narrow(): void { this.list(); const [first] = this.items; if (first && !this.items.includes(this.on!)) { this.rows.show(0); this.draw(first); } else this.draw(this.on); }
  open(t: Turn, place?: number): void {
    if (!this.items.includes(t)) {
      const { side, state } = this.filter, f: TurnFilter = this.filter = Object.assign({}, ...[{ side }, { state }].filter((one) => filterTurns(this.s, one).includes(t)));
      this.sidePick.value = `${f.side ?? ""}`; this.statePick.value = f.state ?? ""; this.list();
    }
    this.rows.show(this.items.indexOf(t));
    this.draw(t, place);
    this.page.querySelector(".asked .on")?.scrollIntoView({ block: "nearest" });
  }
  go(tick: number): void { const t = this.items[lastAt(this.items, tick)]; if (t) { this.rows.show(this.items.indexOf(t)); this.draw(t); } }
  step(by: number): void { const t = this.items[(this.on ? this.items.indexOf(this.on) : -1) + by]; if (t) { this.rows.show(this.items.indexOf(t), true); this.draw(t); } }

  private line(t: Turn | Start): Node[] {
    if ("start" in t) return [teamed(span("time", "Start"), t.side), house(t.side), span("what", "What it was told")];
    const bad = t.asked.filter((a) => kindOf(a) === "refused").length, part = t.asked.filter((a) => a.got === "part").length;
    const [cls, text] = t.state === "failed" ? ["bad", "failed"] : t.state === "none" ? ["quiet", "no answer"] : t.unused ? ["quiet", "not used"] : bad ? ["bad", `${bad} refused`] : part ? ["warn", `${part} in part`] : t.done === undefined ? ["quiet", "not carried out"] : t.asked.length ? ["", many(t.asked.length, "order")] : ["quiet", "no orders"];
    return [teamed(span("time", at(t.tick)), t.side), house(t.side), span("nr", t.turn === undefined ? "–" : String(t.turn)), span(`what ${cls}`, text), ...(t.fresh ? [el("span", { className: "tag", textContent: "new", title: `A new conversation: ${t.fresh}` })] : [])];
  }

  private draw(t: Turn | Start | undefined, place?: number): void { const here = this.page.contains(document.activeElement); onward(() => this.fill(t, place), (was) => (here ? same(this.page, was) ?? this.rows.box : null)); }
  private fill(t: Turn | Start | undefined, place?: number): void {
    this.on = t; this.place = place;
    this.unfolded = this.page.querySelector("details")?.open ?? this.unfolded;
    if (!t) { this.page.replaceChildren(); return; }
    this.seen(t.tick);
    const p = this.s.sides[t.side]!, i = this.items.indexOf(t), steps = el("span", { className: "steps" }, button("Previous turn", () => this.step(-1), { title: "Previous turn (left arrow)", disabled: i <= 0 }), button("Next turn", () => this.step(1), { title: "Next turn (right arrow)", disabled: i < 0 || i >= this.items.length - 1 }));
    const said = (h: Turn["heard"], but = "") => h.map((m) => el("p", { className: "said", textContent: `Said to it at ${at(m.tick)}${but}: “${m.text}”` })), text = (cls: string, v: string) => el("pre", { className: cls, textContent: v, tabIndex: 0 });
    // what came after its last report stands with that one, or at the start when it had none
    const last = this.s.turns.findLast((u) => u.side === t.side && u.report !== undefined), unheard = last !== ("start" in t ? undefined : t) ? [] : said(p.unheard, !this.s.how ? ". It had not got it yet, as far as the recording goes" : last ? ", after its last report, so it never got it" : ", but it never got a report, so it never got it");
    if ("start" in t) {
      const n = p.tokens, least = n?.more ? "at least " : "", tokens = !n ? "no answers" : [n.in || n.out ? `${least}${whole(n.in)} tokens in, ${whole(n.out)} out` : "tokens not known", spent(p)].join(", ");
      const gap = GAPS.find(([k]) => k === String(p.gap))?.[1] ?? (p.gap == null ? "" : `every ${p.gap} seconds`);
      this.page.replaceChildren(teamed(el("header", {}, el("h3", { textContent: `What ${sideName(this.s, t.side)} was told at the start` }), steps, el("p", { className: "facts", textContent: [p.effort && `Effort: ${p.effort}`, gap && `reports ${gap}`, this.s.info.wait ? "the match stood still while it was thinking" : "", p.style ? `told to play like this: “${p.style}”` : "with no orders about how to play"].filter(Boolean).join(", ") }), el("p", { className: "facts", textContent: `${this.s.how ? "In the whole match" : `Up to ${at(this.s.length)}`}: ${tokens}` }), ...unheard), t.side), text("report whole", p.brief ?? "The recording does not have it."));
      return;
    }
    const name = t.turn === undefined ? "No report" : `Turn ${t.turn}`, tokens = t.inTokens === undefined && t.outTokens === undefined ? [] : [`${whole(t.inTokens ?? 0)} tokens in, ${whole(t.outTokens ?? 0)} out`, price(t.costUsd)];
    const facts = [t.report === undefined ? `At ${at(t.tick)}` : `Report at ${at(t.tick)}`, t.back === undefined ? "no answer in the recording" : t.state === "failed" ? `failed at ${at(t.back)}` : `answered at ${at(t.back)}`, ...(t.ms === undefined ? [] : [`thought for ${(t.ms / 1000).toFixed(1)} s`]), ...tokens];
    const { plan, notes, say } = saidIn(t.text), part = (h: string, v?: string) => (v ? [el("h5", { textContent: h }), el("p", { textContent: v })] : []), told = [...part("Plan", plan), ...part("Notes to itself", notes), ...part("Says to the opponent", say)];
    const raw = t.text === undefined ? [] : told.length ? [el("details", { open: this.unfolded }, el("summary", { textContent: "The whole answer, word for word" }), text("raw", t.text))] : [text("raw", t.text)];
    const never = t.unused === undefined ? undefined : ordersIn(t.text), head = never?.length ? `Its orders were never given: ${t.unused}` : `What became of its orders${t.done === undefined ? "" : `, at ${at(t.done)}`}`;
    const orders = never?.map((text, n) => el("li", {}, el("span", { className: "nr", textContent: String(n + 1) }), el("span", { className: "text", textContent: text }), el("b", { className: "quiet", textContent: "Not given" }))) ?? t.asked.map((a, n) => this.order(t, a, n, n === place));
    const none = t.state !== "answered" ? "Nothing was ordered." : t.unused !== undefined && !never ? `If there were orders in it, they were never given: ${t.unused}.` : t.unused === undefined && t.done === undefined ? "They had not been carried out yet, as far as the recording goes." : "It gave no orders.";
    this.page.replaceChildren(
      teamed(el("header", {}, el("h3", { textContent: `${name} of ${sideName(this.s, t.side)}` }), steps, el("p", { className: "facts", textContent: facts.join(" · ") }),
        ...(t.fresh ? [el("p", { className: "fresh", textContent: `A new conversation began here: ${t.fresh}. It remembers only what is in the report.` })] : []), ...said(t.heard), ...unheard,
        ...(t.state === "failed" ? [el("p", { className: "bad", textContent: `This turn failed: ${t.why}` })] : []), ...(t.unused ? [el("p", { className: "warn", textContent: `The answer was not used: ${t.unused}` })] : [])), t.side),
      el("div", { className: "pair" },
        el("section", { ariaLabel: "Report" }, el("h4", { textContent: "The report it got" }), text("report", t.report ?? "It got no report in this turn.")),
        el("section", { ariaLabel: "Answer" }, el("h4", { textContent: "What it answered" }), el("div", { className: "answer", tabIndex: 0 }, ...told, ...raw, ...(t.text === undefined ? [el("p", { className: "quiet", textContent: "There is no answer." })] : [])))),
      el("section", { className: "asked", ariaLabel: "Orders" }, el("h4", { textContent: head }), orders.length ? el("ol", { tabIndex: 0 }, ...orders) : el("p", { className: "quiet", textContent: none })),
    );
  }
  private order(turn: Turn, a: Asked, place: number, on: boolean): HTMLElement {
    const n = a.rows.length, got = kindOf(a);
    return el("li", { className: `${got}${on ? " on" : ""}` }, el("span", { className: "nr", textContent: String(place + 1) }), el("span", { className: "text", textContent: a.text }), el("b", { textContent: GOT[a.got] }), el("span", { className: "why", textContent: a.why ?? "" }),
      ...(n ? [button(many(n, "command"), () => this.toOrders({ turn, place }), { title: "What the game made of this order" })] : [el("span")]));
  }
}

// --------------------------------------------------------------------- orders

class OrdersView implements View {
  readonly box: HTMLElement;
  private rows: Rows<OrderRow>;
  private list: OrderRow[] = [];
  private filter: Filter = {};
  private on: OrderRow | undefined;
  private count = el("span", { className: "count" });
  private more = el("div", { className: "more" });
  private chip = button("", () => onward(() => { this.filter.turn = this.filter.place = undefined; this.update(); }, () => this.home()));
  private sidePick: HTMLSelectElement; private kindPick: HTMLSelectElement; private unitPick: HTMLInputElement;

  constructor(private s: Story, private seen: (tick: number) => void, private toTurn: (t: Turn, place?: number) => void, private toUnit: (id: number) => void) {
    this.rows = new Rows("Orders", 28, (r) => this.line(r), (r, go) => (go && r.turn ? toTurn(r.turn, r.place) : this.detail(r)), "No such orders");
    this.sidePick = select("Side", [["", "Both sides"], ...s.sides.map((p, i): [string, string] => [String(i), `${HOUSE[i]}: ${p.called}`])], (v) => { this.filter.side = v ? Number(v) : undefined; this.update(); });
    this.kindPick = select("Taken or refused", [["", "Taken or not"], ["taken", "Taken"], ["refused", "Refused, in full or in part"]], (v) => { this.filter.kind = (v || undefined) as Filter["kind"]; this.update(); });
    this.unitPick = el("input", { type: "search", placeholder: "Unit: #12 or Huskarl", ariaLabel: "Unit, by number or type" }) as HTMLInputElement;
    this.unitPick.oninput = () => { this.filter.unit = this.unitPick.value; this.update(); };
    this.box = el("section", { className: "view orders", ariaLabel: "Orders" }, el("div", { className: "filters" }, this.sidePick, this.unitPick, this.kindPick, this.chip, this.count), this.rows.box, this.more);
    this.update();
  }
  shown(): void { this.rows.paint(); }
  home(): HTMLElement { return this.rows.box; }
  renew(s: Story): void {
    const { on, filter: { turn } } = this;
    this.s = s;
    if (turn) this.filter.turn = s.turns.find((t) => turnKey(t) === turnKey(turn));
    this.update(on && s.orders.find((r) => orderKey(r) === orderKey(on)), (list) => this.rows.renew(list, orderKey));
  }
  private update(chosen?: OrderRow, put = (list: OrderRow[]) => this.rows.set(list, chosen)): void {
    const { filter } = this;
    this.list = filterOrders(this.s, filter);
    this.chip.hidden = !filter.turn;
    if (filter.turn) this.chip.textContent = `Turn ${filter.turn.turn} of ${sideName(this.s, filter.turn.side)}${filter.place === undefined ? "" : `, order ${filter.place + 1}`} ✕`;
    this.chip.title = "Show the other orders too";
    this.count.textContent = many(this.list.length, "order");
    put(this.list);
    this.detail(chosen);
  }
  /** Shows only the orders that fit. */
  only(f: Filter, chosen?: OrderRow): void { this.filter = { ...f }; this.sidePick.value = `${f.side ?? ""}`; this.kindPick.value = f.kind ?? ""; this.unitPick.value = f.unit ?? ""; this.update(chosen); }
  open(r: OrderRow): void {
    if (this.list.includes(r)) { this.rows.show(this.list.indexOf(r)); this.detail(r); return; }
    const { side, kind, unit, turn, place } = this.filter;
    this.only(Object.assign({}, ...[{ side }, { kind }, { unit }, { turn, place }].filter((one) => filterOrders(this.s, one).includes(r))), r);
  }
  go(tick: number): void { const i = lastAt(this.list, tick), n = this.list[i] && this.list[i].tick < tick && this.list[i + 1] ? i + 1 : i; if (this.list[n]) { this.rows.show(n); this.detail(this.list[n]); } }

  private line(r: OrderRow): Node[] {
    const { s } = this;
    return [teamed(span("time", at(r.tick)), r.side), span("by", `${HOUSE[r.side]}: ${s.sides[r.side]?.called}`), span("whom", crowd(s, r.units, r.tick) || "–"), span("what", orderText(s, r)), span(`got ${kindOf(r)}`, `${GOT[r.got]}${r.why ? `: ${r.why}` : r.took ? ` by ${r.took.length} of ${r.units.length}` : ""}`), ...(r.turn ? [el("span", { className: "link", textContent: `turn ${r.turn.turn}`, title: "Go to the turn" })] : [])];
  }
  private detail(r?: OrderRow): void {
    this.on = r;
    if (!r) { this.more.replaceChildren(el("p", { className: "quiet", textContent: "Choose an order to read all of it." })); return; }
    this.seen(r.tick);
    const { s } = this, asked = r.turn && r.place !== undefined ? r.turn.asked[r.place] : undefined, some = r.units.slice(0, 40);
    this.more.replaceChildren(
      el("p", {}, el("b", { textContent: `${at(r.tick)} · ${orderText(s, r)}` }), `, from ${HOUSE[r.side]}. `, el("b", { className: kindOf(r), textContent: GOT[r.got] }), r.why ? `: ${r.why}` : r.took ? `: only ${crowd(s, r.took, r.tick)} took it` : ""),
      ...(asked && r.cmd ? [el("p", { className: "quiet", textContent: `The model wrote: ${asked.text}` })] : []),
      el("p", { className: "chips" }, ...(r.turn ? [button(`Go to turn ${r.turn.turn}${r.place === undefined ? "" : `, order ${r.place + 1}`}`, () => this.toTurn(r.turn!, r.place), { className: "go" })] : []), ...some.map((id) => button(`${unitName(s, id, r.tick)}${r.took && !r.took.includes(id) ? " (not taken)" : ""}`, () => this.toUnit(id), { disabled: !s.units.has(id) })), ...(r.units.length > some.length ? [`and ${r.units.length - some.length} more`] : [])),
    );
  }
}

// ---------------------------------------------------------------------- units

/** Events of a unit shown at first. A factory can have many hundreds. */
const FIRST = 150;
class UnitsView implements View {
  readonly box: HTMLElement;
  private rows: Rows<Life>;
  private list: Life[] = [];
  private title = el("h4");
  private all = button("All losses", () => onward(() => this.losses(), () => this.home()));
  private story = el("div", { className: "story", tabIndex: 0 });
  private marked: HTMLElement | undefined;
  private tables = el("div", { className: "tables", tabIndex: 0 });
  private on: Life | undefined;
  /** the type that is listed. None: all losses */
  private type: { side: number; type: DefId } | undefined;
  /** all events of the unit are shown */
  private long = false;

  constructor(private s: Story, private seen: (tick: number) => void, private toOrder: (r: OrderRow) => void) {
    this.rows = new Rows("Units", 28, (u) => this.line(u), (u) => this.tell(u), "None");
    this.box = el("section", { className: "view units", ariaLabel: "Units" }, this.tables, el("div", { className: "one" }, el("div", { className: "filters" }, this.title, this.all), this.rows.box, this.story));
    this.tabulate();
    this.losses();
  }
  private tabulate(): void { this.tables.replaceChildren(...this.s.sides.map((_, i) => this.table(i))); }
  renew(s: Story): void {
    const { on, type } = this;
    this.s = s;
    this.tabulate();
    this.mark(type && this.rowOf(type.side, type.type));
    this.list = type ? this.were(type.side, type.type) : s.losses;
    this.rows.renew(this.list, (u) => u.id);
    const { scrollTop } = this.story;
    this.tell(on && s.units.get(on.id), this.long);
    this.story.scrollTop = scrollTop;
  }
  shown(): void { this.rows.paint(); }
  home(): HTMLElement { return this.on ? this.story : this.rows.box; }
  losses(chosen?: Life): void { this.type = undefined; this.mark(); this.set("Lost, in the order it happened", this.s.losses, chosen); }
  private set(title: string, list: Life[], chosen?: Life): void { this.title.textContent = title; this.all.hidden = !this.type; this.list = list; this.rows.set(list, chosen); this.tell(chosen); }
  private mark(row?: HTMLElement): void { this.marked?.classList.remove("on"); this.marked = row; row?.classList.add("on"); }
  go(tick: number): void { const { losses } = this.s; if (losses.length) this.losses(losses[lastAt(losses.map((l) => l.gone!), tick)]); }
  open(id: number): void { const u = this.s.units.get(id); if (u) this.ofType(u.side, typeAt(u), u); }
  private rowOf(side: number, type: DefId): HTMLElement | undefined { return this.box.querySelector<HTMLElement>(`[data-type="${side} ${CSS.escape(type)}"]`) ?? undefined; }
  /** All that were of a type for a time: an extractor is one also after it was upgraded. */
  private were(side: number, type: DefId): Life[] { return [...this.s.units.values()].filter((u) => u.side === side && u.types.some((t) => t.type === type)); }
  private ofType(side: number, type: DefId, chosen?: Life): void {
    this.type = { side, type };
    this.mark(this.rowOf(side, type));
    this.set(`${typeName(this.s, type)} of ${HOUSE[side]}`, this.were(side, type), chosen);
  }

  /** Of one that is not gone: how it was at the end, or as far as the recording goes: the match may go on. */
  private stood({ finished, started, types }: Life): string {
    const { s } = this, site = finished === undefined && started !== undefined && types[0]!.type !== "commander";
    return s.how ? (site ? "never finished" : "stood to the end") : `${site ? "not finished" : "still standing"} at ${at(s.length)}`;
  }
  private line(u: Life): Node[] {
    const { s } = this, { id, side, gone, finished, started } = u;
    return [teamed(span("time", at(gone?.tick ?? finished ?? started ?? 0)), side), house(side), span("name", unitName(s, id, gone?.tick)), span(`what ${gone ? "" : "quiet"}`, !gone ? this.stood(u) : gone.how === "fell" ? "fell with its commander" : `lost to ${lostTo(s, gone, side)}${gone.built < 1 ? ", not finished" : ""}`)];
  }
  private tell(u?: Life, long = false): void {
    const { s } = this;
    this.on = u; this.long = long;
    if (!u) { this.story.replaceChildren(el("p", { className: "quiet", textContent: "Choose a unit to read its story, or a type in the tables." })); return; }
    if (u.gone) this.seen(u.gone.tick);
    const events = lifeOf(s, u.id), item = (e: (typeof events)[number]) => el("li", { className: e.bad ? "bad" : "" }, el("span", { className: "time", textContent: at(e.tick) }), el("span", { textContent: e.text }),
      ...(e.row ? [el("i", { className: kindOf(e.row), textContent: e.row.got === "taken" && !e.row.why ? "" : `${GOT[e.row.got]}${e.row.why ? `: ${e.row.why}` : e.row.took ? (e.row.took.includes(u.id) ? ", also by this one" : ", not by this one") : ""}` }), button(e.row.turn ? `Turn ${e.row.turn.turn}` : "Order", () => this.toOrder(e.row!))] : e.unit !== undefined && s.units.has(e.unit) ? [el("i"), button(`#${e.unit}`, () => onward(() => this.open(e.unit!), () => this.home()))] : []));
    const ol = el("ol", {}, ...events.slice(0, long ? Infinity : FIRST).map(item)), left = long ? [] : events.slice(FIRST), { gone } = u, stood = gone || s.how ? "" : this.stood(u);
    const more = button(`Show ${left.length} more`, () => onward(() => { more.remove(); this.long = true; ol.append(...left.map(item)); }, () => this.story));
    this.story.replaceChildren(teamed(el("h5", { textContent: `${unitName(s, u.id)} of ${HOUSE[u.side]}` }), u.side), ...(gone ? [el("p", { className: "bad", textContent: `${gone.how === "fell" ? "Fell with its commander" : `Lost to ${lostTo(s, gone, u.side)}`} at ${at(gone.tick)} in ${sectorOf(gone.x, gone.z, s.size)}` })] : []), ...(stood ? [el("p", { className: "quiet", textContent: `${stood[0]!.toUpperCase()}${stood.slice(1)}, as far as the recording goes.` })] : []), ol, ...(left.length ? [more] : []));
    this.story.scrollTop = 0;
  }

  private table(side: number): HTMLElement {
    const { s } = this, { types, sum, stats } = s.tallies[side]!, p = s.sides[side]!, order = Object.keys(s.info.types), list = [...types].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
    const cell = (n: number, metal: number, more = "") => el("td", {}, n ? el("b", { textContent: whole(n) }) : "", n && metal ? el("small", { textContent: ` ${whole(metal)}` }) : "", more ? el("small", { className: "quiet", textContent: ` ${more}` }) : "");
    const cells = (c: Count) => [cell(c.finished, c.metal.finished), cell(c.upgraded, c.metal.upgraded), cell(c.lost, c.metal.lost, c.sites ? `(${c.sites} not finished)` : ""), cell(c.fell, c.metal.fell), cell(c.destroyed, c.metal.destroyed)];
    const to = ({ inFactory: made, upgrading: up, ...c }: Count, half = made.lost || made.fell) => [[...c.to.values()].sort((a, b) => b.n - a.n).map((t) => `${t.type ? (t.blast ? "blast of " : "") + typeName(s, t.type) : "unknown"} ${t.n}`).join(", "), half && `${half} half made in a factory that ${made.lost ? "was destroyed" : "fell"}${made.lost && made.fell ? `, ${made.fell} in one that fell` : ""}`, (up.lost || up.fell) && `${[up.lost && `${up.lost} destroyed`, up.fell && `${up.fell} fell`].filter(Boolean).join(" and ")} during the upgrade to this`, c.calledOff && `${c.calledOff} called off`].filter(Boolean).join("; ");
    const head = [["Type", ""], ["Built", "Finished buildings, and units that left a factory"], ["Upgraded", "Buildings that became this"], ["Lost", "Destroyed, also before it was finished"], ["Fell", "Went down with the commander. The end screen does not count these as lost"], ["Destroyed", "What these have destroyed of the enemy"], ["Lost to", ""]] as const;
    const built = sum.finished + sum.upgraded, off = stats && s.how && (stats.built !== built || stats.lost !== sum.lost || stats.killed !== sum.destroyed);
    return teamed(el("section", {}, el("h4", { textContent: `${HOUSE[side]}: ${p.called}` }), el("table", {},
      el("thead", {}, el("tr", {}, ...head.map(([textContent, title]) => el("th", { textContent, title, scope: "col" })))),
      el("tbody", {}, ...list.map(([type, c]) => { const row = el("tr", {}, el("th", { scope: "row" }, button(typeName(s, type), () => this.ofType(side, type))), ...cells(c), el("td", { className: "to", textContent: to(c) })); row.dataset.type = `${side} ${type}`; return row; })),
      el("tfoot", {}, el("tr", {}, el("th", { scope: "row", textContent: "All" }), ...cells(sum), el("td", { className: "to", textContent: `${whole(built)} built and upgraded` }))),
    ), el("p", { className: off ? "warn" : "quiet", textContent: off ? `The end screen said ${stats.built} built, ${stats.lost} lost and ${stats.killed} destroyed, so something is missing in this recording.` : `${s.how ? "" : `Counted up to ${at(s.length)}, as far as the recording goes. `}The small numbers are metal, as much of it as was built.` })), side);
  }
}

// -------------------------------------------------------------------- economy

const STORES: Measure[] = [
  { name: "Metal in store", title: "What was there to build with. At 0 it is metal that slows the building down, and what does not fit is lost" },
  { name: "Energy in store", title: "What was there to build with. At 0 it is energy that slows the building down" },
  { name: "Building speed", title: "How fast all that a side builds goes on, of how fast it could if nothing ran out", say: (v) => `${Math.round(v)}%`, top: 100 },
];
const rate = (n: number) => (n < 100 ? n.toFixed(1) : whole(n));
/** To two figures: that much of it is known from a number a second. */
const rough = (n: number) => { const e = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1); return Math.round(n / e) * e; };
type Cells = [string, (m: Moment) => string, title?: string][];
const COUNTS: Cells = [["Built", (m) => (m.stats ? whole(m.stats.built) : "–")], ["Lost", (m) => (m.stats ? whole(m.stats.lost) : "–")], ["Destroyed", (m) => (m.stats ? whole(m.stats.killed) : "–")], ["Metal gathered", (m) => (m.stats ? whole(m.stats.metalMade) : "–")]];
const NOW: Cells = [
  ["Metal in store", ({ now: e }) => (e ? `${whole(e.metal)} of ${whole(e.metalRoom)}` : "–")], ["Metal per second", ({ now: e }) => (e ? `+${rate(e.metalIn)}${e.fromWrecks ? `, ${rate(e.fromWrecks)} from wrecks` : ""}` : "–")], ["Metal wanted", ({ now: e }) => (e ? rate(e.metalWanted) : "–"), "Per second, to build all it is building at full speed"],
  ["Energy in store", ({ now: e }) => (e ? `${whole(e.energy)} of ${whole(e.energyRoom)}` : "–")], ["Energy per second", ({ now: e }) => (e ? `+${rate(e.energyIn)}` : "–")], ["Energy wanted", ({ now: e }) => (e ? rate(e.energyWanted) : "–"), "Per second, to build all it is building at full speed, and for its fabricators"],
  ["Building speed", ({ now: e, short }) => (e ? `${Math.round(e.eff * 100)}%${short ? `, out of ${short}` : ""}` : "–")],
];
/** What each side had, wanted and was short of, in the whole match and at a moment. */
class EconomyView implements View {
  readonly box: HTMLElement;
  private sums = el("div", { className: "sums" }); private plots = el("div", { className: "graphs" }); private then = el("div", { className: "then", tabIndex: 0 });
  private graphs: Graphs;
  private tick = 0;

  /** @param now the moment the line of time stands at: another view can have moved it */
  constructor(private s: Story, private now: () => number, go: (tick: number) => void) {
    this.graphs = new Graphs(s.economy.graphs, s.sides.map((p, i) => `${HOUSE[i]}: ${p.called}`), this.plots, (sec) => go(Math.round(sec * 10)), STORES);
    this.box = el("section", { className: "view economy", ariaLabel: "Economy" }, el("div", { className: "all" }, this.sums, this.plots), this.then);
    this.sum(); this.go(0);
  }
  shown(): void { this.go(this.now()); this.draw(); }
  home(): HTMLElement { return this.then; }
  draw(): void { this.graphs.draw(); }
  renew(s: Story): void { this.s = s; this.graphs.renew(s.economy.graphs); this.sum(); this.go(this.tick); }
  private sum(): void {
    const { how, length } = this.s, till = how ? "" : ` up to ${at(length)}`, line = (textContent: string, className = "") => el("p", { textContent, className });
    const told = ({ noted, short, made, wrecks, full }: Means) => [
      ...short.map((o) => line(`Short of ${o.of} for ${at(o.ticks)}, first at ${at(o.first)}. Building ran at ${Math.round(o.slowest * 100)}% at the slowest.`, "warn")),
      ...(!noted ? [line("The recording has nothing of its metal and energy.")] : short.length ? [] : [line(`Never short of metal or energy${till}.`)]),
      ...(made === undefined ? [] : [line(`${whole(made)} metal gathered${till || " in all"}${!wrecks ? "" : wrecks < 100 ? ", a little of it from wrecks" : `, about ${whole(rough(wrecks))} of it from wrecks`}.`)]),
      ...(full ? [line(`The metal store was full for ${at(full)}, and what did not fit was lost.`, "warn")] : []),
    ];
    this.sums.replaceChildren(...this.s.economy.sides.map((e, i) => teamed(el("section", { className: "sum" }, el("h4", { textContent: `${HOUSE[i]}: ${this.s.sides[i]!.called}` }), ...told(e)), i)));
  }
  go(tick: number): void {
    this.tick = tick;
    const sides = momentOf(this.s, tick), names = sides.map((_, i) => el("th", { scope: "col", textContent: HOUSE[i] }));
    names.forEach(teamed);
    const row = ([name, say, title = ""]: Cells[number]) => el("tr", { title }, el("th", { scope: "row", textContent: name }), ...sides.map((m) => el("td", { textContent: say(m), className: name === "Building speed" && m.short ? "warn" : "" })));
    const fell: Cells = sides.some((m) => m.fell !== undefined) ? [["Its commander", (m) => (m.fell === undefined ? "" : `fell at ${at(m.fell)}`)]] : [];
    this.then.replaceChildren(el("h4", { className: "when-is", textContent: `At ${at(tick)}` }), el("table", {}, el("thead", {}, el("tr", {}, el("td"), ...names)), el("tbody", {}, ...[...fell, ...NOW].map(row)), el("tbody", { title: "From the start until then" }, ...COUNTS.map(row))));
  }
}
