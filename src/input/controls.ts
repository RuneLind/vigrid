import { CELL, DEFS, STRUCTURES, offers, starts, type DefId, type UnitDef } from "../sim/defs.ts";
import type { Order, Sim, Unit } from "../sim/sim.ts";
import type { Overlay, Scene3D } from "../render/scene.ts";
import { DRAWN } from "../render/camera.ts";
import { ends } from "../render/models.ts";
import { ALL, BOTH } from "../render/sight.ts";
import type { SoundId } from "../audio/mix.ts";
import { Fingers, SLOP, isFinger } from "./touch.ts";
import { readWheel, type WheelPrefs } from "./wheel.ts";

export type Mode = "attackMove" | "patrol" | "guard" | "repair" | "reclaim" | "overcharge" | "move";
export const GRID_KEYS = ["q", "w", "e", "r", "a", "s", "d", "f", "z", "x", "c", "v"];
/** A factory has nothing on F, which is full screen, and only Z after that: the other letters are taken. */
const FACTORY_KEYS = [...GRID_KEYS.slice(0, 7), "z"];
/** The upgrade of the building whose choices are on show. With different ones selected together the key can make a unit instead, or nothing, and the upgrades of the others have no key: see `factoryMenu`. */
const UPGRADE_KEY = FACTORY_KEYS[6]!;
const DRAG = 6;
/** And this far up or down it is no longer only the hand that is unsteady, while the pointer goes to the side. */
const LEVEL = 20;
/** Instead of the number of a button: it is still down, but what it was pressed for is gone. */
const SPENT = -1;
/** How near a unit, a wreck or a metal spot one must point, in pixels, with the mouse and with a finger. */
const NEAR = 11, NEAR_FINGER = 22;
/** Where a click was, and with which keys. */
type Click = Pick<PointerEvent, "clientX" | "clientY" | "shiftKey" | "altKey">;

/** What the panel offers to build, and the key for each. A key of "" is none. */
export interface Choice { def: DefId; key: string }
/** The builder whose choices are on show: the one with the highest level, the first of them if there are more. An order goes to all of the selected who can build it. */
export const foreman = (sel: Unit[], me: number): Unit | undefined => sel.reduce<Unit | undefined>((a, b) => (b.owner === me && b.def.build && b.def.cls !== "building" && (!a || b.def.level > a.def.level) ? b : a), undefined);
/** What a builder can start. The key goes by the building, so where a builder lacks one the others keep theirs. */
export const builderMenu = (d: UnitDef): Choice[] => d.build!.options.map((def) => ({ def, key: GRID_KEYS[STRUCTURES.indexOf(def)]! }));
/** The player's own factories. One still being built takes orders too, and begins on them once it stands. */
export const factories = (sel: Unit[], me: number): Unit[] => sel.filter((u) => u.owner === me && u.def.build && u.def.cls === "building");
/** The buildings that take what the keys and the panel order: those, and the finished extractors that can be upgraded. */
export const makers = (sel: Unit[], me: number): Unit[] => [...factories(sel, me), ...sel.filter((u) => u.owner === me && u.def.grows && u.progress >= 1)];
/** The choices of the factory with the highest level, the first of them if there are more, or of the extractors if there is no factory. One still being built counts only if none is finished. Whatever else can be upgraded comes last. */
export function factoryMenu(sel: Unit[], me: number): { maker: Unit; choices: Choice[] } | null {
  const all = makers(sel, me);
  if (!all.length) return null;
  const works = all.filter((u) => u.def.build), stand = works.filter((u) => u.progress >= 1);
  const maker = (stand.length ? stand : works.length ? works : all).reduce((a, b) => (b.def.level > a.def.level ? b : a)), own = offers(maker.def);
  const more = new Set(all.flatMap((u) => offers(u.def).filter((d) => DEFS[d].from && !own.includes(d))));
  return { maker, choices: [...own.map((def, i) => ({ def, key: DEFS[def].from ? UPGRADE_KEY : FACTORY_KEYS[i] ?? "" })), ...[...more].map((def) => ({ def, key: "" }))] };
}

export interface Hooks { speed(step: number): void; pause(): void; help(): void; tree(): void; full(): void; changed(): void; sound(id: SoundId): void }

