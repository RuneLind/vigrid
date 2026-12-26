import type { Vec } from "../src/render/camera.ts";
import { add, between, mix, mixV, over as higher, smooth, through, type Eye, type Framing } from "./lens.ts";
import type { Stage } from "./stage.ts";
import { DOWN, FALL, duel, fall, siege, war } from "./war.ts";
import { line, name, row, shown } from "./words.ts";

export const SEED = 435;
export const STAGES = { war: () => war(SEED), siege: () => siege(SEED), duel: () => duel(SEED), fall: () => fall(SEED) } satisfies Record<string, () => Stage>;

export interface Shot {
  name: string;
  /** one of those above, or one of its own */
  stage: keyof typeof STAGES | (() => Stage);
  /** time of the match at which it begins, in seconds */
  from: number;
  /** how long it is in the film */
  len: number;
  /** how fast the match goes: 1 is as in the game. Or by the seconds of the shot */
  speed?: number | ((t: number) => number);
  cam: (e: Eye) => Framing;
  /** seconds from black, and to black. flash: a white flash at the cut */
  fadeIn?: number; fadeOut?: number; flash?: number;
  /** how much blasts shake it, and how unsteady the hand is that holds it */
  shake?: number; hand?: number;
  /** light, and how golden */
  gain?: number; warm?: number;
  /** with the icons of the strategic map */
  icons?: boolean;
  /** black bars above and below, 0 to 1 */
  bars?: number | ((t: number) => number);
  /** how far trees keep from the camera's way, and more places without trees: along, across, how far around */
  room?: number; open?: [number, number, number][];
  /** so many times as many parts for each frame, where much is unsharp */
  parts?: number;
  words?: (c: CanvasRenderingContext2D, t: number, w: number, h: number) => void;
  /** one picture and not a part of a film: nothing in it is blurred by how it moves */
  still?: boolean;
  /** the game's name in letters that stand in the scene, so what is nearer covers them. far: how far from the eye. x, y: their middle, from the upper left corner, and high: how high they are, all in shares of the picture */
  sign?: { far: number; x: number; y: number; high: number };
}
export const staged = (s: Shot): Stage => (typeof s.stage === "function" ? s.stage : STAGES[s.stage])();
export const rate = (s: Shot, t: number): number => (typeof s.speed === "function" ? s.speed(t) : s.speed ?? 1);

/** Over the ground at a place of the stage. */
export const over = (e: Eye, along: number, across: number, up: number): Vec => { const p = e.s.at(along, across); return { x: p.x, y: e.ground(p.x, p.z) + up, z: p.z }; };
/** Never under the ground. */
const clear = (e: Eye, p: Vec, up = 3): Vec => ({ x: p.x, y: higher(p.y, e.ground(p.x, p.z) + up, 5), z: p.z });
/** Beside somebody, and goes along. The way is told in the directions of the stage. */
const beside = (e: Eye, name: string, along: number, across: number, up: number): Vec => { const { way } = e.s, p = e.place(name); return clear(e, { x: p.x + way.x * along - way.z * across, y: p.y + up, z: p.z + way.z * along + way.x * across }); };
/** Seen from the unit itself: so far ahead of it, so far to its right and so far up. */
export const from = (e: Eye, name: string, ahead: number, right: number, up: number, calm = 1): Vec => { const p = e.place(name, calm), f = e.way(name, calm); return clear(e, { x: p.x + f.x * ahead - f.z * right, y: p.y + up, z: p.z + f.z * ahead + f.x * right }); };
/** How high to fly along a way, `up` over the land, for one who sees hills and cliffs coming. In steps of a twentieth of a second. */
const heights = new WeakMap<Stage, number[]>();
function aloft(e: Eye, way: (t: number) => { x: number; z: number }, len: number, up: number): number {
  let h = heights.get(e.s);
  if (!h) {
    const n = Math.ceil(len * 20) + 1, land = Array.from({ length: n }, (_, i) => { const p = way(i / 20); return e.land(p.x, p.z) + up; }), top = land.map((_, i) => Math.max(...land.slice(Math.max(0, i - 16), i + 17)));
    h = top.map((_, i) => { let sum = 0, all = 0; for (let k = -30; k <= 30; k++) { const w = Math.exp(-(k * k) / 128); sum += top[Math.max(0, Math.min(n - 1, i + k))]! * w; all += w; } return sum / all; });
    heights.set(e.s, h);
  }
  const at = Math.min(h.length - 1.001, e.t * 20), i = Math.floor(at); return through([[0, h[Math.max(0, i - 1)]!], [1, h[i]!], [2, h[i + 1]!], [3, h[Math.min(h.length - 1, i + 2)]!]], 1 + at - i)[0]!;
}

