import type { Recorder } from "./recorder.ts";
import { LAST, Sender, type Who } from "./sender.ts";

interface Kept { rec: Recorder; seed: number; sender: Sender | null }

/** The recordings of this page: the last one can be saved until the server has all of it, and older ones are still sent to their end. */
export class Shelf {
  private last: Kept | undefined;
  private sending = new Set<Sender>();
  /** @param changed is called when `offer` may be another */
  constructor(private changed: () => void) {}

  /** The next match. @param served is there a server that can keep it? */
  begin(rec: Recorder, who: Who, served: boolean): void {
    const sender: Sender | null = served ? new Sender(rec, who, () => { this.sending.delete(sender!); this.changed(); }) : null;
    if (sender) this.sending.add(sender);
    this.last = { rec, seed: who.seed, sender };
    this.changed();
  }
  /** The match is over, or somebody left it. */
  ended(): void { void this.last?.sender?.flush(); this.changed(); }
  /** The recording to save by hand: that of the last match, when it has ended and the server has not said that it has all of it. */
  get offer(): Kept | undefined { return this.last?.rec.ended && this.last.sender?.state !== "kept" ? this.last : undefined; }
  /** The page is going away. */
  leave(): void { let room = LAST; for (const s of [...this.sending].reverse()) room -= s.leave(room); }
}