/** Mouse, touchpad, fingers and keyboard for the human side (or for a spectator, who can only look). */
export class Controls {
  readonly overlay: Overlay;
  mode: Mode | null = null;
  buildKeys = false;
  /** are the graphs on show, where one may see them? */
  graphs: boolean;
  /** does fog lie where neither side sees, while both are on show? */
  fog = false;
  mx = innerWidth / 2; my = innerHeight / 2;
  box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  /** the line being drawn with the right button, whether or not it will be used */
  private stroke: { x: number; z: number }[] | null = null;
  private down: { b: number; x: number; y: number; world: { x: number; z: number }; moved: boolean } | null = null;
  private groups = new Map<string, number[]>();
  private keys = new Set<string>();
  private lastClick = { t: 0, id: 0 };
  private idleAt = 0;
  /** how far the pinch has come that Safari tells of. 0: it is one of fingers on the glass, which `fingers` follows */
  private gesture = 1;
  private onMap = false;
  private alt = false;
  private shifted = false;
  /** The pointer changes the angle of the view, as long as Command or Ctrl is held: where it was when that began, how far to the side it has been since, and whether it has moved enough to mean it, at all and up or down. */
  private turn: { x: number; y: number; side: number; on: boolean; up: boolean } | null = null;
  private off = new AbortController();
  /** Was it a finger that touched the page last, and not the mouse? */
  finger = false;
  /** A finger has no Shift. This stands for it until it is turned off. */
  queue = false;
  /** the last place a finger chose for a building was no good, so it stays on show */
  private missed = false;
  private fingers = new Fingers({
    tap: (x, y) => this.tap(x, y),
    pan: (dx, dy) => { this.missed = false; this.scene.cam.pan(dx, dy); },
    zoom: (f, x, y) => { this.missed = false; this.scene.cam.zoom(f, x, y); },
    // from here on it is the left button of a mouse
    hold: (x, y) => { this.mx = x; this.my = y; this.down = { b: 0, x, y, world: this.scene.cam.pick(x, y), moved: false }; },
    pull: (x, y) => { const { mx, my } = this; this.mx = x; this.my = y; this.drag(mx, my); },
    lift: (x, y) => { const d = this.down; if (d?.b === 0 && !d.moved && !this.overlay.place) { this.down = null; this.tap(d.x, d.y); } else this.letUp(this.click(x, y)); },
    drop: () => { this.down = this.box = null; },
  });

