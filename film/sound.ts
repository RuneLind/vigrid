/**
 * The sound of the film: what each camera hears of its battle, and the music. All of it is computed, so there are no recordings.
 *   bun film/sound.ts            everything, into films/sound/, to listen to it. A film has its own made
 *   bun film/sound.ts --mix      only puts together what is there from the last time
 */
import { cpSync } from "node:fs";
import { cpus } from "node:os";
import { basename, join } from "node:path";
import { field, fire, wind } from "./field.ts";
import { folder, kept } from "./run.ts";
import { GROUPS, hall, score, type Group } from "./score.ts";
import { SHOTS } from "./shots.ts";
import { RATE, Tape, bright, dB, echo, limit, squeeze } from "./tape.ts";

const LONG = SHOTS.reduce((t, s) => t + s.len, 0), starts = new Map<string, number>(); { let t = 0; for (const s of SHOTS) { starts.set(s.name, t); t += s.len; } }

/** How loud each group of the music is, in dB. */
const MUSIC: Record<Group, number> = { low: -8, strings: 0, violins: 9, brass: 1.5, voices: -0.5, drums: -9, colour: -1 };
/** How loud the battle is in a shot, in dB, and all of it against the music. A camera in the middle of it hears more than one far above, but a film should not jump. */
const SHOT: Record<string, number> = { base: -8, forge: -4, march: -1, woods: -3, giant: 0, wings: -2, raiders: 4, dog: 1, zoom: -3, jarl: -10, fall: 6, after: -5 }, FIELD = 4.5;
/** What comes on top of that once the loud and the quiet have been brought together: from a time to a time in a shot, in seconds, and how much, in dB. */
const SWELL: [string, number, number, number][] = [["fall", 0.1, 3.4, 4]];
/** Where the music holds its breath: from the start of a shot, in seconds. */
const HUSH: [string, number, number][] = [["guns", -0.58, -0.02], ["fall", -0.2, 0.2]];
/** How loud the music is from a shot on, in dB, until the next that is named. */
const LEVEL: [string, number][] = [["fjord", -5], ["base", -3], ["march", -1.5], ["wings", -0.5], ["guns", 0], ["zoom", 1], ["top", 0], ["jarl", -3], ["fall", 1], ["after", -4]];
/** Wind and fire, for each second of a shot. */
const AIR: Record<string, { wind?: number; fire?: number }> = { fjord: { wind: 0.5 }, base: { wind: 0.4 }, march: { wind: 0.12 }, woods: { wind: 0.2 }, giant: { wind: 0.12 }, wings: { wind: 0.5 }, face: { wind: 0.4 }, dog: { wind: 0.5 }, bombs: { wind: 0.4 }, fafnir: { wind: 0.4 }, zoom: { wind: 0.3 }, side: { fire: 0.2 }, top: { fire: 0.15 }, duel: { fire: 0.15 }, down: { fire: 0.25 }, gate: { fire: 0.25 }, plant: { fire: 0.3 }, stand: { wind: 0.1, fire: 0.4 }, jarl: { wind: 0.2, fire: 0.5 }, fall: { fire: 0.6 }, after: { wind: 0.35, fire: 0.45 } };

const at = (dir: string, name: string) => join(dir, "parts", `${name}.wav`), save = async (dir: string, name: string, t: Tape) => { await Bun.write(at(dir, name), t.wav()); };
const load = async (dir: string, name: string) => Tape.read(new Uint8Array(await Bun.file(at(dir, name)).arrayBuffer()));

/** One part, in a process of its own. */
async function part(job: string, dir: string): Promise<void> {
  const [kind, name] = job.split(":") as [string, string];
  if (kind === "shot") { const { tape, send } = field(SHOTS.find((s) => s.name === name)!, SHOTS.findIndex((s) => s.name === name)); await save(dir, name, tape); await save(dir, `${name}.echo`, send); }
  else { const only = name.split(",") as Group[], all = score(only); for (const g of only) { await save(dir, g, all[g].dry); await save(dir, `${g}.hall`, all[g].wet); } }
}
async function parts(dir: string): Promise<void> {
  const jobs = ["score:strings", "score:brass", "score:violins", "score:voices", "score:low,drums,colour", ...SHOTS.map((s) => `shot:${s.name}`)], work = async () => { for (let j = jobs.shift(); j; j = jobs.shift()) { const p = kept(Bun.spawn(["bun", import.meta.path, "--part", j, dir], { stdout: "inherit", stderr: "inherit" })); if (await p.exited) throw new Error(`${j} failed`); } };
  await Promise.all(Array.from({ length: Math.max(2, Math.min(8, Math.floor(cpus().length / 2))) }, work));
}

