/**
 * Who beats whom: two armies of about equal price meet on open land, on each map from both sides.
 *   bun scripts/fights.ts                                  the pairs below, over all their sizes. Fails if one misses its limit
 *   bun scripts/fights.ts 4200                             the pairs below that have no sizes of their own, or have this one
 *   bun scripts/fights.ts tank+sniper:heavy_tank 3500      a pair and a size of your own, half the metal for each kind
 *   bun scripts/fights.ts "tank*2+heavy_flak*1:bomber"     2 parts of the metal for the one and 1 for the other
 *   bun scripts/fights.ts --maps 41-80                     other maps
 * The size of the armies changes who wins, so the limits are for the sum over all five, or over the sizes a pair has of its own.
 * So does the order of the kinds, because the first stands in front: tank+sniper wins 68% against heavy_tank on maps 1-40, sniper+tank 7%.
 */
import { DEFS, DEF_IDS, type DefId } from "../src/sim/defs.ts";
import { Sim } from "../src/sim/sim.ts";

const SIZES = [2800, 3500, 4200, 5600, 7000], AT_ONCE = 10, KINDS: DefId[] = DEF_IDS.filter((id) => id !== "commander");
/** How far an army's price may be from its size. Only whole units can be bought. */
const OFF = 0.15;
/** When one army is dearer than the other by more than this, both prices are shown beside the result. */
const UNEVEN = 0.05;
/** The share of the decided fights that the first of the two is to win, from and to, and the sizes that is for when `SIZES` do not fit: a giant is dear, and an army has a whole number of them. */
const LIMITS: Record<string, [from: number, to: number, sizes?: number[]]> = { "heavy_tank:tank": [0.6, 1], "bastion:heavy_tank": [0.6, 1], "tank+sniper:heavy_tank": [0.6, 1], "tank+sniper:tank": [0, 0.45],
  "heavy_fighter:fighter": [0.6, 1], "aa_tower:heavy_fighter": [0.6, 1], "fighter:heavy_bomber": [0.6, 1], "flak:heavy_bomber": [0.6, 1],
  "tank*2+heavy_flak*1:bomber*3+fighter*1": [0.6, 1], "heavy_tank*2+heavy_flak*1:tank*4+bomber*3+fighter*1": [0.6, 1], "heavy_flak:tank": [0, 0.4],
  "fenrir:heavy_tank": [0.6, 1, [3500, 7000]], "fenrir:tank+sniper": [0, 0.4, [3500, 7000]] };
export interface Tally { won: number; lost: number; even: number; /** maps without room for a battle */ skipped: number }

/** The most open stretch of land in the middle of the map, or nothing if there is none. */
function field(s: Sim): { x: number; z: number } | null {
  let best = { x: 0, z: 0 }, least = Infinity;
  for (let x = 500; x < 1550; x += 64) for (let z = 500; z < 1550; z += 64) {
    let blocked = 0;
    for (let i = -22; i <= 22; i += 2) for (let j = -9; j <= 9; j += 2) if (s.nav.blockedAt(x + i * 16, z + j * 16)) blocked++;
    if (blocked < least) { least = blocked; best = { x, z }; }
  }
  return least > 12 ? null : best;
}

/** The kinds in an army and the metal for each: an equal share, or as many parts as stand after the star. */
function shares(army: string, metal: number): { id: DefId; metal: number }[] {
  const kinds = army.split("+").map((k) => { const [id, parts = "1"] = k.split("*"); return { id: id as DefId, parts: Number(parts) }; }), all = kinds.reduce((n, k) => n + k.parts, 0);
  return kinds.map(({ id, parts }) => ({ id, metal: (metal * parts) / all }));
}
/** The units of an army, the first kind first. */
const muster = (army: string, metal: number): DefId[] => shares(army, metal).flatMap((k) => Array<DefId>(Math.round(k.metal / DEFS[k.id].metal)).fill(k.id));
const price = (army: string, metal: number): number => muster(army, metal).reduce((n, id) => n + DEFS[id].metal, 0);

/** What both armies cost at each size where one is clearly dearer than the other. */
export function uneven(pair: string, sizes: number[]): string {
  const [a, b] = pair.split(":") as [string, string], off = sizes.map((metal) => [metal, price(a, metal), price(b, metal)] as const).filter(([, x, y]) => Math.max(x, y) > Math.min(x, y) * (1 + UNEVEN));
  return off.length ? `. Not of equal price: ${off.map(([metal, x, y]) => `${x} against ${y} at ${metal}`).join(", ")}` : "";
}

/** What is left of each army when one of them is gone, or after three minutes. */
export function fight(s: Sim, armies: string[], metal: number): [number, number] | null {
  const at = field(s);
  if (!at) return null;
  const jarls = [0, 1].map((p) => s.commander(p)!); // out of the battle: they draw fire, and one that dies takes its army with it
  s.units = []; s.byId.clear();
  armies.forEach((army, p) => {
    const team = muster(army, metal), row = Math.ceil(team.length / 3), dir = p ? 1 : -1;
    const units = team.map((id, i) => {
      let x = at.x + dir * (290 + Math.floor(i / row) * 24), z = at.z + ((i % row) - (row - 1) / 2) * 22;
      if (s.nav.blockedAt(x, z)) ({ x, z } = s.nav.center(s.nav.nearestFree(x, z)));
      const u = s.spawn(id, p, x, z, 1);
      u.heading = (-dir * Math.PI) / 2;
      return u.id;
    });
    // aircraft fly past each other, and out of sight, so they go back and forth until one side is gone
    for (const t of ["attackMove", "patrol"] as const) s.issue(p, { c: "order", units: units.filter((id) => (s.get(id)!.def.cls === "air") === (t === "patrol")), order: { t, x: at.x - dir * 260, z: at.z } });
  });
  const left = (p: number) => s.units.reduce((n, u) => n + (u.owner === p && !u.dead ? u.def.metal : 0), 0);
  while (s.tick < 1800 && left(0) && left(1)) { s.step(); s.fx.length = 0; }
  if (jarls.some((c) => c.dead || c.lastHit > 0)) throw new Error(`a commander was hurt in ${armies.join(" against ")}, at ${metal} metal on map ${s.seed}: this fight says nothing`);
  return [left(0), left(1)];
}

