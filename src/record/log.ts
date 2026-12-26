/**
 * log.jsonl: what happened in a match, one JSON object per line, in the order it happened. The first line is the
 * match itself, and `end` tells who won. After `end` come only answers that a model was still thinking about, and their
 * tick can be later than the match got to.
 *
 * `tick` is a tenth of a second of the match. What is ordered at a tick is ordered after that step and before the next.
 * An answer has the tick when it came: a tick per 100 ms after its report, but for pauses and other speeds in the browser.
 */
import { BARE, OUTSETS, SIZES, USUAL, isOutset, isSize, type DefId, type OutsetName, type Size, type SizeName, type UnitDef } from "../sim/defs.ts";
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
  | { e: "match"; format: number; /** when it began */ started: string; /** of the map. None: the usual one, as in logs from before there was a choice. One this game does not have is refused by `sizeOf` */ size?: string; /** what the sides had at the start. None: only their commanders */ outset?: string; types: Record<DefId, TypeInfo> } & MatchInfo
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
  | { e: "started"; x: number; z: number; /** how far it is built. 1 for what was there from the start */ built: number } & Thing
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

type Is = (v: unknown) => boolean;
const text: Is = (v) => typeof v === "string", num: Is = (v) => Number.isFinite(v), side: Is = (v) => v === 0 || v === 1, plain: Is = (v) => typeof v !== "object";
const maybe = (is: Is): Is => (v) => v === undefined || is(v), oneOf = (...of: unknown[]): Is => (v) => of.includes(v), all = (is: Is, n?: number): Is => (v) => Array.isArray(v) && (n === undefined || v.length === n) && v.every((i) => is(i));
const has = (shape: Record<string, Is>): Is => { const of = Object.entries(shape); return (v) => typeof v === "object" && v !== null && of.every(([k, is]) => is((v as Record<string, unknown>)[k])); };
/** Each value in it, whatever its name. */
const each = (is: Is): Is => (v) => has({})(v) && Object.values(v as object).every((i) => is(i));

const spot = { x: num, z: num }, thing = { id: num, type: text, side }, turn = { side, turn: num }, making = maybe(has({ type: text, built: num })), stats = has({ built: num, lost: num, killed: num, metalMade: num, metalKilled: num });
/** `known`: a number that may not have been given. `id`: one that was, but was too large for a number, as when a model writes 309 digits, or was none. JSON has all of these as null. */
const known: Is = (v) => v == null || num(v), id: Is = (v) => v === null || num(v), took = { text: maybe(text), ms: known, inTokens: known, outTokens: known }, winner = oneOf(-1, 0, 1), build = has({ def: text, ...spot }), target = has({ target: id }), place = has(spot);
const order: Is = (v) => has({ t: text })(v) && ((v as { t: string }).t === "build" ? build : "target" in (v as object) ? target : place)(v);
const ORDERS: Record<string, Is> = { order: has({ units: all(num), order }), stop: has({ units: all(num) }), produce: has({ factory: id, def: text, count: num }), repeat: has({ factory: num, on: oneOf(true, false) }), rally: has({ factory: num, ...spot }) };
const of = (all: Record<string, Is>, kind: string): Is | undefined => (Object.hasOwn(all, kind) ? all[kind] : undefined);
/** What each kind of line must have. Only what the page of recorded matches needs, as the first recordings knew less of a type, and later ones can have more kinds. */
const NEEDS: Record<string, Is> = {
  match: has({ started: text, version: text, seed: id, size: maybe(text), outset: maybe(text), types: each(has({ name: maybe(text), metal: maybe(num) })), players: all(has({ name: text, who: oneOf("person", "script", "model"), level: maybe(text), model: maybe(text), effort: maybe(text), gap: known, style: maybe(text) }), 2) }),
  command: has({ side, cmd: (v) => has({ c: text })(v) && !!of(ORDERS, (v as { c: string }).c)?.(v), refused: maybe(text), took: maybe(all(num)), from: maybe(has({ turn: num, order: num })) }),
  brief: has({ side, text }), said: has({ to: side, text }), conversation: has({ ...turn, why: text }), report: has({ ...turn, text }), unused: has({ ...turn, why: text }), answer: has({ ...turn, ...took, text }), failed: has({ side, turn: maybe(num), why: text, ...took }),
  orders: has({ ...turn, orders: all((v) => has({ got: oneOf("taken", "part", "refused", "too many", "unreadable"), why: maybe(text) })(v) && ((v as Fate).got === "unreadable" || each(plain)((v as Fate).order))) }),
  started: has({ ...thing, ...spot, built: num }), making: has({ factory: num, type: text, side }), finished: has({ ...thing, ...spot, factory: maybe(num) }), upgraded: has(thing), calledOff: has({ factory: num, type: text, side, built: num, metal: num, energy: num }),
  lost: has({ ...thing, ...spot, built: num, by: maybe(has(thing)), blast: oneOf(undefined, true), making }), fell: has({ ...thing, ...spot, built: num, making }), saw: has({ ...thing, ...spot, by: side }), foundGone: has({ ...thing, by: side }),
  camera: has(spot), economy: has({ sides: all(has({ energyIn: num, stats, ...Object.fromEntries(["metal", "energy", "metalRoom", "energyRoom", "metalIn", "metalWanted", "energyWanted", "eff", "fromWrecks"].map((k) => [k, maybe(num)])) }), 2) }), over: has({ winner }), end: has({ how: oneOf("over", "left", "limit"), winner: maybe(winner), stats: all(stats, 2) }),
};
const line = has({ tick: num, e: text });
/** Is it a line with all that its kind must have? */
export const sound = (v: unknown): v is Line => line(v) && (of(NEEDS, (v as Line).e)?.(v) ?? true);