  /** @param side the side the human plays, or -1 for one who only watches */
  constructor(private sim: Sim, private scene: Scene3D, private canvas: HTMLCanvasElement, readonly side: number, private prefs: WheelPrefs, private hooks: Hooks) {
    this.graphs = side < 0;
    this.overlay = { viewer: side, selected: new Set(), hover: 0, place: null, line: null, showOrders: false, plans: false, next: [] };
    const o = { signal: this.off.signal }, np = { signal: this.off.signal, passive: false };
    canvas.addEventListener("wheel", (e) => this.wheel(e), np);
    // the page itself must never zoom or swipe back, wherever the cursor is
    document.addEventListener("wheel", (e) => { if (e.ctrlKey) e.preventDefault(); }, np);
    for (const t of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(t, (e) => this.pinchSafari(e as Event & { scale: number }), np);
    canvas.addEventListener("pointerdown", (e) => this.press(e), o);
    window.addEventListener("pointerdown", (e) => { this.finger = isFinger(e); if (e.target !== canvas) this.fingers.spend(); }, o); // on a button too: what it starts waits for a finger then, and one that rests on the map gives no order
    window.addEventListener("pointermove", (e) => this.move(e), o);
    window.addEventListener("pointerup", (e) => this.release(e), o);
    window.addEventListener("pointercancel", (e) => { if (isFinger(e)) this.fingers.up(e.pointerId, e.clientX, e.clientY, true); }, o);
    canvas.addEventListener("contextmenu", (e) => e.preventDefault(), o);
    window.addEventListener("keydown", (e) => this.key(e), o);
    window.addEventListener("keyup", (e) => { this.keys.delete(e.key); this.shift(e.shiftKey); this.alt = e.altKey; if (!e.metaKey && !e.ctrlKey) this.turn = null; }, o);
    window.addEventListener("blur", () => this.letGo(), o);
    window.addEventListener("pointerout", (e) => { if (!e.relatedTarget) this.turn = null; }, o); // it has left the window, and may come back anywhere
  }
  dispose(): void { this.off.abort(); }
  /** The controls, and the tech tree: by their keys or their buttons. */
  help(): void { this.letGo(); this.hooks.help(); }
  tree(): void { this.letGo(); this.hooks.tree(); }
  /** The last screen of the match comes up. Under it the fog is lifted, for a look around. */
  done(): void { this.letGo(); this.setFog(false); this.look(-1); }
  /** What is held down counts no more: from now on another window or a dialog has the mouse and the keys. */
  private letGo(): void { this.keys.clear(); this.fingers.clear(); this.down = this.box = this.stroke = this.overlay.line = this.turn = null; this.shift(false); }
  /** The way of the selected units is on show as long as Shift is down, or what stands for it. */
  private shift(down: boolean): void { this.shifted = down; this.overlay.showOrders = down || this.queue; }
  setQueue(on: boolean): void { this.queue = on; this.shift(this.shifted); }

  /** The side that takes orders here now. -1 = none: who looks through the eyes of a side that somebody else plays can only look. */
  get me(): number { return this.overlay.plans ? -1 : this.side; }
  /** The side whose money, news and alarms are on show, or -1 */
  get eyes(): number { const v = this.overlay.viewer; return v >= 0 ? v : this.me; }
  /** May one see both sides, and how each of them does? Who has no side to play may, and after the match all may. */
  get open(): boolean { return this.side < 0 || !!this.sim.over; }
  /** Whose eyes one can look through. -1 = both sides, with or without fog */
  get views(): number[] { const sides = this.sim.players.map((_, i) => i); return this.open ? [-1, ...sides] : sides; }
  /** Both sides on show, with the fog or without it. Only the fog changes: what is selected stays, and so do the tracks on the ground. */
  setFog(on: boolean): void { this.fog = on; if (this.overlay.viewer < 0) this.overlay.viewer = on ? BOTH : ALL; }
  look(viewer: number): void {
    const o = this.overlay;
    if (viewer < 0) viewer = this.fog ? BOTH : ALL;
    if (viewer === o.viewer) return;
    this.cancel();
    this.setQueue(false);
    this.down = this.box = this.stroke = null;
    if (viewer >= 0) o.selected.clear(); // or the panel would tell of units that this side does not see
    o.viewer = viewer; o.plans = viewer >= 0 && viewer !== this.side;
  }

  get selection(): Unit[] { return [...this.overlay.selected].map((id) => this.sim.get(id)).filter((u): u is Unit => !!u); }
  select(ids: Iterable<number>, add = false): void {
    if (!add) this.overlay.selected.clear();
    const n = this.overlay.selected.size;
    for (const id of ids) this.overlay.selected.add(id);
    if (this.overlay.selected.size > n) this.hooks.sound("select");
    this.cancel();
    this.hooks.changed();
  }
  /** Calls off a mode, a placing or an open menu. A button that is down while something is being placed does nothing more after that, or letting go would be a click for whoever is selected. The middle one goes on moving the view. */
  cancel(): void {
    if (this.overlay.place) this.spend();
    this.fingers.spend(); // or it would send whoever is selected next
    this.mode = null; this.overlay.place = null; this.buildKeys = false; this.hooks.changed();
  }
  private spend(): void { if (this.down && this.down.b !== 1) { this.down.b = SPENT; this.box = this.stroke = null; } }
  setMode(m: Mode | null): void { this.cancel(); this.mode = m; this.hooks.changed(); }

  /** Esc, or the button for it: calls off what was begun, or lets go of the selected units. */
  escape(): void { if (this.mode || this.overlay.place || this.buildKeys) this.cancel(); else { this.setQueue(false); this.select([]); } }
  /** The next builder that has nothing to do. */
  nextIdle(): void {
    const idle = this.sim.units.filter((u) => u.owner === this.me && !u.dead && u.progress >= 1 && u.def.build && u.def.cls !== "building" && !u.orders.length);
    const u = idle[this.idleAt++ % Math.max(1, idle.length)];
    if (u) { this.select([u.id]); this.scene.cam.flyTo(u.x, u.z, Math.min(this.scene.cam.goal, 480)); }
  }
  army(): void { this.select(this.sim.units.filter((u) => u.owner === this.me && !u.dead && u.def.weapon && u.def.cls !== "building" && !u.def.build).map((u) => u.id)); }

  /** Per frame: held keys, hover and the placement preview. */
  update(dt: number): void {
    this.fingers.tick(dt);
    const v = dt * 900, k = this.keys;
    const dx = (k.has("ArrowRight") ? v : 0) - (k.has("ArrowLeft") ? v : 0), dy = (k.has("ArrowDown") ? v : 0) - (k.has("ArrowUp") ? v : 0);
    if (dx || dy) this.scene.cam.pan(dx, dy);
    if (k.has("+") || k.has("=")) this.zoom(Math.exp(-dt * 2.4));
    if (k.has("-")) this.zoom(Math.exp(dt * 2.4));
    for (const id of this.overlay.selected) if (!this.sim.get(id)) this.overlay.selected.delete(id);
    const place = this.overlay.place?.def;
    if ((this.buildKeys && !foreman(this.selection, this.me)) || (place && !this.selection.some((u) => u.owner === this.me && starts(u.def, place)))) this.cancel(); // the last builder died, or the last that can build this
    if (this.sim.over && (this.mode || this.overlay.place || this.buildKeys)) this.cancel(); // nobody takes orders any more
    const over = this.down || this.finger ? null : this.unitAt(this.mx, this.my);
    this.overlay.hover = over?.id ?? 0;
    if (this.overlay.place) { if (this.finger && !this.down && !this.missed) this.overlay.place.at = this.overlay.place.ok = []; else this.preview(); }
    this.overlay.line = this.stroke && !this.mode && !this.overlay.place && this.liners().length > 1 ? this.stroke : null; // if letting go now would use it
    this.overlay.next = this.overlay.showOrders ? this.upcoming() : [];
  }

  /** The orders a click here and now would queue, to preview the way there. */
  private upcoming(): Order[] {
    const { place: p, line } = this.overlay;
    if (this.me < 0 || !this.onMap || this.box || this.down?.b === SPENT || (this.down?.b === 2 && (this.mode || p || (this.stroke?.length ?? 0) > 1) && !line)) return [];
    if (this.finger && !p) return []; // it is nowhere, or it covers what one would see
    if (p) return p.at.filter((_, i) => p.ok[i]).map((q) => ({ t: "build", def: p.def, ...q }));
    if (line && line.length > 1) return [{ t: this.alt ? "attackMove" : "move", ...line[line.length >> 1]! }];
    const o = this.mode ? this.modeOrder(this.mx, this.my) : this.orderAt(this.mx, this.my);
    return o ? [o] : [];
  }

  // -------------------------------------------------------------- wheel, pinch

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    this.mx = e.clientX; this.my = e.clientY;
    const a = readWheel(e as WheelEvent & { wheelDeltaY?: number }, this.prefs);
    if (a.kind === "pan") this.scene.cam.pan(a.dx, a.dy); else this.zoom(a.factor);
  }
  /** Zooms to the pointer, or to another place in the picture. But while the pointer turns the view to the middle: that is what one goes round, and the pointer has got to anywhere. */
  private zoom(factor: number, x = this.mx, y = this.my): void { if (this.turn?.on) this.scene.cam.zoom(factor); else this.scene.cam.zoom(factor, x, y); }
  private pinchSafari(e: Event & { scale: number }): void {
    e.preventDefault();
    if (this.fingers.any) this.gesture = 0; // and it stays so when a screen opens in the middle of it, which lets go of the fingers
    else if (e.type === "gesturestart") this.gesture = e.scale;
    else if (e.type === "gesturechange" && e.scale > 0 && this.gesture) {
      const { clientX, clientY } = e as Partial<MouseEvent>;
      this.zoom((this.gesture / e.scale) ** (1.7 * this.prefs.zoomSpeed), clientX, clientY);
      this.gesture = e.scale;
    }
  }

