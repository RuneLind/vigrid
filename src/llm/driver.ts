import type { Sim } from "../sim/sim.ts";
import { buildBrief } from "./brief.ts";
import { LlmCommander } from "./commander.ts";
import type { Recorder } from "../record/recorder.ts";
import type { TurnInfo, TurnResult } from "./schema.ts";

export interface LlmConfig { model: string; effort: string; style: string; /** game seconds between reports, at least */ gap: number; /** the match stands still while the model thinks */ wait: boolean }
export interface LogLine { kind: "say" | "plan" | "me" | "error"; text: string; at: number }

const MAX_TURNS = 1500; // a forgotten tab must not talk to the model all night. At a second per turn this is 25 minutes of match
const MIN_TICKS_WAITING = 10; // with the clock stopped only the pause moves the match, so it cannot be 0

async function api<T>(path: string, body: unknown): Promise<T> {
  const r = await fetch(`/api/llm/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = (await r.json()) as T & { error?: string; turn?: Partial<TurnInfo> };
  if (!r.ok) throw Object.assign(new Error(d.error ?? `HTTP ${r.status}`), { status: r.status, turn: d.turn });
  return d;
}

/** Runs the ask-and-obey loop for one LLM side while the match goes on. */
export class LlmDriver {
  readonly brain: LlmCommander;
  readonly log: LogLine[] = [];
  busySince = 0;
  turns = 0;
  avgMs = 0;
  cost = 0;
  error = "";
  /** the last report to the model, word for word: all it knows of the match */
  report = "";
  private id: string | null = null;
  private nextAt = 5;
  private ready: TurnResult | null = null;
  private closed = false;
  private fails = 0;
  /** has it had a conversation that is gone? */
  private again = false;

  constructor(private sim: Sim, readonly side: number, readonly cfg: LlmConfig, private rec: Recorder | null = null) { this.brain = new LlmCommander(sim, side); }

  get busy(): boolean { return this.busySince > 0; }
  get status(): string {
    if (this.error) return this.error;
    if (this.busy) return `thinking ${((performance.now() - this.busySince) / 1000).toFixed(1)} s`;
    if (this.turns >= MAX_TURNS) return "turn limit reached";
    return `next report in ${Math.max(0, Math.ceil((this.nextAt - this.sim.tick) / 10))} s`;
  }

  hear(text: string): void { this.rec?.said(this.side, text.slice(0, 300)); this.brain.inbox.push(text.slice(0, 300)); this.log.push({ kind: "me", text, at: this.sim.time }); }

  /** Called before every sim step, so orders always land on a tick. */
  tick(): void {
    if (this.closed || this.sim.over) return;
    if (this.ready) {
      const { reply: r, unread } = this.ready;
      this.ready = null;
      this.brain.execute(r, unread);
      this.rec?.orders(this.side, this.brain.turn, this.brain.outcomes, unread);
      if (r.plan) this.log.push({ kind: "plan", text: r.plan, at: this.sim.time });
      if (r.say) this.log.push({ kind: "say", text: r.say.slice(0, 300), at: this.sim.time });
      if (this.log.length > 120) this.log.splice(0, 40);
      return; // the match must move a step, or the next report shows the factories as they were before these orders
    }
    if (!this.busy && this.sim.tick >= this.nextAt && this.turns < MAX_TURNS) void this.ask();
  }

  private async ask(): Promise<void> {
    this.busySince = performance.now();
    this.nextAt = this.sim.tick + Math.max(this.cfg.gap * 10, this.cfg.wait ? MIN_TICKS_WAITING : 0);
    let turn: number | undefined;
    try {
      const fresh = this.again && !this.id;
      if (!this.id) {
        const system = buildBrief(this.sim, this.side, this.cfg.style);
        this.rec?.brief(this.side, system);
        this.id = (await api<{ id: string }>("open", { model: this.cfg.model, effort: this.cfg.effort, system })).id;
      }
      if (this.closed || this.sim.over) { // while it opened: there is nothing left to ask about
        void api("close", { id: this.id }).catch(() => {});
        this.id = null;
        return;
      }
      this.report = this.brain.report();
      turn = this.brain.turn;
      if (fresh) this.rec?.conversation(this.side, turn, "the server had closed the last one");
      this.rec?.report(this.side, turn, this.report);
      const r = await api<TurnResult>("turn", { id: this.id, report: this.report });
      this.rec?.answer(this.side, turn, r);
      this.turns++;
      this.avgMs += (r.ms - this.avgMs) / Math.min(this.turns, 10);
      this.cost += r.costUsd ?? 0;
      this.error = "";
      this.fails = 0;
      this.ready = r;
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e);
      if ((e as { status?: number }).status === 410) { this.id = null; this.again = true; } // the server restarted or timed us out
      this.rec?.failed(this.side, turn, text, (e as { turn?: Partial<TurnInfo> }).turn);
      this.brain.fail(`your last answer was not usable (${text.slice(0, 120)})`);
      if (++this.fails > 1) { this.error = "no contact"; if (this.fails === 2) this.log.push({ kind: "error", text, at: this.sim.time }); }
      this.nextAt = this.sim.tick + Math.min(300, 20 * this.fails);
    } finally {
      this.busySince = 0;
    }
  }

  close(): void {
    this.closed = true;
    if (this.id) void fetch("/api/llm/close", { method: "POST", keepalive: true, headers: { "content-type": "application/json" }, body: JSON.stringify({ id: this.id }) }).catch(() => {});
  }
}
