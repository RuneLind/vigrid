import { DEFS, isEngineer, type WeaponKind } from "../sim/defs.ts";
import type { Fx, News, Sim } from "../sim/sim.ts";
import { building, inSight } from "../render/sight.ts";

export type SoundId =
  | "zap" | "lance" | "cannon" | "howitzer" | "rocket" | "bombs" | "overcharge"
  | "hit" | "blast" | "collapse" | "doom"
  | "built" | "ready" | "select" | "order" | "refused" | "place"
  | "alarm" | "warning" | "won" | "lost";

/** Where the player listens from. */
export interface Ear {
  x: number; z: number;
  /** camera distance: zooming out makes everything on the ground quieter */
  dist: number;
  /** half the width of the ground on screen: what lies this far to the right is heard on the right */
  wide: number;
  /** which way the camera looks, clockwise from north */
  turn: number;
}
export interface Cue {
  id: SoundId;
  gain: number;
  pan: number;
  /** playback speed, so pitch */
  rate: number;
  /** 0 = right here, 1 = far away: duller, with more echo */
  far: number;
  /** seconds */
  delay: number;
}

/** Below this nobody would notice it in a battle, so it takes no voice. */
export const QUIET = 0.035;
/** Buildings from this size are announced when they stand, as in the text messages. */
const BIG = 5;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** How far to the right a place is, from -1 to 1. */
const side = (ear: Ear, x: number, z: number) => clamp(((x - ear.x) * Math.cos(ear.turn) + (z - ear.z) * Math.sin(ear.turn)) / ear.wide, -1, 1);

/** Loudness by distance: about a half at 260, where tanks are easy to make out, and 1/40 at full zoom-out. */
export const falloff = (d: number): number => 1 / (1 + (d / 280) ** 1.6);

const SHOT: Record<WeaponKind, { id: SoundId; gain: number }> = {
  laser: { id: "zap", gain: 0.3 }, shell: { id: "cannon", gain: 0.55 }, arty: { id: "howitzer", gain: 0.8 },
  missile: { id: "rocket", gain: 0.4 }, bomb: { id: "bombs", gain: 0.3 },
};

/** Which sound something makes, how loud it is up close, and its pitch. Null = silent. */
export function voice(f: Fx): { id: SoundId; gain: number; rate: number } | null {
  if (f.k === "muzzle") {
    if (f.kind === "laser" && f.big > 1.5) return { id: "lance", gain: 1, rate: 1 };
    const s = SHOT[f.kind];
    return { ...s, gain: s.gain * (0.7 + f.big * 0.4), rate: clamp(1.3 - f.big * 0.4, 0.65, 1.3) };
  }
  if (f.k === "beam") return f.big > 3 ? { id: "overcharge", gain: 1.3, rate: 1 } : null; // other lasers are heard at the muzzle
  if (f.k === "boom") {
    if (f.big > 5) return { id: "doom", gain: 4, rate: 1 };
    if (f.big > 1.65) return { id: "collapse", gain: 0.6 * f.big, rate: clamp(1.35 - f.big * 0.13, 0.8, 1.15) };
    if (f.big > 1.05) return { id: "blast", gain: 0.6 * f.big, rate: clamp(1.5 - f.big * 0.35, 0.85, 1.15) };
    return { id: "hit", gain: 0.65 * f.big, rate: clamp(1.4 - f.big * 0.45, 0.9, 1.25) };
  }
  return { id: DEFS[f.def].cls === "building" ? "built" : "ready", gain: 0.5, rate: 1 };
}

/**
 * Turns what happened since the last frame into sounds. Nothing out of sight is
 * heard. Shots of one kind from the same part of the screen become one louder
 * sound, and the rest spread over the tenth of a second between two steps of
 * the match: started together they would beat like a drum.
 */
export function listen(sim: Sim, viewer: number, ear: Ear, random: () => number): Cue[] {
  const groups = new Map<string, Cue & { n: number; power: number }>();
  for (const f of sim.fx) {
    const v = voice(f);
    if (!v) continue;
    // a beam is drawn if either end is in sight, and heard from the gun, or else from what it hits
    const at = f.k !== "beam" ? f : inSight(sim, viewer, f.x0, f.z0, f.owner) ? { x: f.x0, z: f.z0 } : { x: f.x1, z: f.z1 };
    // only what your own side finishes concerns you, and the big ones come as an alert
    if (f.k === "done" && viewer >= 0 && (f.owner !== viewer || DEFS[f.def].size >= BIG)) continue;
    if (!inSight(sim, viewer, at.x, at.z, "owner" in f ? f.owner : -1)) continue;
    const d = Math.hypot(at.x - ear.x, at.z - ear.z, ear.dist), gain = v.gain * falloff(d);
    if (gain < QUIET) continue;
    const pan = side(ear, at.x, at.z) * 0.8, key = `${v.id}${Math.round(pan * 2)}`, g = groups.get(key);
    if (!g) groups.set(key, { id: v.id, gain, pan, rate: v.rate, far: clamp((d - 200) / 1300, 0, 1), delay: 0, n: 1, power: gain * gain });
    else { g.n++; g.power += gain * gain; if (gain > g.gain) Object.assign(g, { gain, pan, rate: v.rate, far: clamp((d - 200) / 1300, 0, 1) }); }
  }
  const out: Cue[] = [];
  for (const { n, power, ...c } of groups.values()) {
    // a salvo is louder than one shot, but not by its number: two or three voices carry it
    const voices = Math.min(3, Math.ceil(n / 3)), gain = Math.min(c.gain * 2.2, Math.sqrt(power)) / Math.sqrt(voices);
    for (let i = 0; i < voices; i++) out.push({ ...c, gain, rate: c.rate * (0.94 + random() * 0.12), delay: n > 1 || groups.size > 4 ? ((i + random()) / voices) * 0.1 : random() * 0.012 });
  }
  return out;
}