  // ------------------------------------------------------------------ pointer

  private press(e: PointerEvent): void {
    this.canvas.focus();
    getSelection()?.removeAllRanges(); // the browser keeps text marked when the click is on a picture
    this.finger = isFinger(e);
    if (this.finger) { this.onMap = true; return this.fingers.down(e.pointerId, e.clientX, e.clientY); }
    const b = e.button === 0 && e.ctrlKey ? 2 : e.button;
    this.down = { b, x: e.clientX, y: e.clientY, world: this.scene.cam.pick(e.clientX, e.clientY), moved: false };
    this.canvas.setPointerCapture(e.pointerId);
  }

  private move(e: PointerEvent): void {
    if (isFinger(e)) return this.fingers.move(e.pointerId, e.clientX, e.clientY);
    this.finger = false;
    const px = this.mx, py = this.my;
    this.mx = e.clientX; this.my = e.clientY;
    this.onMap = e.target === this.canvas;
    this.alt = e.altKey;
    this.shift(e.shiftKey); // the key may have changed while another window had the keyboard
    if (!this.turned(e, px, py)) this.drag(px, py);
  }

  /** Who may see both sides may see them from any angle. Has this move of the pointer changed it? @param px where it was before */
  private turned(e: PointerEvent, px: number, py: number): boolean {
    const { mx, my } = this;
    if (!this.open || (!e.metaKey && !e.ctrlKey)) this.turn = null;
    else if (!this.turn) { if (this.onMap) this.turn = { x: mx, y: my, side: 0, on: false, up: false }; }
    else {
      const { turn } = this, up = Math.abs(my - turn.y); turn.side = Math.max(turn.side, Math.abs(mx - turn.x)); // also when it comes back
      turn.on ||= Math.hypot(mx - turn.x, up) > DRAG; turn.up ||= up > Math.min(LEVEL, Math.max(DRAG, turn.side));
    }
    if (!this.turn?.on) return false;
    this.spend(); // a button that is down is for this, and does nothing when it is let go
    this.scene.cam.orbit(mx - px, this.turn.up ? my - py : 0);
    return true;
  }

