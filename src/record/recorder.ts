import type { Outcome } from "../llm/commander.ts";
import type { TurnInfo, Unread } from "../llm/schema.ts";
import { DEFS, type DefId, type UnitDef } from "../sim/defs.ts";
import type { Happening, Sim, Unit } from "../sim/sim.ts";
import { Trail } from "./bytes.ts";
import { DrawingWriter, EVERY, FORMAT } from "./drawing.ts";
import type { Fate, Line, MatchInfo, TypeInfo } from "./log.ts";

type Entry<L = Line> = L extends Line ? Omit<L, "tick"> : never;
const r1 = (v: number) => Math.round(v * 10) / 10, r3 = (v: number) => Math.round(v * 1000) / 1000;
const TYPES = Object.fromEntries(Object.values(DEFS).map((d): [DefId, TypeInfo] => [d.id, {
  name: d.name, cls: d.cls, level: d.level, from: d.from, metal: d.metal, energy: d.energy, work: d.work, hp: d.hp,
  size: d.size, radius: d.radius, height: d.height, speed: d.speed, vision: d.vision, radar: d.radar, range: d.weapon?.range,
}])) as Record<DefId, TypeInfo>;
const thing = (u: { id: number; def: UnitDef; owner: number }) => ({ id: u.id, type: u.def.id, side: u.owner });
const at = (u: { x: number; z: number }) => ({ x: r1(u.x), z: r1(u.z) });
const within = (f: Unit) => f.making && { making: { type: f.making.def, built: r3(f.making.progress) } };

/** What a person has before them. */
export interface View { selected: ReadonlySet<number>; cam: { x: number; z: number; dist: number }; viewer: number; paused: boolean; speed: number }

/**
 * Writes a match down while it is played: `log` is a log.jsonl (see `log.ts`) and `drawing` a drawing.bin (see
 * `drawing.ts`). Both only grow, so whoever keeps them can take what is new at any time. It only reads the match,
 * and never asks `sim.nav` or `sim.rng`, which would change it.
 */
export class Recorder {
  readonly log = new Trail();
  readonly drawing = new Trail();
  ended = false;
  private pen: DrawingWriter;
  private text = new TextEncoder();
  private from: number;
  private briefed = new Set<number>();
  /** the report each model is thinking about, and the answer it has given that is not carried out yet, by side */
  private asked = new Map<number, number>();
  private open = new Map<number, number>();
  /** who did not take an order of the answer now being carried out, by the place of the order */
  private missed = new Map<number, number[]>();
  private decided = false;
  private view: { selected: Set<number>; x: number; z: number; dist: number; viewer: number; paused: boolean; speed: number; at: number } | undefined;

  /** @param clock real time in ms */
  constructor(private sim: Sim, info: MatchInfo, private clock: () => number = () => performance.now()) {
    this.from = clock();
    this.write({ e: "match", format: FORMAT, started: new Date().toISOString(), ...info, types: TYPES });
    for (const u of sim.units) this.write({ e: "started", ...thing(u), ...at(u), built: r3(u.progress) });
    this.pen = new DrawingWriter(sim, this.drawing);
    this.pen.sample();
    sim.watch = (h) => this.happened(h);
  }

  /** Nothing more will come: the match has ended and no model is still thinking. */
  get done(): boolean { return this.ended && !this.asked.size; }
  private get ms(): number { return Math.round(this.clock() - this.from); }
  private write(l: Entry): void { this.log.add(this.text.encode(`${JSON.stringify({ tick: this.sim.tick, ...l })}\n`)); }

  // -------------------------------------------------------------------- match

  private happened(h: Happening): void {
    switch (h.e) {
      case "command": {
        const { player: side, cmd, answer, took, from } = h;
        if (from && took && "units" in cmd) this.missed.set(from.order, [...(this.missed.get(from.order) ?? []), ...cmd.units.filter((id) => !took.includes(id))]);
        return this.write({ e: "command", side, cmd, ...(answer !== null && { refused: answer }), ...(took && { took }), ...(from && { from }) });
      }
      case "started": return this.write({ e: "started", ...thing(h.u), ...at(h.u), built: r3(h.u.progress) });
      case "making": return this.write({ e: "making", factory: h.f.id, type: h.f.making!.def, side: h.f.owner });
      case "finished": return this.write({ e: "finished", ...thing(h.u), ...at(h.u), ...(h.f && { factory: h.f.id }) });
      case "upgraded": return this.write({ e: "upgraded", ...thing(h.u), was: h.was.id });
      case "calledOff": return this.write({ e: "calledOff", factory: h.f.id, type: h.def.id, side: h.f.owner, built: r3(h.progress), metal: r1(h.metal), energy: r1(h.energy) });
      case "lost": return this.write({ e: "lost", ...thing(h.u), ...at(h.u), built: r3(h.u.progress), ...(h.by && { by: thing(h.by) }), ...(h.blast && { blast: true }), ...within(h.u) });
      case "fell": return this.write({ e: "fell", ...thing(h.u), ...at(h.u), built: r3(h.u.progress), ...within(h.u) });
      case "saw": return this.write({ e: "saw", by: h.player, ...thing(h.g), ...at(h.g), ...(h.was && { was: h.was.id }) });
      case "foundGone": return this.write({ e: "foundGone", by: h.player, ...thing(h.g) });
      case "fired": return this.pen.fired(h.p, h.at);
    }
  }