/** One beat of the music, in seconds: 36 frames at 60 frames a second. Every cut is on one. */
export const BEAT = 0.6;
/** A place in the blue base, `up` over the ground: see `Stage.home`. */
const home = (e: Eye, front: number, right: number, up: number): Vec => { const p = e.s.home(0, front, right); return { x: p.x, y: e.ground(p.x, p.z) + up, z: p.z }; };
/** A place on the map, `up` over the land there. */
const spot = (e: Eye, x: number, z: number, up: number): Vec => ({ x, y: e.ground(x, z) + up, z });
/** Fast until `at`, then slowly over `over` seconds to `slow`. */
const slowing = (at: number, slow: number, over = 0.25) => (t: number) => mix(1, slow, between(at, at + over, t));

/** The way into the film, along the fjord to the blue base: when, the eye over the map and its least height, and what it looks at, over the map and up. */
const FLIGHT: [number, ...number[]][] = [[0, 2790, 3330, 30, 2640, 2500, 66], [4.2, 2700, 2210, 24, 2500, 1300, 58], [6.6, 2540, 1420, 60, 2060, 640, 96], [9, 2160, 930, 128, 1740, 330, 92]];
/** The camera of the game, from the fight up to the map of the whole war and down again. */
const ZOOM = { from: { x: 1010, z: 985, dist: 150 }, map: { x: 1024, z: 1060, dist: 2250 }, to: { x: 905, z: 925, dist: 190 } };
const zoom = (e: Eye): Framing => {
  const up = between(0.5, 3.0, e.t), down = between(4.3, 6.9, e.t), { from: a, map: b, to: c } = ZOOM, dist = Math.exp(mix(mix(Math.log(a.dist), Math.log(b.dist), up), Math.log(c.dist), down));
  const far = (from: number) => Math.max(0, Math.min(1, (dist - from) / (b.dist - from))), p = down > 0 ? c : a, k = far(p.dist);
  return { eye: { x: p.x, y: 1000, z: p.z }, to: { x: p.x, y: 0, z: p.z - 1 }, game: { x: mix(p.x, b.x, k), z: mix(p.z, b.z, k), dist } };
};