  /** The pointer has moved, and a button may be down. @param px where it was before */
  private drag(px: number, py: number): void {
    const d = this.down, { mx, my } = this;
    if (!d) return;
    if (Math.hypot(mx - d.x, my - d.y) > (this.finger ? SLOP : DRAG)) d.moved = true;
    if (!d.moved) return;
    if (d.b === 1) this.scene.cam.pan(px - mx, py - my);
    else if (d.b === 0 && !this.overlay.place && !this.mode) this.box = { x0: d.x, y0: d.y, x1: mx, y1: my };
    else if (d.b === 2 && this.overlay.selected.size > 1 && this.me >= 0) {
      const w = this.scene.cam.pick(mx, my), l = (this.stroke ??= [d.world]), last = l[l.length - 1]!;
      if (Math.hypot(w.x - last.x, w.z - last.z) > 8) l.push(w);
    }
  }

  private release(e: PointerEvent): void { if (!isFinger(e)) return this.letUp(e); this.shift(e.shiftKey); this.fingers.up(e.pointerId, e.clientX, e.clientY); }

  private letUp(e: Click): void {
    const d = this.down, box = this.box, line = this.stroke;
    this.down = null; this.box = null; this.stroke = null;
    if (!d) return;
    if (d.b === 2) {
      if (this.overlay.place || this.mode) return this.cancel();
      if (line && line.length > 1) return this.orderLine(line, e);
      return this.context(e.clientX, e.clientY, e.shiftKey);
    }
    if (d.b !== 0) return;
    if (this.overlay.place) return this.placeNow(e.shiftKey, d);
    if (this.mode) return this.modeClick(e);
    if (box) return this.selectBox(box, e.shiftKey);
    this.choose(e);
  }

  /** Selects what is there. */
  private choose(e: Click): void {
    const u = this.unitAt(e.clientX, e.clientY);
    if (!u) { if (!e.shiftKey) this.select([]); return; }
    const twice = performance.now() - this.lastClick.t < 350 && this.lastClick.id === u.id;
    this.lastClick = { t: performance.now(), id: u.id };
    if (twice && u.owner === this.eyes) {
      this.select(this.onScreen().filter((v) => v.owner === u.owner && v.def === u.def).map((v) => v.id), e.shiftKey);
    } else if (e.shiftKey && this.overlay.selected.has(u.id)) { this.overlay.selected.delete(u.id); this.hooks.changed(); }
    else this.select([u.id], e.shiftKey && this.selection.every((v) => v.owner === u.owner));
  }

  /** A click of a finger, with Shift or with what stands for it. */
  private click(x: number, y: number): Click { return { clientX: x, clientY: y, shiftKey: this.shifted || this.queue, altKey: false }; }

  /** A finger has one kind of click for two buttons: a unit of one's own is selected, and anything else is an order, if somebody is selected who takes one. */
  private tap(x: number, y: number): void {
    const e = this.click(x, y);
    this.mx = x; this.my = y;
    if (this.overlay.place) return this.placeNow(e.shiftKey, null);
    if (this.mode) return this.modeClick(e);
    const heeds = this.me >= 0 && !this.sim.over && this.selection.some((u) => u.owner === this.me && (u.def.cls !== "building" || u.def.build));
    if (heeds && this.unitAt(x, y)?.owner !== this.me) this.context(x, y, e.shiftKey); else this.choose(e);
  }
  /** Where a finger lies that can draw a box now, or null */
  get held(): { x: number; y: number } | null { const d = this.down; return this.finger && d?.b === 0 && !d.moved && !this.mode && !this.overlay.place ? d : null; }

  private onScreen(): Unit[] {
    const b = this.scene.cam.bounds(0);
    return this.sim.units.filter((u) => !u.dead && u.x > b.x0 && u.x < b.x1 && u.z > b.z0 && u.z < b.z1 && (b.free?.sees(u.x, u.y, u.z, 0) ?? true) && this.seen(u));
  }
  private seen(u: Unit): boolean { return this.overlay.viewer < 0 || this.sim.sees(this.overlay.viewer, u);
  }

