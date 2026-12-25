/** A canvas nobody looks at. */
const ink: object = new Proxy(() => {}, { get: (_, k) => (k === "createImageData" || k === "getImageData" ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : ink), apply: () => ink, set: () => true });
/** As much of a page element as the panel and the page of a recorded match use. */
export class El {
  kids: (El | string)[] = []; up: El | null = null;
  hidden = false; open = false; className = ""; title = ""; src = ""; alt = ""; download = ""; width = 0; height = 0;
  onclick: ((e: object) => void) | null = null; oncontextmenu: ((e: object) => void) | null = null;
  style = { setProperty() {} };
  clientWidth = 274; clientHeight = 56; checked = false; disabled = false;
  onpointermove: ((e: object) => void) | null = null; onpointerleave: (() => void) | null = null; onchange: (() => void) | null = null;
  getBoundingClientRect() { return { left: 100, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  constructor(readonly tag: string) {}
  dataset: Record<string, string> = {}; scrollTop = 0; value = "";
  scrollIntoView() {}
  click() { this.onclick?.({}); }
  focus() { (document as unknown as { activeElement: unknown }).activeElement = this; }
  /** the button of the mouse is down on it */ pressed = false;
  matches() { return this.pressed; }
  /** Only a class, or a row by its number. */
  closest(what: string): El | null { return (what === "[data-n]" ? this.dataset.n !== undefined : this.className.split(/\s+/).includes(what.slice(1))) ? this : (this.up?.closest(what) ?? null); }
  /** Only classes, each inside the one before: ".asked .on". */
  querySelector(path: string): El | null {
    const [first, ...rest] = path.split(" "), dig = (e: El): El | null => { for (const k of e.children) { const hit = k.className.split(/\s+/).includes(first!.slice(1)) ? (rest.length ? k.querySelector(rest.join(" ")) : k) : null, found = hit ?? dig(k); if (found) return found; } return null; };
    return first!.startsWith(".") ? dig(this) : null;
  }
  /** Only by a class or a tag, each of them: "pre, .answer". */
  querySelectorAll(what: string): El[] { const any = what.split(", "); return this.children.flatMap((k) => [...(any.some((w) => (w.startsWith(".") ? k.className.split(/\s+/).includes(w.slice(1)) : k.tag === w)) ? [k] : []), ...k.querySelectorAll(what)]); }
  classList = { add: (c: string) => this.classList.toggle(c, true), remove: (c: string) => this.classList.toggle(c, false), toggle: (c: string, on: boolean) => { const has = new Set(this.className.split(/\s+/).filter(Boolean)); if (on) has.add(c); else has.delete(c); this.className = [...has].join(" "); } };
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