/** The size of the map a match was played on. Throws when this game does not have it: on another land every place would be wrong. */
export function sizeOf({ size = USUAL }: { size?: string }): Size {
  if (!isSize(size)) throw new Error(notOurs(size));
  return SIZES[size];
}
/** Why a match on such a map cannot be read. */
export const notOurs = (size: string): string => `the map has the size “${size.slice(0, 30)}”, which this version of the game does not have`;
/** What the sides began with. Throws when this game does not have it: played again, the match would go another way. To read it nobody needs to know. */
export function outsetOf({ outset = BARE }: { outset?: string }): OutsetName {
  if (!isOutset(outset)) throw new Error(`the sides began with “${outset.slice(0, 30)}”, which this version of the game does not have`);
  return outset;
}
/** The same for whoever reads about the match, or nothing when it was only the commanders. */
export const outsetCalled = (outset: string = BARE): string => (outset === BARE ? "" : `began with a ${isOutset(outset) ? OUTSETS[outset].called.toLowerCase() : outset.slice(0, 30)}`);
/** "map 7", or "map 7 (large)": the same number is another land in another size. */
export const mapCalled = (seed: number | null | undefined, size: string = USUAL): string => `map ${seed ?? "not known"}${size === USUAL ? "" : ` (${isSize(size) ? SIZES[size].called.toLowerCase() : size.slice(0, 30)})`}`;
/** The same in the name of a folder or a file: "map7", or "map7-large". */
export const mapTag = (seed: number, size: SizeName): string => `map${Math.trunc(seed)}${size === USUAL ? "" : `-${size}`}`;

/** Ticks from one `economy` to the next. */
const EVERY = 10;
/** Asked of each line in turn: can it come after those before it? The match is first, and time goes on, but not past the next `economy`. After the end an answer has a time of its own. */
export function inOrder(): (tick: number, e: string) => boolean {
  let first = true, ended = false, last = 0, noted = Infinity;
  return (tick, e) => {
    if ((e === "match") !== first || !(ended || (tick >= last && tick <= noted + EVERY))) return false;
    first = false; last = tick; ended ||= e === "end";
    if (e === "economy") noted = tick;
    return true;
  };
}

/** The lines of a log, up to the first that is not whole or not sound. `whole`: it is all there, up to the end of the match. */
export function readLog(text: string): { lines: Line[]; whole: boolean } {
  const lines: Line[] = [], fits = inOrder();
  let cut = false;
  for (const l of text.split("\n")) {
    if (!l) continue;
    let v: unknown;
    try { v = JSON.parse(l); } catch { /* half a line, or no log at all */ }
    if (!sound(v) || !fits(v.tick, v.e)) { cut = true; break; }
    lines.push(v);
  }
  return { lines, whole: !cut && lines.some((l) => l.e === "end") };
}