  private get near(): number { return this.finger ? NEAR_FINGER : NEAR; }

  /** Unit under the cursor. Small units get a bigger target, and far out the icon is what counts. */
  unitAt(px: number, py: number): Unit | null {
    let best: Unit | null = null, score = Infinity;
    const { cam } = this.scene, scale = 1 / cam.unitsPerPixel;
    for (const u of this.sim.units) {
      if (u.dead || (this.overlay.viewer >= 0 && !this.sim.detects(this.overlay.viewer, u))) continue;
      const s = cam.project(u.x, u.y + u.def.height * 0.4, u.z);
      if (s.behind) continue;
      let d = Math.hypot(s.x - px, s.y - py) / Math.max(this.near, u.def.radius * (cam.free ? s.scale : scale) * 1.1); // from a low angle some of them are much nearer than the rest
      if (cam.dist < DRAWN && this.seen(u)) for (const [x, y, z, r] of ends(u)) { const e = cam.project(x, y, z); if (!e.behind) d = Math.min(d, Math.hypot(e.x - px, e.y - py) / (r * e.scale)); }
      if (d > 1) continue;
      const v = d + (u.def.cls === "building" ? 0.6 : 0) + (u.owner === this.me ? 0 : 0.1);
      if (v < score) { score = v; best = u; }
    }
    return best;
  }

  private selectBox(b: NonNullable<Controls["box"]>, add: boolean): void {
    const x0 = Math.min(b.x0, b.x1), x1 = Math.max(b.x0, b.x1), y0 = Math.min(b.y0, b.y1), y1 = Math.max(b.y0, b.y1);
    const hit = this.onScreen().filter((u) => {
      if (this.eyes >= 0 && u.owner !== this.eyes) return false;
      const s = this.scene.cam.project(u.x, u.y, u.z);
      return s.x >= x0 && s.x <= x1 && s.y >= y0 && s.y <= y1;
    });
    // an army box should not also grab the engineers and buildings in it
    const mobile = hit.filter((u) => u.def.cls !== "building"), army = mobile.filter((u) => !u.def.build);
    this.select((army.length ? army : mobile.length ? mobile : hit).map((u) => u.id), add);
  }

  // ------------------------------------------------------------------- orders

  /**
   * Gives the selected units an order. `takers`: how many take it, as far as the player can know. Nobody takes
   * one that comes down to nothing, such as a unit told to guard itself or a full queue. `refused`: the match
   * says no. Only a building can have takers and still be refused, because of something out of sight.
   */
  private issue(order: Order, queue: boolean, slots?: { x: number; z: number }[]): { takers: number; refused: boolean } {
    const us = this.liners(), to = this.sim.share(this.me, us, order, queue, slots);
    return { takers: typeof to === "string" ? 0 : to.filter((q) => q.orders.length > 0).length, refused: !!this.sim.issue(this.me, { c: "order", units: us.map((u) => u.id), order, queue, slots }) };
  }

  /** Lets the player hear if an order was taken: one sound for each click or key. */
  private answer(taken: number | boolean, ok: SoundId = "order"): void { this.hooks.sound(taken ? ok : "refused"); }

  private context(px: number, py: number, queue: boolean): void {
    const o = this.orderAt(px, py), w = this.scene.cam.pick(px, py);
    if (this.me < 0) return;
    const rallied = this.selection.filter((f) => f.owner === this.me && f.def.cls === "building" && f.def.build).map((f) => !this.sim.issue(this.me, { c: "rally", factory: f.id, x: w.x, z: w.z }));
    if (o && this.liners().length) {
      const { takers, refused } = this.issue(o, queue);
      // an extractor that cannot go here after all, because of something out of sight: go and look, and let it sound the same
      if (refused && o.t === "build") this.issue({ t: "move", x: w.x, z: w.z }, queue);
      this.answer(takers, o.t === "build" ? "place" : "order");
    } else if (rallied.length) this.answer(rallied.includes(true));
  }

  /** What a two-finger click on this spot tells the selected units to do. */
  private orderAt(px: number, py: number): Order | null {
    const sel = this.selection.filter((u) => u.owner === this.me);
    if (this.me < 0 || !sel.length) return null;
    const w = this.scene.cam.pick(px, py), t = this.unitAt(px, py), builders = sel.some((u) => u.def.build && u.def.cls !== "building");
    if (t && t.owner !== this.me) return { t: "attack", target: t.id };
    if (t && !sel.includes(t)) return { t: builders ? "repair" : "guard", target: t.id };
    if (builders) {
      const wreck = this.wreckAt(w.x, w.z);
      if (wreck) return { t: "reclaim", target: wreck };
      const spot = this.sim.spotAt(w.x, w.z, Math.max(18, (this.near + 1) * this.scene.cam.unitsPerPixel));
      if (spot && this.sim.spotLooksFree(this.me, spot)) return { t: "build", def: "mex", x: spot.x, z: spot.z };
    }
    return { t: "move", x: w.x, z: w.z };
  }

