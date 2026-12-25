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

  /** @param high of a row, in pixels. pick: a row was chosen, and `go` with a click on a link in it, Enter or a double-click */
  constructor(label: string, private high: number, private draw: (item: T) => (Node | string)[], private pick: (item: T, go: boolean) => void, private empty = "Nothing here") {
    this.box = el("div", { className: "rows", tabIndex: 0, role: "listbox", ariaLabel: label }, this.tall);
    this.box.onscroll = () => this.paint();
    new ResizeObserver(() => this.paint()).observe(this.box);
    this.box.onclick = (e) => { const row = (e.target as HTMLElement).closest<HTMLElement>("[data-n]"); if (row) this.choose(Number(row.dataset.n), !!(e.target as HTMLElement).closest(".link")); };
    this.box.ondblclick = () => this.choose(this.chosen, true);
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
    this.items = items;
    this.tall.style.height = `${items.length * this.high || 40}px`;
    this.drawn = "";
    this.show(chosen === undefined ? -1 : items.indexOf(chosen), chosen === undefined);
  }
  /** Marks a row and brings it into sight, or goes to the top. */
  show(n: number, top = false): void {
    this.chosen = n;
    const { box, high } = this, at = n * high;
    if (n >= 0 && (at < box.scrollTop || at + high > box.scrollTop + box.clientHeight)) box.scrollTop = at - box.clientHeight / 2 + high / 2;
    else if (top) box.scrollTop = 0;
    this.paint();
  }
  private choose(n: number, go = false): void { const item = this.items[n]; if (item !== undefined) { this.show(n); this.pick(item, go); } }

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
