/**
 * log.jsonl: what happened in a match, one JSON object per line, in the order it happened. The first line is the
 * match itself, and `end` tells who won. After `end` come only answers that a model was still thinking about, and their
 * tick can be later than the match got to.
 *
 * `tick` is a tenth of a second of the match. What is ordered at a tick is ordered after that step and before the next.
 * An answer has the tick when it came: a tick per 100 ms after its report, but for pauses and other speeds in the browser.
 */
import type { DefId, UnitDef } from "../sim/defs.ts";
import type { Command, From, Player } from "../sim/sim.ts";
import type { Outcome } from "../llm/commander.ts";
import type { TurnInfo } from "../llm/schema.ts";

export interface Contestant {
  name: string; who: "person" | "script" | "model";
  /** how much its metal and energy income is multiplied by */ incomeMul: number;
  /** strength of the script */ level?: string;
  model?: string; effort?: string; /** least number of game seconds from one report to the next */ gap?: number; /** how it was told to play */ style?: string;
}
/** All there is to know of a type, as it was when the match was played: a log from before a field was added does not have it. */
export type TypeInfo = UnitDef;
export interface MatchInfo {
  /** the commit of the code that played it, with `-dirty` when a file of it had been changed or was not in git, or "unknown". Packages are not looked at */ version: string;
  seed: number; /** does the match stand still while a model thinks? */ wait: boolean;
  players: Contestant[];
}

interface Thing { id: number; type: DefId; side: number }
export interface Economy {
  metal: number; energy: number; /** what there is room for */ metalRoom: number; energyRoom: number;
  metalIn: number; energyIn: number; metalWanted: number; energyWanted: number; /** 1: all that is wanted is there */ eff: number;
  /** the part of `metalIn` that comes out of wrecks */ fromWrecks: number;
  stats: Player["stats"];
}
type Entry =
  | { e: "match"; format: number; /** when it began */ started: string; types: Record<DefId, TypeInfo> } & MatchInfo
  // orders, from anyone. `refused`: why. `took`: who has the order, when that is not all of them. `from`: the turn of a model, and the place of the order in its answer
  | { e: "command"; side: number; cmd: Command; refused?: string; took?: number[]; from?: From }
  // a model
  | { e: "brief"; side: number; text: string }
  | { e: "conversation"; side: number; turn: number; /** why this turn begins a new one */ why: string }
  | { e: "report"; side: number; turn: number; text: string }
  | { e: "answer"; side: number; turn: number } & Omit<TurnInfo, "fresh">
  | { e: "failed"; side: number; /** none: it got no report */ turn?: number; why: string } & Omit<Partial<TurnInfo>, "fresh">
  | { e: "orders"; side: number; turn: number; orders: Fate[] }
  | { e: "unused"; side: number; turn: number; why: string }
  | { e: "said"; to: number; text: string }
  // a person. `ms` is real time since the start, which goes on in a pause
  | { e: "selected"; ms: number; units: number[] }
  | { e: "camera"; ms: number; x: number; z: number; dist: number }
  | { e: "eyes"; ms: number; /** the side, -1 for all, or -2 for both with their fog */ viewer: number }
  | { e: "paused"; ms: number; on: boolean }
  | { e: "speed"; ms: number; speed: number }
  // units and buildings. What stands on the map: all `started`, and all `finished` with a factory, but for those `lost` or `fell`
  | { e: "started"; x: number; z: number; /** how far it is built. 1 for a commander */ built: number } & Thing
  | { e: "making"; factory: number; type: DefId; side: number }
  | { e: "finished"; x: number; z: number; factory?: number } & Thing
  | { e: "upgraded"; was: DefId } & Thing
  | { e: "calledOff"; factory: number; type: DefId; side: number; built: number; /** what came back */ metal: number; energy: number }
  // `by`: who fired, or with `blast` what blew up. `making`: what was lost in a factory with it
  | { e: "lost"; x: number; z: number; built: number; by?: Thing; blast?: true; making?: { type: DefId; built: number } } & Thing
  | { e: "fell"; x: number; z: number; built: number; making?: { type: DefId; built: number } } & Thing
  // what a side knows of the enemy's buildings
  | { e: "saw"; by: number; x: number; z: number; /** it had been seen before it was upgraded */ was?: DefId } & Thing
  | { e: "foundGone"; by: number } & Thing
  | { e: "economy"; sides: Economy[] }
  | { e: "over"; winner: number }
  | { e: "end"; ms: number; /** the match was decided, somebody left it, or it had come as far as it was to go */ how: "over" | "left" | "limit"; /** -1: nobody */ winner?: number; stats: Player["stats"][] };
export type Line = { tick: number } & Entry;
/** What became of an order in an answer. `why` can also stand with one that was "taken": then it is only a remark. One that cannot be read is given as the model wrote it. */
export type Fate = Outcome | { order: unknown; got: "unreadable"; why: string };

/** The lines of a log, as far as they can be read. `whole`: it is all there, up to the end of the match. */
export function readLog(text: string): { lines: Line[]; whole: boolean } {
  const lines: Line[] = [];
  let cut = false;
  for (const l of text.split("\n")) {
    if (!l) continue;
    let line: Line | null = null;
    try { line = JSON.parse(l) as Line; } catch { /* half a line, or no log at all */ }
    if (typeof line?.e !== "string") { cut = true; break; }
    lines.push(line);
  }
  return { lines, whole: !cut && lines.some((l) => l.e === "end") };
}