  private wreckAt(x: number, z: number): number {
    let best = 0, bd = Math.max(16, (this.near + 1) * this.scene.cam.unitsPerPixel);
    const { explored, ghosts } = this.sim.players[this.me]!, stands = (w: { id: number; x: number; z: number }) => { for (const g of ghosts.values()) if (g.x === w.x && g.z === w.z && g.id < w.id) return true; return false; }; // as far as the player knows; an older wreck was there before the building
    for (const w of this.sim.wrecks.values()) { if (!explored[this.sim.nav.cell(w.x, w.z)] || stands(w)) continue; const d = Math.hypot(w.x - x, w.z - z) - w.def.radius * 0.5; if (d < bd) { bd = d; best = w.id; } }
    return best;
  }

  private modeClick(e: Click): void {
    const o = this.modeOrder(e.clientX, e.clientY);
    this.answer(o ? this.issue(o, e.shiftKey).takers : 0);
    if (!e.shiftKey) this.setMode(null);
  }

  private modeOrder(px: number, py: number): Order | null {
    const m = this.mode!, w = this.scene.cam.pick(px, py), t = this.unitAt(px, py);
    if (m === "attackMove" && t && t.owner !== this.me) return { t: "attack", target: t.id };
    if (m === "attackMove" || m === "patrol" || m === "move") return { t: m, x: w.x, z: w.z };
    if (m === "reclaim") { const id = this.wreckAt(w.x, w.z); return id ? { t: "reclaim", target: id } : null; }
    return t ? { t: m, target: t.id } : null;
  }

  /** The player's selected units that can move. A drawn line takes two. */
  private liners(): Unit[] { return this.selection.filter((u) => u.owner === this.me && u.def.cls !== "building"); }

