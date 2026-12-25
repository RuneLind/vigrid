import type { SizeName } from "../sim/defs.ts";
import type { Recorder } from "./recorder.ts";

/** ms from one piece to the next */
const PAUSE = 5000;
/** Bytes in one piece. */
const PIECE = 1 << 20;
/** Bytes in all the last requests of a page that is closing: the browser sends no more than 64 KB for them. */
export const LAST = 60_000;
/** Failures in a row until it gives up: ten minutes of them, so that a server can be started again. */
const TRIES = 120;

/** What the server says after each piece: what it has of the log and of the drawing, and whether it has closed the recording. */
export interface Answer { has: [number, number]; done: boolean }
/** Only for the name of the folder. */
export interface Who { seed: number; /** of the map */ size: SizeName; players: string[] }

/**
 * Sends a recording to the server while it grows. Nothing here can disturb the match: a server that is gone is tried
 * again for a while, and one that refuses is left alone. The page has it all in memory anyway, and can save it.
 *
 * Each request says all there is to know and may be sent again: the key says which recording it is, also to a server
 * that has started anew, and the answer says where to go on.
 */
export class Sender {
  /** "kept" only when the server has said that it has all of it. */
  state: "sending" | "kept" | "refused" = "sending";
  private has: Answer["has"] = [0, 0];
  private fails = 0;
  private busy = false;
  private left = false;
  private timer: ReturnType<typeof setInterval>;
  private who: string;

  /** @param settled is called once, when the server has it all or never will */
  constructor(private rec: Recorder, { seed, size, players }: Who, private settled: () => void = () => {}) {
    // not randomUUID: a page opened over http from another machine does not have it
    const key = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
    this.who = String(new URLSearchParams([["key", key], ["seed", String(seed)], ["size", size], ...players.map((p) => ["player", p])]));
    this.timer = setInterval(() => void this.flush(), PAUSE);
    void this.flush();
  }

  /** Sends what is new. */
  async flush(): Promise<void> {
    if (this.busy || this.state !== "sending") return;
    this.busy = true;
    try {
      while (this.state === "sending") {
        const p = this.piece(PIECE), [a, b] = this.has;
        if (!p.body.length && !p.last) break;
        await this.post(p);
        if (this.state === "sending" && this.has[0] + this.has[1] <= a + b) throw new Error("it got no further");
        this.fails = 0;
      }
    } catch (e) {
      if ((e as { refused?: boolean }).refused || ++this.fails >= TRIES) this.settle("refused");
    } finally { this.busy = false; }
  }

  /** The page is going away: one last request of up to `most` bytes, that the browser finishes on its own. Gives back how many it took. */
  leave(most = LAST): number {
    if (this.state !== "sending" || this.left) return 0;
    this.left = true;
    const p = this.piece(most, true);
    void this.post(p, true).catch(() => {});
    return p.body.length;
  }

  private settle(state: "kept" | "refused"): void {
    if (this.state !== "sending") return;
    this.state = state;
    clearInterval(this.timer);
    this.settled();
  }
  private piece(most: number, leaving = false) {
    const { log, drawing, done } = this.rec, [a, b] = this.has, l = log.from(a, most), d = drawing.from(b, most - l.length);
    const last = leaving || (done && a + l.length === log.size && b + d.length === drawing.size), body = new Uint8Array(l.length + d.length);
    body.set(l); body.set(d, l.length);
    return { url: `/api/recording?${this.who}&log=${a}&drawing=${b}&length=${l.length}${last ? "&last=1" : ""}`, body, last };
  }
  private async post({ url, body }: { url: string; body: Uint8Array<ArrayBuffer> }, keepalive = false): Promise<void> {
    const r = await fetch(url, { method: "POST", keepalive, body, signal: keepalive ? null : AbortSignal.timeout(30_000) });
    // 409: it has less than we thought, and says how much. Any other 4xx: asking again would not help
    if (!r.ok && r.status !== 409) throw Object.assign(new Error(`HTTP ${r.status}`), { refused: r.status < 500 });
    const { has: [a, b], done } = (await r.json()) as Answer, { rec } = this;
    if (a > rec.log.size || b > rec.drawing.size) throw Object.assign(new Error("somebody else wrote to it"), { refused: true }); // it would wait for good
    this.has = [a, b];
    if (done) this.settle(rec.done && a === rec.log.size && b === rec.drawing.size ? "kept" : "refused");
  }
}
