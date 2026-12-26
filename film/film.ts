/**
 * Films the battle in `shots.ts` with the game's own graphics, frame by frame, however long each takes.
 *   bun film/film.ts                     all of it, large: the shots, the sound and the film, into films/
 *   bun film/film.ts --draft             the same, small and quick, to see how it moves
 *   bun film/film.ts shot ...            only these shots, large or as a draft. With --join also the film, with the others as they were
 *   bun film/film.ts --join              only puts together what is there, with the sound made anew
 *   bun film/film.ts --look [shot ...]   some pictures of each shot on one sheet, or of the shots named
 *   bun film/film.ts --look --at 1.5,3 shot   the pictures at these seconds of it
 *   bun film/film.ts --pictures [name ...]   the pictures in `pictures.ts`, each with the name of the game on it and without
 *   options: --size 2560x1440, --fps 60, --parts 8 (pictures laid over each other for one frame, 64 of them with --pictures), --at-once 4, --out films,
 *            and with --look: --of 4 (pictures of each shot), --full (as large as --size)
 * Needs a Mac with an Apple chip, ffmpeg, and the Chromium that Playwright keeps, or CHROME=<path>. Only one run at a time.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import page from "./page.html";
import type { Job } from "./page.ts";
import { TAGS, join as together } from "./join.ts";
import { PICTURES } from "./pictures.ts";
import { clear, folder, fresh, kept } from "./run.ts";
import { SHOTS } from "./shots.ts";

function browser(): string {
  if (process.env.CHROME) return process.env.CHROME;
  const home = join(homedir(), "Library/Caches/ms-playwright"), app = "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
  const found = existsSync(home) ? readdirSync(home).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9))).map((d) => join(home, d, app)).find(existsSync) : undefined;
  if (!found) throw new Error("No Chromium found. Set CHROME to one.");
  return found;
}

/** Films one shot. take: gets each frame, from the lowest line up. */
export async function shoot(job: Job, take: (rgba: Uint8Array, frame: number) => Promise<void> | void): Promise<string> {
  const dir = folder();
  let end!: (text: string) => void, fail!: (e: Error) => void;
  const done = new Promise<string>((yes, no) => { end = yes; fail = no; });
  let heard = Date.now();
  const server = Bun.serve({
    port: 0, hostname: "127.0.0.1", idleTimeout: 0, development: false,
    routes: { "/": page, "/job": () => Response.json(job) },
    fetch: (req, s) => (s.upgrade(req) ? undefined : new Response("not found", { status: 404 })),
    websocket: {
      maxPayloadLength: 256 << 20, idleTimeout: 0, perMessageDeflate: false,
      async message(ws, m) {
        heard = Date.now();
        if (typeof m === "string") { const d = JSON.parse(m) as { log?: unknown[]; error?: string; done?: string }; if (d.log) console.log(`${job.shot}:`, ...d.log); if (d.error) fail(new Error(`${job.shot}: ${d.error}`)); if (d.done) end(d.done); return; }
        try { await take(new Uint8Array(m.buffer, m.byteOffset + 8, m.byteLength - 8), new DataView(m.buffer, m.byteOffset).getUint32(0, true)); ws.send("next"); } catch (e) { fail(e as Error); }
      },
    },
  });
  const chrome = kept(spawn(browser(), ["--headless=new", `--user-data-dir=${dir}`, "--use-angle=metal", "--ignore-gpu-blocklist", "--no-first-run", "--no-default-browser-check", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--force-device-scale-factor=1", `--window-size=${job.w},${job.h}`, "--mute-audio", `http://127.0.0.1:${server.port}/`], { stdio: "ignore" }));
  const watch = setInterval(() => { if (Date.now() - heard > 120_000) fail(new Error(`${job.shot}: nothing heard for two minutes`)); }, 5000);
  try { return await done; } finally {
    clearInterval(watch); chrome.kill("SIGKILL"); void server.stop(true); clear(dir);
  }
}

/** A program that is fed frames, and makes a file of them. */
function ffmpeg(file: string, args: string[]) {
  const { part, done } = fresh(file), p = kept(Bun.spawn(["ffmpeg", "-y", "-loglevel", "error", ...args, part], { stdin: "pipe", stdout: "inherit", stderr: "inherit" }));
  return { write: async (b: Uint8Array) => { p.stdin.write(b); await p.stdin.flush(); }, end: async () => { await p.stdin.end(); if (await p.exited) throw new Error("ffmpeg failed"); done(); } };
}
const raw = (w: number, h: number, fps: number) => ["-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`, "-r", String(fps), "-i", "-", "-vf"];

async function each<T>(all: T[], atOnce: number, f: (x: T) => Promise<void>): Promise<void> { const left = [...all]; await Promise.all(Array.from({ length: atOnce }, async () => { for (let x = left.shift(); x !== undefined; x = left.shift()) await f(x); })); }

if (import.meta.main) {
  const args = process.argv.slice(2), flag = (n: string) => { const i = args.indexOf(`--${n}`); if (i < 0) return false; args.splice(i, 1); return true; }, opt = (n: string, d: string) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]!; };
  const look = flag("look"), pictures = flag("pictures"), draft = flag("draft"), full = flag("full"), only = flag("join"), [w, h] = opt("size", look || draft ? "960x540" : "2560x1440").split("x").map(Number) as [number, number], fps = Number(opt("fps", look ? "12" : draft ? "30" : "60")), parts = Number(opt("parts", pictures ? "64" : look ? "4" : draft ? "2" : "8")), atOnce = Number(opt("at-once", "4")), at = opt("at", "").split(",").filter(Boolean).map(Number), of = at.length || Number(opt("of", "4")), out = opt("out", join(import.meta.dir, "../films"));
  const all = pictures ? PICTURES : SHOTS, unknown = args.filter((a) => !all.some((s) => s.name === a)); if (unknown.length) throw new Error(`No ${pictures ? "picture" : "shot"} is called ${unknown.join(", ")}. There are ${all.map((s) => s.name).join(", ")}`);
  if (pictures) {
    const to = join(out, "pictures"), began = Date.now(), both = PICTURES.filter((s) => !args.length || args.includes(s.name)).flatMap((s) => [{ s, bare: false }, { s, bare: true }]); mkdirSync(to, { recursive: true });
    await each(both, atOnce, async ({ s, bare }) => {
      const file = join(to, `${s.name}${bare ? "-bare" : ""}.jpg`), f = ffmpeg(file, [...raw(w, h, 1), "vflip,scale=out_color_matrix=bt601:out_range=pc:flags=lanczos+accurate_rnd,format=yuvj444p", "-frames:v", "1", "-qmin", "1", "-q:v", "1"]);
      const told = await shoot({ shot: s.name, w, h, fps, parts, bare }, (b) => f.write(b)); await f.end(); console.log(`${file}: ${told}`);
    });
    console.log(`${((Date.now() - began) / 1000).toFixed(0)} s`); process.exit(0);
  }
  const shots = SHOTS.filter((s) => (args.length ? args.includes(s.name) : !only)), clips = join(out, look ? "look" : draft ? "draft" : "clips"), began = Date.now();
  mkdirSync(clips, { recursive: true });
  await each(shots, atOnce, async (s) => {
    const job: Job = { shot: s.name, w, h, fps, parts, ...(look && { only: at.length ? at : of }) };
    const f = look ? ffmpeg(join(clips, `${s.name}.jpg`), [...raw(w, h, 1), `vflip,scale=${of === 1 || full ? w : 640}:-1,tile=${of}x1`, "-frames:v", "1", "-pix_fmt", "yuvj420p", "-q:v", "2"]) : ffmpeg(join(clips, `${s.name}.mp4`), [...raw(w, h, fps), `vflip,${TAGS}`, "-c:v", "libx264", "-preset", "veryfast", "-crf", draft ? "20" : "9"]);
    const told = await shoot(job, (b) => f.write(b)); await f.end();
    console.log(`${s.name}: ${told}`);
  });
  if (!look && (only || shots.length === SHOTS.length)) await together(clips, join(out, draft ? "draft.mp4" : "idavoll.mp4"), draft ? 22 : 17, draft ? "veryfast" : "slow");
  if (look) { // one row for each shot
    const sheet = fresh(join(out, "look.jpg")), p = kept(Bun.spawn(["ffmpeg", "-y", "-loglevel", "error", ...shots.flatMap((s) => ["-i", join(clips, `${s.name}.jpg`)]), "-filter_complex", shots.length > 1 ? `vstack=inputs=${shots.length}` : "null", "-pix_fmt", "yuvj420p", "-q:v", "3", sheet.part], { stdout: "inherit", stderr: "inherit" }));
    if (await p.exited) throw new Error("ffmpeg failed"); sheet.done(); console.log(sheet.file);
  }
  console.log(`${((Date.now() - began) / 1000).toFixed(0)} s`);
  process.exit(0);
}
