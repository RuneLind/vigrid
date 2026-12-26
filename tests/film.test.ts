import { afterAll, beforeAll, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listed } from "../film/join.ts";
import { PICTURES } from "../film/pictures.ts";
import { SHOTS } from "../film/shots.ts";
import { loudness } from "../film/sound.ts";
import { Take, framesIn } from "../film/take.ts";

const dir = mkdtempSync(join(tmpdir(), "idavoll-test-")), film = join(import.meta.dir, "../film"), ffmpeg = !!Bun.which("ffmpeg"); afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("what the film tool has started stops along with it, and nothing half done is left, also when somebody interrupts it", async () => {
  const [clip, named, other] = ["clip.mp4", "named.mp4", "part-1-clip.mp4"].map((f) => join(dir, f)) as [string, string, string]; writeFileSync(clip, "from before"); writeFileSync(other, "of another run");
  const code = `const at = Date.now(), { folder, fresh, kept } = await import(${JSON.stringify(join(film, "run.ts"))}), f = folder(), { part } = fresh(${JSON.stringify(clip)}), all = fresh(${JSON.stringify(named)}); await Bun.write(f + "/a/b.txt", "x"); await Bun.write(part, "half"); await Bun.write(all.part, "all"); all.done(); const p = kept(Bun.spawn(["sleep", "60"])); console.log(JSON.stringify({ f, part, at, pid: p.pid })); if (process.argv.at(-1) === "wait") await Bun.sleep(60000); throw new Error("on purpose");`;
  for (const how of ["SIGINT", "SIGTERM", "SIGHUP", "by itself"] as const) {
    const p = Bun.spawn(["bun", "-e", code, how === "by itself" ? "go" : "wait"], { stdout: "pipe", stderr: "ignore" }), { value } = await p.stdout.getReader().read(), { f, part, at, pid } = JSON.parse(new TextDecoder().decode(value)) as { f: string; part: string; at: number; pid: number };
    const runs = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    if (how !== "by itself") { expect([existsSync(join(f, "a/b.txt")), existsSync(part), runs()]).toEqual([true, true, true]); p.kill(how); }
    await p.exited; for (let i = 0; i < 100 && runs(); i++) await Bun.sleep(20); // until the system has cleared it away
    expect([how, p.exitCode, existsSync(f), existsSync(part), runs()]).toEqual([how, 1, false, false, false]);
    expect([clip, named, other].map((x) => readFileSync(x, "utf8"))).toEqual(["from before", "all", "of another run"]);
    expect(statSync(named).mtimeMs).toBeLessThanOrEqual(at); // as old as the code it was made with
  }
}, 20000);

