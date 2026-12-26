/** How the world is drawn. dots: for each CSS pixel, to each side. plain: without the shade in corners. */
export interface Look { dots: number; plain: boolean }

/** Seconds for a frame at 60 a second. No machine is asked for more. */
const FRAME = 1 / 60;
/** How long it watches before it judges, and how long it looks away: after a change, and when a match begins, while everything is drawn for the first time. */
const WATCH = 1, SETTLE = 0.4, BEGIN = 3;
/** What takes longer than this is no frame: the page was hidden, or the computer slept. */
const GONE = 0.5;
/** So long it must have been calm before more detail is tried. Twice as long each time that was too much, up to `LONGEST`, and as before when it has `HELD`. */
const CALM = 5, LONGEST = 120, HELD = 15;

/**
 * Gives up detail on a machine that cannot keep up, a step at a time, and takes it back when there is time for it again.
 * It can only see how long each frame took, so it has to find out by trying whether more detail is too much.
 *
 * Not every slow frame is the picture's fault. What the match itself took is left out. And if giving up all there is
 * did not help, it was something else, or the screen shows no more frames than that: then the detail comes back.
 */
export class Detail {
  private looks: Look[] = [];
  private level = 0;
  /** what a frame may take here */
  private goal = FRAME;
  private rest = BEGIN;
  private time = 0;
  private sum = 0;
  private n = 0;
  private longest = 0;
  private calm = 0;
  private wait = CALM;
  /** how long ago more detail was tried. Null once that is settled */
  private tried: number | null = null;
  /** where it was, and how long a frame took, before it began to give up detail */
  private before: { level: number; took: number } | null = null;

  /** @param screen dots of the screen for each CSS pixel */
  constructor(screen: number) {
    for (let dots = screen; dots > 1; dots -= 0.25) this.looks.push({ dots, plain: false });
    const dots = Math.min(1, screen);
    this.looks.push({ dots, plain: false }, { dots, plain: true });
  }

  get look(): Look { return this.looks[this.level]!; }

  /**
   * @param dt seconds since the last frame. busy: how many of them the page itself worked, on the match and on what to draw
   * @returns how to draw from now on, if that has changed
   */
  frame(dt: number, busy: number): Look | null {
    if (this.tried !== null) this.tried += dt;
    if (dt > GONE) return null;
    if (this.rest > 0) { this.rest -= dt; return null; }
    const { goal } = this, late = Math.ceil(busy / goal - 0.8); // so many frames were missed before the graphics card had a say. A little of each goes to the browser
    const own = late > 0 ? Math.max(goal, dt - late * goal) : dt;
    this.sum += own;
    this.n++;
    this.longest = Math.max(this.longest, own);
    this.time += dt;
    if (this.time < WATCH) return null;
    const took = (this.sum - this.longest) / (this.n - 1), { time, level } = this, last = this.looks.length - 1; // one long stop is not a slow machine
    this.time = this.sum = this.n = this.longest = 0;
    if (took < goal) this.goal = Math.max(FRAME, took);
    if (took <= goal * 1.25) {
      this.before = null;
      if (this.tried !== null && this.tried >= HELD) { this.wait = CALM; this.tried = null; }
      if (took < goal * 1.1) this.calm += time;
      if (!level || this.calm < this.wait) return null;
      this.tried = 0;
      return this.go(level - 1);
    }
    if (level === last) {
      const { before } = this;
      this.calm = 0; this.before = null;
      if (!before || took < before.took * 0.9) return null;
      this.goal = took;
      return this.go(before.level);
    }
    if (this.tried !== null) this.wait = Math.min(LONGEST, this.wait * 2);
    this.tried = null;
    this.before ??= { level, took };
    return this.go(Math.min(last, level + (took > goal * 2 ? 2 : 1)));
  }

  private go(level: number): Look { this.level = level; this.calm = 0; this.rest = SETTLE; return this.look; }
}
