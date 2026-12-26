/** Puts the shots and the sound together into one film. */
import { existsSync, statSync } from "node:fs";
import { basename, dirname, join as path, resolve } from "node:path";
import { folder, fresh, kept } from "./run.ts";
import { SHOTS } from "./shots.ts";
import { loudness, sound } from "./sound.ts";
import { framesIn } from "./take.ts";

/** Says in the file how its colours are meant, all four things of it, or a player has to guess. Belongs at the end of the filters: the encoder believes the pictures more than its own options. */
export const TAGS = "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv";
const LONG = SHOTS.reduce((t, s) => t + s.len, 0);

async function run(args: string[]): Promise<string> {
  const p = kept(Bun.spawn(args, { stdout: "pipe", stderr: "inherit" })), said = await new Response(p.stdout).text();
  if (await p.exited) throw new Error(`${args[0]} failed`);
  return said.trim();
}
/** Width, height, frames a second and the number of frames. */
const about = async (file: string) => { const [w, h, fps, n] = (await run(["ffprobe", "-v", "error", "-select_streams", "v", "-show_entries", "stream=width,height,r_frame_rate,nb_frames", "-of", "csv=p=0", file])).split(","); return { w: Number(w), h: Number(h), fps: Number(fps!.split("/")[0]) / Number(fps!.split("/")[1]), n: Number(n) }; };

/** When the code was last changed. That may not be since this began, or how long the shots are and what they sound like would come partly from the old code and partly from the new. */
function changed(): number {
  const code = path(import.meta.dir, ".."), last = Math.max(...[...new Bun.Glob("{film,src}/**/*.ts").scanSync(code)].map((f) => statSync(path(code, f)).mtimeMs));
  if (last > performance.timeOrigin) throw new Error("The code has been changed since this began, and pictures and sound may not fit together. All that is filmed is kept, so put it together once more: --join");
  return last;
}

/** What ffmpeg is to put together. It would look for these files from where the list is, and not from here. */
export const listed = (files: string[]): string => files.map((f) => `file '${resolve(f).replaceAll("'", "'\\''")}'\n`).join("");

/**
 * @param clips where the shots are, one file for each
 * @param film the file to make. Next to it comes one with only the sound of the battle, and a smaller one if the shots are large
 * @param crf how much may be lost: less is better and larger
 * @param hear makes the sound in a folder. It does so each time, as nobody could tell what sound that is there already belongs to
 */
export async function join(clips: string, film: string, crf: number, preset: string, hear = sound): Promise<string[]> {
  const files = SHOTS.map((s) => path(clips, `${s.name}.mp4`)), gone = SHOTS.filter((_, i) => !existsSync(files[i]!)); if (gone.length) throw new Error(`These are not filmed yet: ${gone.map((s) => s.name).join(" ")}`);
  const all = await Promise.all(files.map(about)), { w, h, fps } = all[0]!;
  // one that was filmed before its length was changed would put everything after it out of step with the sound
  const odd = SHOTS.filter((s, i) => { const c = all[i]!; return c.w !== w || c.h !== h || c.fps !== fps || c.n !== framesIn(s, fps); }); if (odd.length) throw new Error(`Film these again, they have another length or size: ${odd.map((s) => s.name).join(" ")}`);
  const last = changed(), old = SHOTS.filter((_, i) => statSync(files[i]!).mtimeMs < last); if (old.length) console.log(`The code has been changed since these were filmed, and the sound is made with what it is now. If they would look different, film them again: ${old.map((s) => s.name).join(" ")}`);
  const heard = await hear(folder()); changed();

  const list = path(folder(), "shots.txt"), beside = (what: string) => fresh(path(dirname(film), basename(film).replace(".mp4", `-${what}.mp4`)));
  const whole = fresh(film), small = h > 1080 ? beside("1080p") : null, fight = beside("battle-sounds"), made = [whole, ...(small ? [small] : []), fight];
  const ear = ["-c:a", "aac", "-b:a", "320k", "-ar", "48000"], end = ["-t", LONG.toFixed(3), "-metadata", "title=Idavoll", "-movflags", "+faststart"];
  const eye = (q: number) => ["-c:v", "libx264", "-preset", preset, "-crf", String(q), "-g", String(fps * 2)];
  await Bun.write(list, listed(files));
  await run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-i", heard.film, "-filter_complex", small ? `[0:v]split[x][y];[x]${TAGS}[a];[y]scale=-2:1080:flags=lanczos,${TAGS}[c]` : `[0:v]${TAGS}[a]`, "-map", "[a]", "-map", "1:a", ...eye(crf), ...ear, ...end, whole.part, ...(small ? ["-map", "[c]", "-map", "1:a", ...eye(crf + 1), ...ear, ...end, small.part] : [])]);
  await run(["ffmpeg", "-y", "-loglevel", "error", "-i", whole.part, "-i", heard.battle, "-map", "0:v", "-map", "1:a", "-c:v", "copy", ...ear, ...end, fight.part]);
  const n = Math.round(LONG * fps), are = await Promise.all(made.map(async ({ part }) => ({ ...(await about(part)), ...(await loudness(part)) }))), wrong = are.find((is) => is.n !== n); if (wrong) throw new Error(`The film has ${wrong.n} frames, and the shots have ${n}`);
  return made.map(({ file, done }, i) => { const is = are[i]!; done(); console.log(`${file}: ${is.w}x${is.h}, ${is.n} frames, ${LONG.toFixed(1)} s, ${(statSync(file).size / 1e6).toFixed(0)} MB, ${is.lufs} LUFS, peak ${is.peak} dB`); return file; });
}