test("the film tool starts nothing in another way", () => {
  let all = 0; for (const f of new Bun.Glob("*.ts").scanSync(film)) { const t = readFileSync(join(film, f), "utf8"), n = t.match(/(?<![\w.])(Bun\.)?spawn(Sync)?\(/g)?.length ?? 0; expect([f, t.match(/\bkept\((Bun\.)?spawn\(/g)?.length ?? 0]).toEqual([f, n]); all += n; }
  expect(all).toBeGreaterThan(4);
});

// a copy of the code, so that its dates can be set, and small shots of one colour, as high as those of which a smaller film is made too. The sound is a tone, louder for the film than for the battle
const code = join(dir, "code"), small = join(dir, "it's small"), temp = join(dir, "temp"), SOUND = ["film.wav", "battle.wav"], MADE = ["film.mp4", "film-1080p.mp4", "film-battle-sounds.mp4"], shots = SHOTS.map((s) => `${s.name}.mp4`), there = (d: string) => readdirSync(d).sort();
const age = (file: string, t: number) => utimesSync(file, t, t), changed = (file: string, t: number) => age(join(code, file), t);
/** The code is from long ago, and the shots are new. */
const anew = () => { for (const f of new Bun.Glob("{film,src}/**/*.ts").scanSync(code)) changed(f, 1000); for (const f of shots) age(join(small, f), Date.now() / 1000); };
beforeAll(async () => {
  if (!ffmpeg) return;
  for (const d of [small, temp]) mkdirSync(d); for (const d of ["film", "src"]) cpSync(join(film, "..", d), join(code, d), { recursive: true }); symlinkSync(join(film, "../node_modules"), join(code, "node_modules"));
  writeFileSync(join(code, "other.ts"), "");
  const make = [...SOUND.map((f, i) => ["-i", "sine=440:r=8000:d=10", "-af", `volume=${-20 * i}dB`, f]), ...SHOTS.map((s, i) => ["-i", "color=red:s=64x1082:r=10", "-frames:v", String(framesIn(s, 10)), shots[i]!])];
  expect(await Promise.all(make.map((a) => Bun.spawn(["ffmpeg", "-loglevel", "error", "-f", "lavfi", ...a], { cwd: small }).exited))).toEqual(make.map(() => 0));
}, 60000);
/** Puts them together, in a process of its own. @param first what somebody does before that, and meanwhile while the sound is made */
const joined = (first = "", meanwhile = "") => Bun.spawn(["bun", "-e", `const { utimesSync } = await import("node:fs"), { join } = await import(${JSON.stringify(join(code, "film/join.ts"))}), now = (f) => { const t = Date.now() / 1000 + 1; utimesSync(${JSON.stringify(code)} + "/" + f, t, t); }; ${first}
await join("it's small", "it's small/film.mp4", 30, "ultrafast", async (to) => { console.log("sound", to.startsWith(${JSON.stringify(temp)})); ${meanwhile} return { film: "it's small/film.wav", battle: "it's small/battle.wav" }; }); process.exit(0);`], { cwd: dir, stdout: "pipe", stderr: "pipe", env: { ...process.env, TMPDIR: temp } });
const told = async (p: ReturnType<typeof joined>) => { const [out, err] = await Promise.all([p.stdout, p.stderr].map((s) => new Response(s).text())); return { out: out!.split("\n"), err: err!, code: await p.exited }; };

test.skipIf(!ffmpeg)("a film gets sound that is made for it, each time, and one is told which shots are older than the code", async () => {
  anew(); const { out, err, code: c } = await told(joined()), n = SHOTS.reduce((n, s) => n + framesIn(s, 10), 0); expect([c, err, out[0]]).toEqual([0, "", "sound true"]); // nothing is older. It is made in a folder of its own
  expect(out.slice(1, 4).map((l) => /(\S+): (\d+x\d+), (\d+) frames/.exec(l)?.slice(1))).toEqual(["64x1082", "64x1080", "64x1082"].map((size, i) => [`small/${MADE[i]}`, size, String(n)])); expect([there(small), there(temp)]).toEqual([[...SOUND, ...MADE, ...shots].sort(), []]);
  const [a, b, d] = await Promise.all([0, 2, 1].map((i) => loudness(join(small, MADE[i]!)))); expect(a!.lufs - b!.lufs).toBeCloseTo(20, 0); expect(d).toEqual(a!);
  age(join(small, shots[4]!), 4000); age(join(small, shots[0]!), 2000); changed("film/score.ts", 3000); changed("other.ts", 9000); // that one does not belong to it
  const older = async () => /film them again: (.*)/.exec((await told(joined("", "process.exit(0);"))).out[0]!)?.[1]; expect(await older()).toBe(SHOTS[0]!.name);
  changed("src/sim/defs.ts", 5000); expect(await older()).toBe(`${SHOTS[0]!.name} ${SHOTS[4]!.name}`);
}, 60000);

test.skipIf(!ffmpeg)("nobody puts a film together while the code changes, as the shots and the sound would come partly from the old one and partly from the new", async () => {
  for (const f of MADE) writeFileSync(join(small, f), "from before"); const before = there(small);
  for (const [first, meanwhile, said] of [[`now("src/render/scene.ts");`, "", ""], ["", `now("film/score.ts");`, "sound true"]] as const) {
    anew(); const { out, err, code: c } = await told(joined(first, meanwhile)); expect([c, out[0], err.includes("The code has been changed since this began")]).toEqual([1, said, true]);
    expect([MADE.map((f) => readFileSync(join(small, f), "utf8")), there(small), there(temp)]).toEqual([MADE.map(() => "from before"), before, []]);
  }
}, 60000);

test.skipIf(!ffmpeg)("who interrupts it while it puts them together has the film from before, and nothing half done", async () => {
  anew(); const pipe = join(small, "film.wav"), whole = join(dir, "whole.wav"); renameSync(pipe, whole); expect(await Bun.spawn(["mkfifo", pipe]).exited).toBe(0);
  for (const f of MADE) { writeFileSync(join(small, f), "from before"); age(join(small, f), 1000); } const before = there(small);
  const slow = Bun.spawn(["sh", "-c", 'exec 3>"$0"; head -c 100000 "$1" >&3; exec sleep 60', pipe, whole], { stderr: "ignore" }), p = joined(), writes = () => there(small).some((f) => f.endsWith(".mp4") && !shots.includes(f) && statSync(join(small, f)).mtimeMs > 1e6); // sound that does not go on after six seconds
  for (let i = 0; i < 1000 && !writes(); i++) await Bun.sleep(10);
  const did = [writes(), there(temp).length]; p.kill("SIGINT"); await p.exited; slow.kill("SIGKILL"); rmSync(pipe); renameSync(whole, pipe);
  expect([MADE.map((f) => readFileSync(join(small, f), "utf8")), there(small), there(temp)]).toEqual([MADE.map(() => "from before"), before, []]); expect([...did, p.exitCode]).toEqual([true, 2, 1]); // it had begun to write, and had a folder for the sound and one for its list
}, 60000);

test.skipIf(!ffmpeg)("two may film the same shot at the same time, and neither touches what the other has not finished", async () => {
  const chrome = join(dir, "chrome"), out = join(dir, "out"), clips = join(out, "clips"), go = join(dir, "go"), shot = SHOTS.find((s) => s.name === "raiders")!, file = join(clips, "raiders.mp4"), parts = () => there(clips).filter((f) => f !== "raiders.mp4");
  // it takes the place of the browser, and sends black pictures. After some of them it may have to wait
  writeFileSync(chrome, `#!/usr/bin/env bun
const at = process.argv.at(-1), job = await (await fetch(at + "job")).json(), ws = new WebSocket(at.replace("http", "ws") + "ws"), { WAIT } = process.env; await new Promise((r) => (ws.onopen = r));
for (let i = 0; i < ${framesIn(shot, 10)}; i++) { while (i === 5 && WAIT && !(await Bun.file(WAIT).exists())) await Bun.sleep(10); const px = new Uint8Array(8 + job.w * job.h * 4); new DataView(px.buffer).setUint32(0, i, true); const next = new Promise((r) => (ws.onmessage = r)); ws.send(px); await next; }
ws.send(JSON.stringify({ done: "all of it" })); await Bun.sleep(60000);
`, { mode: 0o755 });
  const films = (size: string, WAIT = "") => Bun.spawn(["bun", join(code, "film/film.ts"), "raiders", "--size", size, "--fps", "10", "--out", out], { env: { ...process.env, CHROME: chrome, TMPDIR: temp, WAIT }, stdout: "pipe", stderr: "inherit" });
  const wide = async () => { const p = Bun.spawn(["ffprobe", "-v", "error", "-show_entries", "stream=width,nb_frames", "-of", "csv=p=0", file]); return (await new Response(p.stdout).text()).trim(); }, begun = async () => { for (let i = 0; i < 1000 && !parts().length; i++) await Bun.sleep(10); return parts(); };
  anew(); mkdirSync(clips, { recursive: true }); const one = films("64x36", go), its = await begun(); expect(its.length).toBe(1);
  const two = films("96x54"); expect([await two.exited, parts(), await wide()]).toEqual([0, its, `96,${framesIn(shot, 10)}`]);
  changed("src/sim/defs.ts", Date.now() / 1000); writeFileSync(go, ""); expect([await one.exited, parts(), await wide()]).toEqual([0, [], `64,${framesIn(shot, 10)}`]);
  expect(statSync(file).mtimeMs).toBeLessThan(statSync(join(code, "src/sim/defs.ts")).mtimeMs); // it was filmed with the code from before that
  const made = readFileSync(file), three = films("64x36", join(dir, "never")); await begun(); three.kill("SIGINT"); expect([await three.exited, parts(), readFileSync(file).equals(made), there(temp)]).toEqual([1, [], true, []]);
}, 60000);

test("a picture is one frame, however few there are in a second, and everybody counts the frames of a shot in the same way", () => {
  for (const fps of [1, 12, 24, 30, 60]) {
    expect(PICTURES.map((s) => framesIn(s, fps))).toEqual(PICTURES.map(() => 1));
    for (const s of [PICTURES[0]!, ...SHOTS]) { let n = 0; Take.prototype.through.call({ shot: { ...s, speed: 1 }, at: () => null } as unknown as Take, fps, () => { n++; }); expect(n).toBe(framesIn(s, fps)); }
  }
  expect(SHOTS.map((s) => framesIn(s, 60))).toEqual(SHOTS.map((s) => Math.round(s.len * 60)));
  for (const f of new Bun.Glob("*.ts").scanSync(film)) expect([f, /\blen \* (job\.)?fps\b/.test(readFileSync(join(film, f), "utf8"))]).toEqual([f, f === "take.ts"]);
});

test("the shots are found from anywhere, also when somebody has named the folder from where they are", () => {
  expect(listed(["films/a.mp4", "/x/it's/b.mp4"])).toBe(`file '${join(process.cwd(), "films/a.mp4")}'\nfile '/x/it'\\''s/b.mp4'\n`);
});
