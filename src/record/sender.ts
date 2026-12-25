import type { Recorder } from "./recorder.ts";

/** ms from one piece to the next */
const PAUSE = 5000;
/** Bytes in one piece, and in the last one of a page that is closing: the browser sends no more than 64 KB for it. */
const PIECE = 1 << 20, LAST = 60_000;
/** Failures in a row until it gives up. */
const TRIES = 5;

/**
 * Sends a recording to the server while it grows. Nothing here can disturb the match: a server that is gone is tried
 * again a few times, and one that refuses is left alone. The page has it all in memory anyway, and can save it.
 */
export class Sender {
  state: "sending" | "kept" | "refused" = "sending";
  private id = "";
  /** what the server has of the log and of the drawing */
  private has: [number, number] = [0, 0];
  private fails = 0;
  private busy = false;
  private timer: ReturnType<typeof setInterval>;

  /** @param settled is called once, when the server has it all or never will */
  constructor(private rec: Recorder, private open: { seed: number; players: string[] }, private settled: () => void = () => {}) {
    this.timer = setInterval(() => void this.flush(), PAUSE);
    void this.flush();
  }

  /** Sends what is new. */
  async flush(): Promise<void> {
    if (this.busy || this.state !== "sending") return;
    this.busy = true;
    try {
      if (!this.id) this.id = ((await (await this.post("open", JSON.stringify(this.open))).json()) as { id: string }).id;
      for (let more = true; more && this.state === "sending"; ) {
        const { url, body, to, last } = this.piece(PIECE);
        if (!body.length && !last) break;
        await this.post(url, body);
        this.has = to; this.fails = 0;
        if (last) this.settle("kept");
        more = to[0] < this.rec.log.size || to[1] < this.rec.drawing.size || this.rec.done;
      }
    } catch (e) {
      if ((e as { refused?: boolean }).refused || ++this.fails >= TRIES) this.settle("refused");
    } finally { this.busy = false; }
  }

  /** The page is going away: one last request, that the browser finishes on its own. What the server already has it leaves out by itself. */
  leave(): void {
    if (this.state !== "sending" || !this.id) return this.settle("refused");
    const { url, body } = this.piece(LAST, true);
    void this.post(url, body, true).catch(() => {});
    this.settle("kept");
  }

  private settle(state: "kept" | "refused"): void {
    if (this.state !== "sending") return;
    this.state = state;
    clearInterval(this.timer);
    this.settled();
  }
  private piece(most: number, leaving = false) {
    const { log, drawing, done } = this.rec, [a, b] = this.has, l = log.from(a, most), d = drawing.from(b, most - l.length), to: [number, number] = [a + l.length, b + d.length];
    const last = leaving || (done && to[0] === log.size && to[1] === drawing.size), body = new Uint8Array(l.length + d.length);
    body.set(l); body.set(d, l.length);
    return { url: `add?id=${this.id}&log=${a}&drawing=${b}&length=${l.length}${last ? "&last=1" : ""}`, body, to, last };
  }
  private async post(path: string, body: string | Uint8Array<ArrayBuffer>, keepalive = false): Promise<Response> {
    const r = await fetch(`/api/recording/${path}`, { method: "POST", keepalive, body, signal: keepalive ? null : AbortSignal.timeout(30_000) });
    // 4xx: asking again would not help
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { refused: r.status < 500 });
    return r;
  }
}
