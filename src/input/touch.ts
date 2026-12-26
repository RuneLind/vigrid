/** What fingers on the map come down to. */
export interface Gestures {
  /** one finger, down and up again */
  tap(x: number, y: number): void;
  pan(dx: number, dy: number): void;
  /** factor > 1 zooms out */
  zoom(factor: number, x: number, y: number): void;
  /** one finger has lain still for a while. From here on it is `pull` and `lift`, or `drop` if nothing shall come of it */
  hold(x: number, y: number): void;
  pull(x: number, y: number): void;
  lift(x: number, y: number): void;
  drop(): void;
}

/** So far a finger may slide and still be at rest. It is less steady than a mouse. */
export const SLOP = 10;
/** Seconds until a finger at rest is a hold */
export const HOLD = 0.35;

/** A finger or a pen, which have neither a second button nor a place while they are not down. */
export const isFinger = (e: { pointerType?: string }): boolean => e.pointerType === "touch" || e.pointerType === "pen";

/** Tells a tap, a drag, a hold and two fingers from each other. */
export class Fingers {
  private at = new Map<number, { x: number; y: number }>();
  /** `spent`: a tap or a hold that does nothing any more, because what it was for is gone. It can still become a drag. */
  private now: "none" | "tap" | "spent" | "pan" | "hold" | "two" = "none";
  private age = 0;

  constructor(private to: Gestures) {}

  get any(): boolean { return this.at.size > 0; }

  down(id: number, x: number, y: number): void {
    this.at.set(id, { x, y });
    if (this.at.size === 1) { this.now = "tap"; this.age = 0; return; }
    if (this.now === "hold") this.to.drop();
    this.now = "two";
  }

  move(id: number, x: number, y: number): void {
    const p = this.at.get(id);
    if (!p) return;
    if (this.now === "hold") { p.x = x; p.y = y; return this.to.pull(x, y); }
    if (this.now === "two") {
      const was = this.span();
      p.x = x; p.y = y;
      const is = this.span();
      this.to.pan(was.x - is.x, was.y - is.y);
      if (is.d !== was.d) this.to.zoom(was.d / is.d, is.x, is.y);
      return;
    }
    if (this.now !== "pan" && Math.hypot(x - p.x, y - p.y) <= SLOP) return;
    this.now = "pan";
    this.to.pan(p.x - x, p.y - y);
    p.x = x; p.y = y;
  }

  /** @param off the browser took the finger away, so it is no tap */
  up(id: number, x: number, y: number, off = false): void {
    const p = this.at.get(id), was = this.now;
    if (!p) return;
    this.at.delete(id);
    this.now = this.at.size > 1 ? "two" : this.at.size ? "pan" : "none"; // what is left of two fingers goes on moving the map
    if (was === "hold") { if (off) this.to.drop(); else this.to.lift(x, y); }
    else if (was === "tap" && !off) this.to.tap(p.x, p.y);
  }

  /** Time goes by, in seconds. */
  tick(dt: number): void {
    if (this.now !== "tap" || (this.age += dt) < HOLD) return;
    this.now = "hold";
    const [p] = this.at.values();
    this.to.hold(p!.x, p!.y);
  }

  /** What the finger was put down for is gone, so that lifting it does nothing. */
  spend(): void {
    if (this.now === "hold") this.to.drop();
    if (this.now === "tap" || this.now === "hold") this.now = "spent";
  }
  /** Those that are down now count no more. */
  clear(): void { this.at.clear(); this.now = "none"; }

  /** The middle of the first two, and how far apart they are. */
  private span(): { x: number; y: number; d: number } {
    const [a, b] = [...this.at.values()] as [{ x: number; y: number }, { x: number; y: number }];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
  }
}

/** A browser need not make a click of a tap while another finger lies on the glass, such as the thumb that holds the tablet. This does, and then leaves out the browser's own if there is one. */
export function secondTaps(box: HTMLElement): void {
  let down: { id: number; b: HTMLElement } | null = null, done: HTMLElement | null = null;
  const button = (e: Event) => (e.target as Element).closest("button");
  box.addEventListener("pointerdown", (e) => { const b = button(e); done = null; if (b && !e.isPrimary) down = { id: e.pointerId, b }; });
  box.addEventListener("pointerup", (e) => {
    if (e.pointerId !== down?.id) return;
    const { b } = down, r = b.getBoundingClientRect();
    down = null;
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return; // it slid off
    b.click();
    done = b;
  });
  box.addEventListener("click", (e) => { if (e.isTrusted && done && button(e) === done) { e.stopPropagation(); e.preventDefault(); } done = null; }, true);
}