  /** Call after every step of the match, before `sim.fx` is emptied. Also when it has been decided: it goes on until the last screen. */
  note(): void {
    const { sim } = this;
    if (this.ended) return;
    this.pen.events();
    if (sim.tick % EVERY === 0) this.pen.sample();
    if (sim.tick % 10 === 0) this.write({ e: "economy", sides: sim.players.map((p) => ({
      metal: r1(p.metal), energy: r1(p.energy), metalRoom: p.capM, energyRoom: p.capE, metalIn: r1(p.incM), energyIn: r1(p.incE),
      metalWanted: r1(p.useM), energyWanted: r1(p.useE), eff: r3(p.eff), fromWrecks: r1(p.wreckM), stats: this.stats(p.id),
    })) });
    if (sim.over && !this.decided) { this.decided = true; this.write({ e: "over", winner: sim.over.winner }); }
  }
  private stats(side: number) { const { built, lost, killed, metalMade, metalKilled } = this.sim.players[side]!.stats; return { built, lost, killed, metalMade: r1(metalMade), metalKilled: r1(metalKilled) }; }

  /** The match is over, or somebody left it. What a model is still thinking about can be added yet. */
  end(how: Extract<Line, { e: "end" }>["how"]): void {
    const { sim } = this;
    if (this.ended) return;
    this.pen.events(true);
    if (sim.tick % EVERY) this.pen.sample();
    for (const [side, turn] of this.open) this.write({ e: "unused", side, turn, why: "the match ended first" });
    this.open.clear();
    this.write({ e: "end", ms: this.ms, how, ...(sim.over && { winner: sim.over.winner }), stats: sim.players.map((p) => this.stats(p.id)) });
    this.ended = true;
    sim.watch = null;
  }
  /** Nobody waits for the models any more. */
  close(): void {
    this.end("left");
    for (const [side, turn] of this.asked) this.write({ e: "failed", side, turn, why: "the match was closed before it answered" });
    this.asked.clear();
  }

  // ------------------------------------------------------------------- models

  /** What a model starts with. It is the same for the whole match, also in a new conversation. */
  brief(side: number, text: string): void { if (!this.briefed.has(side)) { this.briefed.add(side); this.write({ e: "brief", side, text }); } }
  report(side: number, turn: number, text: string): void { this.asked.set(side, turn); this.write({ e: "report", side, turn, text }); }
  conversation(side: number, turn: number, why: string): void { this.write({ e: "conversation", side, turn, why }); }
  answer(side: number, turn: number, { text, ms, inTokens, outTokens, costUsd, fresh }: TurnInfo): void {
    if (this.asked.get(side) !== turn) return; // closed
    this.asked.delete(side);
    if (fresh) this.conversation(side, turn, fresh);
    this.write({ e: "answer", side, turn, text, ms, inTokens, outTokens, costUsd });
    if (this.ended) this.write({ e: "unused", side, turn, why: "the match ended first" }); else this.open.set(side, turn);
  }
  /** @param turn none when it did not even get a report */
  failed(side: number, turn: number | undefined, why: string, { fresh, ...info }: Partial<TurnInfo> = {}): void {
    if (turn === undefined ? this.ended : this.asked.get(side) !== turn) return;
    this.asked.delete(side);
    if (fresh && turn !== undefined) this.conversation(side, turn, fresh);
    this.write({ e: "failed", side, turn, why, ...info });
  }
  /** An answer has been carried out. `unread`: the orders in it that could not be read. */
  orders(side: number, turn: number, outcomes: Outcome[], unread: Unread[]): void {
    const all: Fate[] = outcomes.map((o, i) => {
      const ids = this.missed.get(i), why = ids && [o.why, `not taken by ${ids.map((id) => `#${id}`).join(", ")}`].filter(Boolean).join("; ");
      return why && o.got !== "refused" ? { ...o, got: "part", why } : o;
    });
    for (const { at, order, why } of unread) all.splice(at, 0, { order, got: "unreadable", why }); // in rising order, so each lands where it stood
    this.missed.clear();
    this.open.delete(side);
    this.write({ e: "orders", side, turn, orders: all });
  }
  /** Somebody says something to a model. */
  said(to: number, text: string): void { if (!this.ended) this.write({ e: "said", to, text }); }

  // ------------------------------------------------------------------- person

  /** Call in every frame. Only what has changed is written, and the camera no more than once a second. */
  look({ selected, cam, viewer, paused, speed }: View): void {
    if (this.ended) return;
    const { ms } = this, first = !this.view, v = (this.view ??= { selected: new Set(), x: NaN, z: NaN, dist: NaN, viewer: NaN, paused: false, speed: 1, at: -Infinity });
    let same = v.selected.size === selected.size;
    if (same) for (const id of selected) if (!v.selected.has(id)) { same = false; break; }
    if (!same) { v.selected = new Set(selected); this.write({ e: "selected", ms, units: [...selected] }); }
    if (viewer !== v.viewer) { v.viewer = viewer; this.write({ e: "eyes", ms, viewer }); }
    if (paused !== v.paused) { v.paused = paused; this.write({ e: "paused", ms, on: paused }); }
    if (speed !== v.speed || first) { v.speed = speed; this.write({ e: "speed", ms, speed }); }
    const x = Math.round(cam.x), z = Math.round(cam.z), dist = Math.round(cam.dist);
    if ((x !== v.x || z !== v.z || dist !== v.dist) && ms - v.at >= 1000) { Object.assign(v, { x, z, dist, at: ms }); this.write({ e: "camera", ms, x, z, dist }); }
  }
}
