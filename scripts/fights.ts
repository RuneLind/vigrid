/**
 * Who beats whom: two armies of equal price meet on open land, on each map from both sides.
 *   bun scripts/fights.ts                                  the pairs below, over all sizes. Fails if one misses its limit
 *   bun scripts/fights.ts tank+sniper:heavy_tank 3500      a pair and a size of your own, half the metal for each kind
 *   bun scripts/fights.ts --maps 41-80                     other maps
 * The size of the armies changes who wins, so the limits are for the sum over all five.
 */
import { DEFS, DEF_IDS, type DefId } from "../src/sim/defs.ts";
import { Nav } from "../src/sim/nav.ts";
import { Sim } from "../src/sim/sim.ts";

const SIZES = [2800, 3500, 4200, 5600, 7000], AT_ONCE = 10;
/** The share of the decided fights that the first of the two is to win, from and to. */
const LIMITS: Record<string, [number, number]> = { "heavy_tank:tank": [0.6, 1], "bastion:heavy_tank": [0.6, 1], "tank+sniper:heavy_tank": [0.6, 1], "tank+sniper:tank": [0, 0.45] };
interface Tally { won: number; lost: number; even: number; /** maps without room for a battle */ skipped: number }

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

/** What is left of each army when one of them is gone, or after three minutes. */
function fight(seed: number, armies: string[], metal: number): [number, number] | null {
  const s = new Sim(seed, [{ name: "A" }, { name: "B" }]), at = field(s);
  if (!at) return null;
  for (const p of [0, 1]) { const c = s.commander(p)!; c.def = { ...c.def, weapon: undefined, vision: 1 }; } // they are not to take part
  armies.forEach((army, p) => {
    const kinds = army.split("+") as DefId[], team = kinds.flatMap((id) => Array<DefId>(Math.round(metal / kinds.length / DEFS[id].metal)).fill(id)), row = Math.ceil(team.length / 3), dir = p ? 1 : -1;
    const units = team.map((id, i) => {
      let x = at.x + dir * (290 + Math.floor(i / row) * 24), z = at.z + ((i % row) - (row - 1) / 2) * 22;
      if (s.nav.blockedAt(x, z)) ({ x, z } = Nav.center(s.nav.nearestFree(x, z)));
      const u = s.spawn(id, p, x, z, 1);
      u.heading = (-dir * Math.PI) / 2;
      return u.id;
    });
    s.issue(p, { c: "order", units, order: { t: "attackMove", x: at.x - dir * 260, z: at.z } });
  });
  const left = (p: number) => s.units.reduce((n, u) => n + (u.owner === p && !u.dead && u.def.id !== "commander" ? u.def.metal : 0), 0);
  while (s.tick < 1800 && left(0) && left(1)) { s.step(); s.fx.length = 0; }
  return [left(0), left(1)];
}

function battles(pair: string, metal: number, from: number, to: number): Tally {
  const [a, b] = pair.split(":") as [string, string], t: Tally = { won: 0, lost: 0, even: 0, skipped: 0 };
  for (let seed = from; seed <= to; seed++) for (const flip of [false, true]) {
    const end = fight(seed, flip ? [b, a] : [a, b], metal);
    if (!end) { t.skipped++; break; }
    const [mine, theirs] = flip ? [end[1], end[0]] : end;
    if (mine && !theirs) t.won++; else if (theirs && !mine) t.lost++; else t.even++;
  }
  return t;
}

const args = process.argv.slice(2);
if (args[0] === "--one") { // one pair at one size, in a process of its own
  console.log(JSON.stringify(battles(args[1]!, Number(args[2]), Number(args[3]), Number(args[4]))));
} else {
  let maps = "1-40";
  const pairs: string[] = [], sizes: number[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!, armies = a.split(":");
    if (a === "--maps" && /^\d+-\d+$/.test(args[i + 1] ?? "")) maps = args[++i]!;
    else if (/^\d+$/.test(a)) sizes.push(Number(a));
    else if (armies.length === 2 && armies.every((x) => x.split("+").every((id) => DEF_IDS.includes(id as DefId)))) pairs.push(a);
    else throw new Error(`"${a}" is not a pair, a size or --maps from-to. A pair is two armies such as tank+sniper:heavy_tank, made of ${DEF_IDS.join(" ")}`);
  }
  const [from, to] = maps.split("-") as [string, string], names = pairs.length ? pairs : Object.keys(LIMITS), full = !sizes.length, jobs = names.flatMap((pair) => (full ? SIZES : sizes).map((metal) => ({ pair, metal })));
  const done = new Map<string, Tally>(names.map((pair) => [pair, { won: 0, lost: 0, even: 0, skipped: 0 }]));
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const p = Bun.spawn([process.execPath, import.meta.path, "--one", job.pair, String(job.metal), from, to], { stdout: "pipe", stderr: "inherit" }), out = await new Response(p.stdout).text();
      if (await p.exited) throw new Error(`${job.pair} at ${job.metal} metal stopped`);
      const sum = done.get(job.pair)!, t = JSON.parse(out) as Tally;
      for (const k of Object.keys(sum) as (keyof Tally)[]) sum[k] += t[k];
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  for (const [pair, { won, lost, even, skipped }] of done) {
    const share = won / (won + lost), limit = full ? LIMITS[pair] : undefined, ok = !limit || (share >= limit[0] && share <= limit[1]);
    console.log(`${pair.replace(":", " against ")}: ${won}-${lost}, ${won + lost ? Math.round(share * 1000) / 10 : 0}% won, ${even} undecided, no room on ${skipped / (full ? SIZES : sizes).length} of ${Number(to) - Number(from) + 1} maps${limit ? `. ${ok ? "ok" : "MISSED"}: ${limit[0] ? `at least ${limit[0] * 100}%` : `at most ${limit[1] * 100}%`}` : ""}`);
    if (!ok) process.exitCode = 1;
  }
}