  /** Spread the group along a drawn line. */
  private orderLine(l: { x: number; z: number }[], e: Click): void {
    const us = this.liners();
    if (us.length < 2) return;
    const len = l.slice(1).map((p, i) => Math.hypot(p.x - l[i]!.x, p.z - l[i]!.z)), total = len.reduce((a, b) => a + b, 0);
    const at = (d: number) => { let i = 0; while (i < len.length - 1 && d > len[i]!) d -= len[i++]!; const a = l[i]!, b = l[i + 1]!, k = len[i] ? d / len[i]! : 0; return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k }; };
    const spots = us.map((_, i) => at((total * i) / (us.length - 1)));
    const a = l[0]!, b = l[l.length - 1]!, along = (p: { x: number; z: number }) => (p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z);
    const order = us.map((_, i) => i).sort((i, j) => along(us[i]!) - along(us[j]!)), slots: { x: number; z: number }[] = [];
    order.forEach((ui, i) => { slots[ui] = spots[i]!; });
    this.answer(this.issue({ t: e.altKey ? "attackMove" : "move", ...b }, e.shiftKey, slots).takers);
  }

  // ---------------------------------------------------------------- placement

  startPlace(def: DefId): void { this.cancel(); this.missed = false; this.overlay.place = { def, at: [], ok: [] }; this.hooks.changed(); }

  private preview(d = this.down): void {
    const p = this.overlay.place!, w = this.scene.cam.pick(this.mx, this.my);
    const one = (x: number, z: number) => {
      if (p.def === "mex") { const s = this.sim.spotAt(x, z, Math.max(40, 26 * this.scene.cam.unitsPerPixel)); if (s) return { x: s.x, z: s.z }; }
      return this.sim.snap(p.def, x, z);
    };
    p.at = [one(w.x, w.z)];
    if (d?.moved && d.b === 0 && p.def !== "mex") {
      // drag to place a row
      const a = one(d.world.x, d.world.z), step = (DEFS[p.def].size + 1) * CELL, dx = w.x - a.x, dz = w.z - a.z, flat = Math.abs(dx) > Math.abs(dz);
      const n = Math.min(12, Math.floor(Math.abs(flat ? dx : dz) / step) + 1), s = Math.sign(flat ? dx : dz) * step;
      p.at = Array.from({ length: n }, (_, i) => (flat ? { x: a.x + s * i, z: a.z } : { x: a.x, z: a.z + s * i }));
    }
    p.ok = p.at.map((q) => this.sim.canPlace(p.def, q.x, q.z));
  }

  /** @param d where the button went down: a row starts there */
  private placeNow(keep: boolean, d: Controls["down"]): void {
    const p = this.overlay.place!;
    this.preview(d);
    let queued = keep, any = false, taken = 0;
    p.at.forEach((q, i) => { if (p.ok[i]) { taken += this.issue({ t: "build", def: p.def, ...q }, queued).takers; queued = any = true; } });
    this.answer(taken, "place");
    this.missed = !any;
    if (any && !keep) this.cancel();
  }

  // ----------------------------------------------------------------- keyboard

  private key(e: KeyboardEvent): void {
    if ((e.target as HTMLElement).closest?.("input, textarea, select, dialog")) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    this.shift(e.shiftKey);
    this.alt = e.altKey;
    if (k === "Meta") this.keys.clear(); // until it is let go a Mac does not tell of any other key that is
    if (e.metaKey) return;
    const plain = !e.ctrlKey && !e.altKey; // Ctrl+F, D, Z and more are the browser's
    if (k.startsWith("Arrow") || k === "+" || k === "=" || k === "-") { this.keys.add(k); e.preventDefault(); return; }
    if (e.repeat) return;
    const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
    if (digit) {
      if (e.altKey) { this.groups.set(digit, [...this.overlay.selected]); e.preventDefault(); }
      else { const g = (this.groups.get(digit) ?? []).filter((id) => { const u = this.sim.get(id); return u && this.seen(u); }); if (g.length) this.select(g, e.shiftKey); }
      return;
    }
    if (k === " ") { e.preventDefault(); this.scene.cam.toggleOverview(this.mx, this.my); return; }
    if (k === "Escape") return this.escape();
    if (k === "?") return this.help();
    if (k === "u" && plain) return this.tree();
    if (k === "f" && !this.buildKeys && plain) return this.hooks.full();
    if (k === "j") return this.hooks.speed(-1);
    if (k === "k") return this.hooks.pause();
    if (k === "l") return this.hooks.speed(1);
    const sel = this.selection.filter((u) => u.owner === this.me);
    const builder = foreman(sel, this.me), menu = builder ? null : factoryMenu(sel, this.me);
    if (k === "v" && !(builder && (this.buildKeys || this.overlay.place))) { const all = this.views; return this.look(all[(all.indexOf(Math.max(-1, this.overlay.viewer)) + 1) % all.length]!); }
    if (this.open && plain) {
      if (k === "o" && this.overlay.viewer < 0) return this.setFog(!this.fog);
      if (k === "t") { this.graphs = !this.graphs; return; }
      if (k === "n") return this.scene.cam.straighten();
    }
    if (this.me < 0) return;
    if (GRID_KEYS.includes(k) && builder && this.buildKeys) { const c = builderMenu(builder.def).find((q) => q.key === k); if (c && plain) this.startPlace(c.def); return; }
    const made = menu?.choices.find((c) => c.key === k);
    if (made) { if (plain) this.queueUnit(made.def, e.shiftKey ? 5 : 1); return; }
    if (k === "Tab") { e.preventDefault(); return this.nextIdle(); }
    if (k === "c") { const u = this.sim.commander(this.me); if (u) { this.select([u.id]); this.scene.cam.flyTo(u.x, u.z, Math.min(this.scene.cam.goal, 480)); } return; }
    if (k === "x") return this.army();
    if (!sel.some((u) => u.def.cls !== "building")) return;
    if (k === "b" && builder) { this.cancel(); this.buildKeys = true; this.hooks.changed(); }
    else if (k === "s") this.stop();
    else if (k === "a") this.setMode("attackMove");
    else if (k === "p") this.setMode("patrol");
    else if (k === "g") this.setMode("guard");
    else if (k === "m") this.setMode("move");
    else if (k === "r" && builder) this.setMode("repair");
    else if (k === "e" && builder) this.setMode("reclaim");
    else if (k === "d" && sel.some((u) => u.def.id === "commander")) this.setMode("overcharge");
  }

  stop(): void { this.answer(!this.sim.issue(this.me, { c: "stop", units: [...this.overlay.selected] })); }
  queueUnit(def: DefId, n: number): void {
    const made = makers(this.selection, this.me).filter((f) => offers(f.def).includes(def)).map((f) => { const was = JSON.stringify([f.queue, f.making]); this.sim.issue(this.me, { c: "produce", factory: f.id, def, count: n }); return JSON.stringify([f.queue, f.making]) !== was; });
    if (made.length) this.answer(made.includes(true), "select");
    this.hooks.changed();
  }
}
