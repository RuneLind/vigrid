/** A canvas nobody looks at. */
const ink: object = new Proxy(() => {}, { get: (_, k) => (k === "createImageData" || k === "getImageData" ? (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }) : ink), apply: () => ink, set: () => true });
/** What can have nothing in it that has the focus. */
const SHUT = "[hidden], :disabled, details:not([open]) > :not(summary)";
/** As much of the document. As in a browser, what is taken off the page loses the focus at once, but what is hidden or turned off has it until the next frame. */
export class Doc {
  readonly body = new El("body");
  /** what was given the focus, until it is taken off the page */ on: El | null = null; /** times the page may have scrolled to it */ jumps = 0;
  createElement(tag: string) { return new El(tag); }
  addEventListener() {}
  get activeElement(): El { return this.on ?? this.body; }
  /** What has the focus after that frame. */
  get focused(): El { if (this.on?.closest(SHUT)) this.on = null; return this.activeElement; }
}
/** The document, where a test has one of these. */
const doc = () => { const d = (globalThis as { document?: unknown }).document; return d instanceof Doc ? d : undefined; };
/** As much of a page element as the panel and the page of a recorded match use. */
export class El {
  kids: (El | string)[] = []; up: El | null = null;
  hidden = false; open = false; className = ""; title = ""; src = ""; alt = ""; download = ""; accept = ""; width = 0; height = 0;
  onclick: ((e: object) => void) | null = null; oncontextmenu: ((e: object) => void) | null = null;
  style = { setProperty() {} };
  clientWidth = 274; clientHeight = 56; checked = false; disabled = false;
  onpointermove: ((e: object) => void) | null = null; onpointerleave: (() => void) | null = null; onpointerdown: ((e: object) => void) | null = null; onpointerup: (() => void) | null = null; onpointercancel: (() => void) | null = null; onchange: (() => void) | null = null;
  getBoundingClientRect() { return { left: 100, top: 0, width: this.clientWidth, height: this.clientHeight }; }
  constructor(readonly tag: string) {}
  get tagName() { return this.tag.toUpperCase(); }
  tabIndex: number | undefined; ariaLabel = "";
  dataset: Record<string, string> = {}; value = "";
  private top = 0;
  /** What is hidden has a place that can be neither read nor changed, and is there again when it is shown. */
  get scrollTop() { return this.closest("[hidden]") ? 0 : this.top; }
  set scrollTop(to: number) { if (!this.closest("[hidden]")) this.top = to; }
  scrollIntoView() {}
  click() { this.onclick?.({}); }
  /** Nothing comes of it for what cannot have the focus. */
  focus(o?: { preventScroll?: boolean }) { const d = doc(); if (!d || !d.body.contains(this) || this.closest(SHUT) || (this.tabIndex === undefined && !/^(button|input|select|a|summary)$/.test(this.tag))) return; if (!o?.preventScroll) d.jumps++; d.on = this; this.onfocus?.(); }
  get isConnected(): boolean { return !!doc()?.body.contains(this); }
  contains(e: El | null): boolean { return e === this || (!!e?.up && this.contains(e.up)); }
  /** It goes off the page. */
  private go() { const d = doc(); if (d && this.contains(d.on)) d.on = null; this.up = null; }
  /** the button of the mouse is down on it */ pressed = false;
  matches() { return this.pressed; }
  /** Only a class, a row by its number, what is hidden or turned off, or what a closed <details> hides, each of them: "[hidden], :disabled". */
  closest(what: string): El | null { return what.split(", ").some((w) => (w === "[data-n]" ? this.dataset.n !== undefined : w === "[hidden]" ? this.hidden : w === ":disabled" ? this.disabled : w.startsWith("details") ? this.up?.tag === "details" && !this.up.open && this.tag !== "summary" : this.className.split(/\s+/).includes(w.slice(1)))) ? this : (this.up?.closest(what) ?? null); }
  /** Only a class or a tag, each inside the one before: ".asked .on". */
  querySelector(path: string): El | null {
    const [first, ...rest] = path.split(" "), dig = (e: El): El | null => { for (const k of e.children) { const hit = (first!.startsWith(".") ? k.className.split(/\s+/).includes(first!.slice(1)) : k.tag === first) ? (rest.length ? k.querySelector(rest.join(" ")) : k) : null, found = hit ?? dig(k); if (found) return found; } return null; };
    return /^[.\w]/.test(first!) ? dig(this) : null;
  }
  /** Only by a class or a tag, each of them: "pre, .answer". */
  querySelectorAll(what: string): El[] { const any = what.split(", "); return this.children.flatMap((k) => [...(any.some((w) => (w.startsWith(".") ? k.className.split(/\s+/).includes(w.slice(1)) : k.tag === w)) ? [k] : []), ...k.querySelectorAll(what)]); }
  classList = { add: (c: string) => this.classList.toggle(c, true), remove: (c: string) => this.classList.toggle(c, false), toggle: (c: string, on: boolean) => { const has = new Set(this.className.split(/\s+/).filter(Boolean)); if (on) has.add(c); else has.delete(c); this.className = [...has].join(" "); } };
  append(...k: (El | string)[]) { for (const e of k) if (e instanceof El) e.up = this; this.kids.push(...k); }
  replaceChildren(...k: (El | string)[]) { for (const e of this.children) e.go(); this.kids = []; this.append(...k); }
  remove() { const up = this.up; if (up) up.kids.splice(up.kids.indexOf(this), 1); this.go(); }
  replaceWith(e: El) { const up = this.up!; up.kids[up.kids.indexOf(this)] = e; e.up = up; this.go(); }
  get children(): El[] { return this.kids.filter((e): e is El => e instanceof El); }
  get firstChild(): El | string | null { return this.kids[0] ?? null; }
  get lastElementChild(): El | null { return this.children.at(-1) ?? null; }
  get textContent(): string { return this.kids.map((e) => (e instanceof El ? e.textContent : e)).join(""); }
  set textContent(t: string) { this.replaceChildren(t); }
  setAttribute() {}
  /** A dialog, and the keys it hears. */
  showModal() { this.open = true; } close() { this.open = false; }
  private heard: ((e: object) => void)[] = [];
  addEventListener(_: string, f: (e: object) => void) { this.heard.push(f); }
  press(key: string, more = {}) { for (const f of this.heard) f({ key, repeat: false, ctrlKey: false, metaKey: false, altKey: false, ...more }); }
  innerHTML = ""; onfocus: (() => void) | null = null;
  /** A picture remembers its colours. */
  getContext() { return new Proxy(ink, { set: (_, k, v) => { if (k === "fillStyle") this.src += v; return true; } }); }
  toDataURL() { return this.src; }
}