/** Shots of one kind on one side of the screen, less than this many seconds after the last ones, are left out. Matters when the match runs at 4x. */
const TOGETHER = 0.06;
/** Leaves out what an earlier frame has just played. `last` remembers when that was. */
export function fresh(cues: Cue[], last: Map<string, number>, now: number): Cue[] {
  const key = (c: Cue) => `${c.id}${Math.round(c.pan * 2)}`, out = cues.filter((c) => now - (last.get(key(c)) ?? -99) >= TOGETHER);
  for (const c of out) last.set(key(c), now);
  return out;
}

/** What the match news says to the player. This ignores distance and the screen. */
export function alertFor(n: Pick<News, "kind" | "def">): SoundId | null {
  const d = n.def && DEFS[n.def];
  if (!d) return null;
  if (n.kind === "built") return d.size >= BIG ? "built" : null;
  if (n.kind !== "attacked" && n.kind !== "lost") return null;
  if (d.id === "commander") return null; // see underFire; losing him ends the match, which has its own sound
  return d.cls === "building" || isEngineer(d) ? "warning" : null;
}
/** Has the player's commander been hit since that tick? The match news tells only when an attack begins. */
export const underFire = (sim: Sim, me: number, tick: number): boolean => (sim.commander(me)?.lastHit ?? -1) > tick;
/** Seconds before the same message may sound again. */
export const AGAIN: Partial<Record<SoundId, number>> = { alarm: 10, warning: 12, built: 0.25, refused: 0.15, select: 0.04, order: 0.06, place: 0.06 };

/** How many of a kind may sound at once. A few carry a battle; more only blur it. */
const OF_A_KIND: Partial<Record<SoundId, number>> = { zap: 6, cannon: 6, howitzer: 5, rocket: 5, hit: 6, blast: 6, collapse: 4, lance: 4, bombs: 3 };

/** Keeps the number of sounds down. When it is full, only a clearly louder sound gets in, in the place of the quietest. */
export class Voices {
  private live: { key: number; id: SoundId; gain: number; end: number }[] = [];
  private next = 1;
  constructor(readonly max = 32) {}
  /** The new voice, and the one it replaces (0 = none). Null = not worth playing. */
  take(id: SoundId, gain: number, now: number, seconds: number): { key: number; drop: number } | null {
    this.live = this.live.filter((v) => v.end > now);
    const kind = this.live.filter((v) => v.id === id), pool = kind.length >= (OF_A_KIND[id] ?? 3) ? kind : this.live.length >= this.max ? this.live : null;
    let drop = 0;
    if (pool) {
      const low = pool.reduce((a, b) => (b.gain < a.gain ? b : a));
      if (gain < low.gain * 1.5) return null;
      drop = low.key;
      this.live.splice(this.live.indexOf(low), 1);
    }
    this.live.push({ key: this.next, id, gain, end: now + seconds });
    return { key: this.next++, drop };
  }
  get count(): number { return this.live.length; }
}

/** How much building work can be heard: its loudness, side and distance. */
export function workshop(sim: Sim, viewer: number, ear: Ear): { gain: number; pan: number; far: number } {
  let sum = 0, pan = 0, near = Infinity;
  for (const u of sim.units) {
    if (u.dead || (!u.job && !building(sim, u)) || !inSight(sim, viewer, u.x, u.z, u.owner)) continue;
    const d = Math.hypot(u.x - ear.x, u.z - ear.z, ear.dist), g = falloff(d) ** 1.5;
    sum += g * g; pan += side(ear, u.x, u.z) * g * g; near = Math.min(near, d);
  }
  const gain = Math.min(0.2, Math.sqrt(sum) * 0.2);
  return gain < 0.012 ? { gain: 0, pan: 0, far: 0 } : { gain, pan: (pan / sum) * 0.7, far: clamp((near - 200) / 1300, 0, 1) };
}