function battles(pair: string, metal: number, from: number, to: number): Tally {
  const [a, b] = pair.split(":") as [string, string], t: Tally = { won: 0, lost: 0, even: 0, skipped: 0 };
  for (let seed = from; seed <= to; seed++) for (const flip of [false, true]) {
    const end = fight(new Sim(seed, [{ name: "A" }, { name: "B" }]), flip ? [b, a] : [a, b], metal);
    if (!end) { t.skipped++; break; }
    const [mine, theirs] = flip ? [end[1], end[0]] : end;
    if (mine && !theirs) t.won++; else if (theirs && !mine) t.lost++; else t.even++;
  }
  return t;
}

/** The sizes a pair is fought at: those asked for, or its own. */
export const sizesOf = (pair: string, { sizes, full }: { sizes: number[]; full: boolean }): number[] => (full && LIMITS[pair]?.[2]) || sizes;

/** What the command line asks for. */
export function read(args: string[]): { names: string[]; sizes: number[]; from: number; to: number; /** no size was named, so the limits hold */ full: boolean } {
  let maps = "1-40";
  const pairs: string[] = [], sizes: number[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, armies = a.split(":");
    if (a === "--maps" && /^\d+-\d+$/.test(args[i + 1] ?? "")) maps = args[++i]!;
    else if (/^\d+$/.test(a)) sizes.push(Number(a));
    else if (armies.length === 2 && armies.every((x) => x.split("+").every((k) => /^\w+(\*[1-9]\d*)?$/.test(k) && KINDS.includes(k.split("*")[0] as DefId)))) pairs.push(a);
    else throw new Error(`"${a}" is not a pair, a size or --maps from-to. A pair is two armies such as tank+sniper:heavy_tank or tank*2+sniper*1:heavy_tank, made of ${KINDS.join(" ")}`);
  }
  const [from, to] = maps.split("-").map(Number) as [number, number], full = !sizes.length, fits = (pair: string) => sizes.every((metal) => LIMITS[pair]![2]?.includes(metal) ?? true), asked = { names: pairs.length ? [...new Set(pairs)] : Object.keys(LIMITS).filter(fits), sizes: full ? SIZES : [...new Set(sizes)], from, to, full };
  if (from > to) throw new Error(`--maps ${maps} runs backwards`);
  for (const pair of asked.names) for (const metal of sizesOf(pair, asked)) for (const army of pair.split(":")) {
    const team = muster(army, metal), cost = price(army, metal);
    for (const { id, metal: share } of shares(army, metal)) if (!team.includes(id)) throw new Error(`${metal} metal buys no ${id} in ${army}: its share is ${Math.round(share)} and one costs ${DEFS[id].metal}`);
    if (Math.abs(cost - metal) > metal * OFF) throw new Error(`${army} costs ${cost} at ${metal} metal, so the armies would not be of equal price. Name a size that fits`);
  }
  return asked;
}

/** How a pair did against its limit, in words. With fewer than half of the fights decided it fails: a share of so few says nothing. */
export function verdict(pair: string, { won, lost, even }: Tally, full: boolean): { ok: boolean; text: string } {
  const decided = won + lost, share = decided ? won / decided : 0, limit = full ? LIMITS[pair] : undefined, few = !decided || decided < even, ok = !limit || (!few && share >= limit[0] && share <= limit[1]);
  const how = !limit ? "No limit checked" : few ? "FAILED: too few fights were decided" : `${ok ? "ok" : "MISSED"}: ${limit[0] ? `at least ${limit[0] * 100}%` : `at most ${limit[1] * 100}%`}`;
  return { ok, text: `${pair.replace(":", " against ")}: ${won}-${lost}, ${Math.round(share * 1000) / 10}% won, ${even} undecided. ${how}` };
}

async function main(args: string[]): Promise<void> {
  if (args[0] === "--one") return console.log(JSON.stringify(battles(args[1]!, Number(args[2]), Number(args[3]), Number(args[4])))); // one pair at one size, in a process of its own
  const asked = read(args), { names, from, to, full } = asked, jobs = names.flatMap((pair) => sizesOf(pair, asked).map((metal) => ({ pair, metal })));
  const done = new Map<string, Tally>(names.map((pair) => [pair, { won: 0, lost: 0, even: 0, skipped: 0 }]));
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const p = Bun.spawn([process.execPath, import.meta.path, "--one", job.pair, String(job.metal), String(from), String(to)], { stdout: "pipe", stderr: "inherit" }), out = await new Response(p.stdout).text();
      if (await p.exited) throw new Error(`${job.pair} at ${job.metal} metal stopped`);
      const sum = done.get(job.pair)!, t = JSON.parse(out) as Tally;
      for (const k of Object.keys(sum) as (keyof Tally)[]) sum[k] += t[k];
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  for (const [pair, sum] of done) {
    const { ok, text } = verdict(pair, sum, full), sizes = sizesOf(pair, asked);
    console.log(`${text}. No room on ${sum.skipped / sizes.length} of ${to - from + 1} maps${uneven(pair, sizes)}`);
    if (!ok) process.exitCode = 1;
  }
}
if (import.meta.main) await main(process.argv.slice(2));