const CUT: (Omit<Shot, "len"> & { beats: number })[] = [
  // ---- the land before the war
  { name: "fjord", stage: "war", from: 0, beats: 15, speed: 0.35, bars: 1, fadeIn: 2.2, warm: 0.12, hand: 0.0008,
    cam: (e) => {
      const at = (t: number) => through(FLIGHT, t) as [number, number, number, number, number, number], [x, z, y, a, b, c] = at(e.t);
      return { eye: { x, y: higher(y, aloft(e, (t) => { const [px, pz] = at(t); return { x: px, z: pz }; }, 9, 24), 12), z }, to: { x: a, y: c, z: b }, roll: 0.06 * Math.sin(e.k * Math.PI) };
    },
    words: (c, t, w, h) => name(c, w / 2, h * 0.5, h * 0.13, between(1.5, 4.0, t), shown(t, 1.5, 1.9, 5.7, 6.6)) },
  { name: "base", stage: "war", from: 0.5, beats: 7, bars: 1, warm: 0.08, cam: (e) => ({ eye: mixV(home(e, -300, -230, 96), home(e, -10, -330, 54), smooth(e.k * 0.9 + 0.05)), to: mixV(home(e, 20, 40, 8), home(e, 150, 60, 4), e.k), roll: -0.03 }) },
  { name: "forge", stage: "war", from: 2, beats: 4, bars: 1, warm: 0.08, parts: 2, cam: (e) => { const p = e.place("fjord forge"); return { eye: add(p, 62 - e.k * 26, 12 + e.k * 5, 88), to: add(p, -4, 25, 0), hole: 0.5, focus: 92 }; } },
  { name: "march", stage: "war", from: 2, beats: 5, bars: 1, parts: 2, cam: (e) => ({ eye: beside(e, "fjord tank 0", 34 - e.k * 34, -25, 5.5), to: beside(e, "fjord tank 2", -16, 12, 9), hole: 0.35, focus: 34 }) },
  { name: "woods", stage: "war", from: 3.4, beats: 4, bars: 1, gain: 1.15, room: 13, cam: (e) => ({ eye: beside(e, "ember tank 6", -46, -24 + e.k * 12, 8), to: beside(e, "ember tank 6", 6, 6, 6) }) },
  { name: "giant", stage: "war", from: 2.2, beats: 5, bars: 1, cam: (e) => ({ eye: from(e, "fjord jotun 0", 74 - e.k * 26, 34, 4.5), to: from(e, "fjord jotun 0", 0, 0, 37) }) },
  { name: "wings", stage: "war", from: 9.9, beats: 5, bars: 1, warm: 0.05, cam: (e) => ({ eye: from(e, "fjord bomber 3", 66 - e.k * 64, 38, 13, 2), to: from(e, "fjord bomber 3", -6, -18, 0, 2) }) },
  { name: "face", stage: "war", from: 7.6, beats: 5, speed: 0.6, bars: 1, cam: (e) => ({ eye: over(e, -20, -286 + e.k * 26, 44 + e.k * 6), to: over(e, 2, 0, 12) }) },
  // ---- the battle
  { name: "guns", stage: "war", from: 10.12, beats: 4, bars: (t) => 1 - smooth(t / 0.35), cam: (e) => ({ eye: from(e, "fjord gun 2", -34 + e.k * 6, -16, 7), to: from(e, "fjord gun 3", 34, 16, 17) }) },
  { name: "behind", stage: "war", from: 10.5, beats: 4, cam: (e) => ({ eye: from(e, "fjord tank 7", -36 + e.k * 9, 11, 14), to: from(e, "fjord tank 7", 90, 4, 4) }) },
  { name: "hero", stage: "war", from: 10.4, beats: 3, cam: (e) => ({ eye: from(e, "fjord tank 5", 38 - e.k * 7, 13, 4), to: from(e, "fjord tank 5", 0, 0, 8) }) },
  { name: "side", stage: "war", from: 12.1, beats: 5, cam: (e) => ({ eye: over(e, -8 + e.k * 6, -205 + e.k * 55, 12), to: over(e, 0, 10, 14) }) },
  { name: "snipers", stage: "war", from: 10.5, beats: 3, speed: 0.7, room: 16, cam: (e) => ({ eye: from(e, "fjord sniper 3", -30 + e.k * 6, 12, 13), to: from(e, "fjord sniper 3", 90, 16, 2) }) },
  { name: "raiders", stage: "war", from: 4.2, beats: 3, cam: (e) => ({ eye: from(e, "fjord raider 7", -30 + e.k * 12, 13, 9), to: from(e, "fjord raider 7", 40, 0, 5) }) },
  { name: "dog", stage: "war", from: 9.2, beats: 4, cam: (e) => ({ eye: from(e, "fjord fighter 3", -38 + e.k * 8, 9, 9, 2), to: from(e, "fjord fighter 3", 60, 0, 1, 2) }) },
  { name: "bombs", stage: "war", from: 19.4, beats: 4, cam: (e) => ({ eye: from(e, "fjord bomber 3", 74 - e.k * 16, 26, 4, 2), to: from(e, "fjord bomber 3", -40, -4, -20, 2) }) },
  { name: "ember", stage: "war", from: 12.2, beats: 3, room: 14, open: [[60, 0, 30], [90, 20, 30]], cam: (e) => ({ eye: from(e, "ember tank 9", 36, 14 - e.k * 8, 4.5), to: from(e, "ember tank 9", 0, 0, 8) }) },
  { name: "zoom", stage: "war", from: 12.5, beats: 12, speed: 0.8, icons: true, hand: 0, shake: 0, cam: zoom },
  { name: "top", stage: "war", from: 15, beats: 3, cam: (e) => ({ eye: over(e, -140 + e.k * 40, -120, 130), to: over(e, 20, 0, 0) }) },
  { name: "duel", stage: "duel", from: DOWN - 3.4, beats: 4, room: 20, open: [[-40, 60, 40], [0, 60, 40], [40, 60, 40], [-30, 100, 30], [30, 100, 30]], cam: (e) => ({ eye: over(e, -12 + e.k * 14, -18 + e.k * 12, 8), to: over(e, 0, 165, 32) }) },
  { name: "down", stage: "duel", from: DOWN - 0.7, beats: 5, speed: slowing(0.6, 0.4), room: 26, open: [[65, 128, 26], [80, 140, 24], [40, 150, 22]], cam: (e) => ({ eye: from(e, "ember giant", 88, -42 + e.k * 12, 8), to: from(e, "ember giant", 0, 0, 30 - e.k * 8) }) },
  // ---- the siege
  { name: "gate", stage: "siege", from: 6, beats: 5, cam: (e) => ({ eye: over(e, 556 + e.k * 24, -150, 12), to: over(e, 652, 20, 16) }) },
  { name: "wall", stage: "siege", from: 8.6, beats: 3, cam: (e) => ({ eye: over(e, 786, 112 - e.k * 26, 15), to: over(e, 650, 0, 6) }) },
  { name: "fafnir", stage: "siege", from: 16.6, beats: 4, speed: slowing(1.6, 0.5), cam: (e) => ({ eye: from(e, "fjord fafnir 2", -64, 30, 30, 2), to: from(e, "fjord fafnir 2", 60, -6, -30, 2) }) },
  { name: "plant", stage: "siege", from: 15.5, beats: 5, speed: slowing(1.0, 0.45), cam: (e) => ({ eye: over(e, 738 + e.k * 16, 0, 44), to: over(e, 984, 0, 26) }) },
  { name: "stand", stage: "fall", from: 4.6, beats: 5, cam: (e) => { const p = e.s.at(966, 28 - e.k * 8); return { eye: spot(e, p.x, p.z, 9), to: over(e, 850, -8, 24) }; } },
  { name: "jarl", stage: "fall", from: FALL - 2.0, beats: 4, speed: slowing(1.9, 0.35), cam: (e) => { const p = e.place("ember jarl"); return { eye: clear(e, { ...e.s.at(886 - e.k * 6, -34), y: p.y + 6 }), to: add(p, 0, 13, 0) }; } },
  { name: "fall", stage: "fall", from: FALL - 0.2, beats: 11, speed: slowing(0.15, 0.5), cam: (e) => ({ eye: over(e, 716 - e.k * 40, -56, 74 + e.k * 34), to: over(e, 980, 8, 26 - e.k * 8) }) },
  // ---- after it
  { name: "after", stage: "fall", from: FALL + 16, beats: 15, speed: 0.6, bars: (t) => smooth(t / 1.6), fadeIn: 0.9, fadeOut: 2.2, hand: 0.0008,
    cam: (e) => ({ eye: over(e, 700 + e.k * 30, -210 + e.k * 26, 44 + e.k * 18), to: over(e, 960, 30, 30) }),
    words: (c, t, w, h) => {
      const a = shown(t, 2.0, 2.4, 8.3, 9.0);
      name(c, w / 2, h * 0.3, h * 0.13, between(2.0, 4.2, t), a);
      row(c, ["Hold the metal.", "Build the army.", "Destroy the enemy commander."], w / 2, h * 0.425, h * 0.036, (i) => Math.min(a, shown(t, 3.6 + i * BEAT, 4.0 + i * BEAT, 99, 100)));
      line(c, "runelind.github.io/idavoll", w / 2, h * 0.936, h * 0.034, Math.min(a, shown(t, 5.7, 6.2, 99, 100)), 500, 0.06);
    } },
];
export const SHOTS: Shot[] = CUT.map(({ beats, ...s }) => ({ ...s, len: beats * BEAT }));