/** How loud a file is to the ear, in LUFS, and its highest peak in dB. */
export async function loudness(file: string): Promise<{ lufs: number; peak: number }> {
  const p = kept(Bun.spawn(["ffmpeg", "-hide_banner", "-nostats", "-i", file, "-af", "ebur128=peak=true:framelog=quiet", "-f", "null", "-"], { stderr: "pipe", stdout: "ignore" })), s = await new Response(p.stderr).text();
  return { lufs: Number(/I:\s+(-?[\d.]+) LUFS/.exec(s)?.[1]), peak: Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(s)?.[1]) };
}
/** Brings it to a loudness, holds its peaks down, and writes it. */
async function finish(t: Tape, file: string, lufs: number): Promise<void> {
  let gain = 0;
  for (let i = 0; i < 4; i++) {
    const m = limit(new Tape(t.n).add(t, dB(gain)), dB(-1.6)); await Bun.write(file, m.wav()); const is = await loudness(file);
    if (i === 3 || Math.abs(is.lufs - lufs) < 0.15) { console.log(`${basename(file)}: ${is.lufs} LUFS, peak ${is.peak} dB, ${(m.n / RATE).toFixed(1)} s`); return; }
    gain += lufs - is.lufs;
  }
}

async function mix(dir: string): Promise<{ film: string; battle: string }> {
  const long = LONG + 0.02, battle = Tape.of(long), send = Tape.of(long), music = Tape.of(long), wet = Tape.of(long), LEAD = 1.4;
  for (const s of SHOTS) { const g = dB(SHOT[s.name] ?? 0), at = starts.get(s.name)! - LEAD; battle.add(await load(dir, s.name), g, at); send.add(await load(dir, `${s.name}.echo`), g, at); }
  const air = (k: "wind" | "fire") => { const w = SHOTS.map((s) => ({ a: starts.get(s.name)!, b: starts.get(s.name)! + s.len, v: AIR[s.name]?.[k] ?? 0, s })); return (t: number) => { let v = 0; for (const x of w) v += x.v * Math.max(0, Math.min(1, (t - x.a) / 0.25 + 0.5)) * Math.max(0, Math.min(1, (x.b - t) / 0.25 + 0.5)); return v * Math.min(1, t / 1.5) * Math.max(0, Math.min(1, (LONG - t) / 1.8)); }; };
  battle.add(echo(send, { long: 2.4, wait: 0.03, dull: 1.6, top: 5000 }, 21), 1.1);
  squeeze(battle, { over: -13, ratio: 2.6, attack: 0.008, release: 0.18 });
  battle.gain((t) => { let v = 0; for (const [n, a, b, g] of SWELL) { const x = t - starts.get(n)!; v += g * Math.max(0, Math.min(1, (x - a) / 0.05)) * Math.max(0, Math.min(1, (b - x) / 1.5)); } return dB(v); });
  battle.add(wind(long, air("wind")), 0.5).add(fire(long, air("fire")), 0.6);
  for (const g of GROUPS) { music.add(await load(dir, g), dB(MUSIC[g])); wet.add(await load(dir, `${g}.hall`), dB(MUSIC[g])); }
  music.add(hall(wet), 0.75); music.gain((t) => { let v = 0; for (const [n, g] of LEVEL) { const a = starts.get(n)!; if (t >= a - 0.3) v += (g - v) * Math.min(1, (t - a + 0.3) / 0.3); } let k = dB(v); for (const [n, a, b] of HUSH) { const x = starts.get(n)!; k *= 1 - 0.97 * Math.max(0, Math.min(1, (t - x - a) / 0.09)) * Math.max(0, Math.min(1, (x + b - t) / 0.02 + 1)); } return k; });
  await save(dir, "battle", battle); await save(dir, "music", music);
  // a great blast pushes the music aside for a moment
  squeeze(music, { over: -12, ratio: 2, attack: 0.004, release: 0.28, key: battle, most: 5 });
  const all = Tape.of(long).add(music).add(battle, dB(FIELD)), out = (t: number) => Math.max(0, Math.min(1, (LONG - t) / 0.4));
  bright(all, 3200, 3.5); squeeze(all, { over: -7, ratio: 2, attack: 0.02, release: 0.25 });
  const made = { film: join(dir, "film.wav"), battle: join(dir, "battle.wav") }; await finish(all.gain(out), made.film, -14); await finish(new Tape(battle.n).add(battle).gain(out), made.battle, -17); return made;
}

/** Makes all of it in that folder. Gives the files with the sound of the film, and with that of the battle alone. */
export async function sound(dir: string): Promise<{ film: string; battle: string }> { await parts(dir); return mix(dir); }

if (import.meta.main) {
  const args = process.argv.slice(2), one = args.indexOf("--part"), began = Date.now(), home = join(import.meta.dir, "../films/sound");
  if (one >= 0) await part(args[one + 1]!, args[one + 2]!);
  else { if (args.includes("--mix")) await mix(home); else { const dir = folder(); await sound(dir); cpSync(dir, home, { recursive: true }); } console.log(`${home}: ${((Date.now() - began) / 1000).toFixed(0)} s`); }
}
