/** What the list of matches says of one recording. Read in pieces, so that a server can do other things between them. */
import { inOrder, sound, type Contestant, type Line } from "./log.ts";

export interface Glance {
  started?: string; seed?: number; /** of the map, as the log has it, also when this game does not have it */ size?: string; players: Pick<Contestant, "name" | "who" | "level" | "model">[];
  /** in ticks */ length: number; /** none: the log has no end */ how?: Extract<Line, { e: "end" }>["how"]; winner?: number;
  /** none: no model had one */ cost: number | null;
}

/** Only the few lines that matter are parsed: a long match has tens of thousands. */
export class Glancer {
  private rest = "";
  private broken = false;
  private fits = inOrder();
  readonly seen: Glance = { players: [], length: 0, cost: null };

  add(text: string): void {
    const all = this.rest + text;
    let from = 0;
    for (let to; !this.broken && (to = all.indexOf("\n", from)) >= 0; from = to + 1) this.line(all.slice(from, to));
    this.rest = this.broken ? "" : all.slice(from);
  }
  /** Nothing when it was no log of a match. */
  done(): Glance | null {
    if (!this.broken && this.rest) this.line(this.rest);
    this.rest = "";
    return this.seen.players.length ? this.seen : null;
  }

  private line(text: string): void {
    const { seen } = this, m = /^\{"tick":(\d+),"e":"(\w+)"/.exec(text.slice(0, 60));
    if (!m) { if (text) this.broken = true; return; }
    const [, tick, e] = m;
    if (!text.endsWith("}") || !this.fits(Number(tick), e!)) { this.broken = true; return; } // cut off in the middle, or not of this match
    if (seen.how === undefined) seen.length = Math.max(seen.length, Number(tick));
    if (!/^(match|answer|failed|over|end)$/.test(e!)) return;
    try {
      const l: unknown = JSON.parse(text);
      if (!sound(l)) { this.broken = true; return; }
      if (l.e === "match") Object.assign(seen, { started: l.started, seed: l.seed, size: l.size, players: l.players.map(({ name, who, level, model }) => ({ name, who, level, model })) });
      else if (l.e === "over") seen.winner = l.winner;
      else if (l.e === "end") Object.assign(seen, { how: l.how, length: l.tick, winner: l.winner ?? seen.winner });
      else if ((l.e === "answer" || l.e === "failed") && typeof l.costUsd === "number") seen.cost = (seen.cost ?? 0) + l.costUsd;
    } catch { this.broken = true; }
  }
}
export function glance(text: string): Glance | null { const g = new Glancer(); g.add(text); return g.done(); }
