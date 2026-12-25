import { el } from "./hud.ts";

/**
 * A long list of rows, all equally high, of which only those in sight are on the page: a match can have tens of
 * thousands of orders. The arrow keys move the choice, and Enter goes on from it.
 */
export class Rows<T> {
  readonly box: HTMLElement;
  private tall = el("div", { className: "tall" });
  private items: readonly T[] = [];
  private chosen = -1;
  private drawn = "";
  /** the first click of two was on a row */
  private hit = false;

  /** @param high of a row, in pixels. pick: a row was chosen, and `go` with a click on a link in it, Enter or a double-click */
  constructor(label: string, private high: number, private draw: (item: T) => (Node | string)[], private pick: (item: T, go: boolean) => void, private empty = "Nothing here") {
    this.box = el("div", { className: "rows", tabIndex: 0, role: "listbox", ariaLabel: label }, this.tall);
    this.box.onscroll = () => this.paint();
    new ResizeObserver(() => this.paint()).observe(this.box);
    // so that the mouse gives it the focus anew: or it keeps the ring it had from the keys, and what a click opens has one too
    this.box.onmousedown = () => this.box.blur();
    // the list can have moved under the pointer by the second click, which means the row of the first
    this.box.onclick = (e) => { if (e.detail > 1) return; const row = (e.target as HTMLElement).closest<HTMLElement>("[data-n]"); this.hit = !!row; if (row) this.choose(Number(row.dataset.n), !!(e.target as HTMLElement).closest(".link")); };
    this.box.ondblclick = () => { if (this.hit) this.choose(this.chosen, true); };
    this.box.onkeydown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const page = Math.max(1, Math.floor(this.box.clientHeight / this.high) - 1), step = ({ ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity } as Record<string, number>)[e.key];
      if (step === undefined && e.key !== "Enter") return;
      e.preventDefault();
      if (step === undefined) this.choose(this.chosen, true); else this.choose(Math.min(this.items.length - 1, Math.max(0, this.chosen + step)));
    };
  }
  /** Another list. `chosen` is its row to begin with, and is not told to `pick`. */
  set(items: readonly T[], chosen?: T): void {
    this.hold(items);
    if (chosen === undefined) this.box.scrollTop = 0;
    this.show(chosen === undefined ? -1 : items.indexOf(chosen));
  }
  /** The same list, read again: the chosen row and those in sight stay, by their `key`, also when others came before them. Only at the very top the new ones are shown. */
  renew(items: readonly T[], key: (item: T) => unknown): void {
    const { box, high } = this, now = (n: number) => { const was = this.items[n]; return was === undefined ? -1 : items.findIndex((i) => key(i) === key(was)); };
    const first = Math.floor(box.scrollTop / high), to = box.scrollTop ? now(first) : -1;
    this.chosen = now(this.chosen);
    this.hold(items);
    if (to >= 0 && to !== first) box.scrollTop += (to - first) * high;
    this.paint();
  }
  private hold(items: readonly T[]): void { this.items = items; this.tall.style.height = `${items.length * this.high || 40}px`; this.drawn = ""; }
  /** What an empty list says. */
  say(empty: string): void { this.empty = empty; if (!this.items.length) { this.drawn = ""; this.paint(); } }
  /** Marks a row and brings it into sight: to the middle, or `near`, no further than is needed, for one who is in the list and would lose the place. */
  show(n: number, near = false): void {
    this.chosen = n;
    const { box, high } = this, at = n * high, over = at < box.scrollTop, under = at + high > box.scrollTop + box.clientHeight;
    if (n >= 0 && (over || under)) box.scrollTop = !near ? at - box.clientHeight / 2 + high / 2 : over ? at : at + high - box.clientHeight;
    this.paint();
  }
  private choose(n: number, go = false): void { const item = this.items[n]; if (item !== undefined) { this.show(n, true); this.pick(item, go); } }

  paint(): void {
    const { box, high, items, chosen } = this, a = Math.max(0, Math.floor(box.scrollTop / high) - 5), b = Math.min(items.length, Math.ceil((box.scrollTop + box.clientHeight) / high) + 5), sig = `${a} ${b} ${chosen}`;
    if (!box.clientHeight || sig === this.drawn) return;
    this.drawn = sig;
    if (!items.length) { this.tall.replaceChildren(el("p", { className: "none", textContent: this.empty })); return; }
    this.tall.replaceChildren(...items.slice(a, b).map((item, i) => {
      const n = a + i, row = el("div", { id: `${this.id}-${n}`, className: n === chosen ? "on" : "", role: "option", ariaSelected: String(n === chosen), ariaSetSize: String(items.length), ariaPosInSet: String(n + 1) }, ...this.draw(item));
      row.dataset.n = String(n); row.style.top = `${n * high}px`; row.style.height = `${high}px`;
      return row;
    }));
    box.setAttribute("aria-activedescendant", chosen >= a && chosen < b ? `${this.id}-${chosen}` : "");
  }
  private id = `rows${++made}`;
}
let made = 0;
