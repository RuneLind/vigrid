/** How the world is drawn. dots: for each CSS pixel, to each side. plain: without the shade in corners. */
export interface Look { dots: number; plain: boolean }

/** Seconds for a frame at 60 a second. No machine is asked for more. */
const FRAME = 1 / 60;
/** A frame that takes no longer than this is quick enough. The slowest screen there is shows 48 a second. */
const ENOUGH = 1 / 47;
/** How long it watches before it judges, and how long it looks away: after a change, and when a match begins, while everything is drawn for the first time. */
const WATCH = 1, SETTLE = 0.4, BEGIN = 3;
/** How long it waits before it tries again. Each time it was in vain it waits twice as long, at most a minute for more detail and four for less. When more has been good for `HELD`, it begins with `WAIT` again. */
const WAIT = 5, HELD = 15;
/** Less detail has to make a frame at least this much shorter to be of use, and more makes it that much longer when it is too much. One step is worth about 15% where the picture is what is slow. */
const HELPS = 0.9;

/** Tries of one kind: how long to wait after the next one that is in vain, and until when to wait now. */
class Patience {
  wait = WAIT;
  until = 0;
  constructor(private longest: number) {}
  /** It was in vain. */
  lose(now: number): void { this.until = now + this.wait; this.wait = Math.min(this.longest, this.wait * 2); }
  forget(now: number): void { this.wait = WAIT; this.until = Math.min(this.until, now + WAIT); }
}

/**
 * Gives up detail on a machine that cannot keep up, and takes it back when there is time for it again.
 *
 * It can only see how long a frame takes, and that has many reasons: the graphics card, the match, a screen that shows
 * no more frames, a browser that saves power. So it changes the detail, and compares the second before with the second
 * after. Less detail that does not help is taken back, and so is more detail that costs too much. It never settles for
 * good: whatever it has found out, it tries again later.
 */
export class Detail {
  private looks: Look[] = [];
  private level = 0;
  /** seconds that have passed. A page that was hidden for an hour has not learned anything in it */
  private now = 0;
  private rest = BEGIN;
  private time = 0;
  private sum = 0;
  private n = 0;
  private longest = 0;
  /** what is being tried: where it was before, and how long a frame took there */
  private trying: { from: number; took: number; more: boolean } | null = null;
  private more = new Patience(60);
  private less = new Patience(240);
  /** how long a frame took when less detail did not help */
  private vain = 0;
  /** when more detail was last found to be all right */
  private raised: number | null = null;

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
    this.now += Math.min(1, dt);
    if (this.rest > 0) { this.rest -= dt; return null; }
    const late = Math.floor(busy / FRAME) * FRAME, own = late ? Math.max(FRAME, dt - late) : dt; // frames that were missed while the page still worked are not the picture's fault
    this.sum += own; this.n++; this.time += dt;
    this.longest = Math.max(this.longest, own);
    if (this.time < WATCH || this.n < 3) return null;
    const took = (this.sum - this.longest) / (this.n - 1); // one long stop is not a slow machine
    this.time = this.sum = this.n = this.longest = 0;
    return this.judge(took);
  }

  private judge(took: number): Look | null {
    const { level, now, trying, more, less } = this, last = this.looks.length - 1, slow = took > ENOUGH;
    let from = { from: level, took };
    this.trying = null;
    if (trying?.more) {
      if (slow && took > trying.took / HELPS) { more.lose(now); return this.go(trying.from); }
      this.raised = now; more.until = now + WAIT;
      return null;
    }
    if (trying && took > trying.took * HELPS && (slow || level === last)) {
      if (level === last) { this.vain = trying.took; less.lose(now); more.until = now + WAIT; return this.go(trying.from); }
      from = trying; // so far it has not helped, but all of it may
    } else if (trying && took <= trying.took * HELPS) less.forget(now);
    if (slow && level < last && (from === trying || now >= less.until || took > this.vain / HELPS)) {
      if (this.raised !== null) more.lose(now); // that was too much after all
      this.raised = null; more.until = now + more.wait;
      this.trying = { ...from, more: false };
      return this.go(this.under(took));
    }
    if (this.raised !== null && !slow && now - this.raised >= HELD) { this.raised = null; more.forget(now); }
    if (!level || now < more.until) return null;
    this.trying = { from: level, took, more: true };
    return this.go(level - 1);
  }

  /** The first step down that would do if a frame took as long as it has dots. It does not go too far: some of the time is always for something else. */
  private under(took: number): number {
    const cost = ({ dots, plain }: Look) => dots * dots * (plain ? 0.8 : 1), { looks, level, look } = this, last = looks.length - 1;
    if (this.less.wait > WAIT) return last; // it was in vain before: find out at once
    for (let i = level + 1; i < last; i++) if (cost(looks[i]!) <= (cost(look) * ENOUGH) / took) return i;
    return last;
  }

  private go(level: number): Look { this.level = level; this.rest = SETTLE; return this.look; }
}
